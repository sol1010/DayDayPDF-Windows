// PDF.js bookmarks refer to source pages. Keep that lookup separate from the
// current PDF order so extraction, deletion and rearrangement never redirect
// a bookmark to an unrelated page.
const ROW = 36;
const safeTitle = value => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,512)
  : '';
function node(tag,cls,text) {
  const item=document.createElement(tag);
  item.className=cls;
  if(text!==undefined)item.textContent=text;
  return item;
}
function button(cls) {
  const item=node('button',cls);
  item.type='button';
  return item;
}
function label(node,text) {
  if(node.textContent!==text)node.textContent=text;
}
async function resolvePage(pdf,dest,active) {
  // Only a local explicit destination, or a named destination that resolves
  // to one, can be used. Never interpret URL, file, action or script strings.
  try {
    const target=typeof dest==='string'?await pdf.getDestination(dest):dest;
    if(!active()||!Array.isArray(target)||!target.length)return -1;
    const ref=target[0];
    let index;
    if(Number.isSafeInteger(ref))index=ref;
    else if(ref&&Number.isInteger(ref.num)&&ref.num>0&&Number.isInteger(ref.gen)&&ref.gen>=0)
      index=await pdf.getPageIndex(ref);
    return Number.isSafeInteger(index)&&index>=0?index:-1;
  }catch{return -1;}
}
async function sourceOutline(pdf,cache,active) {
  if(!pdf?.getOutline||!active())return [];
  let record=cache.get(pdf);
  if(!record){
    record={outline:Promise.resolve().then(()=>pdf.getOutline()).catch(()=>null)};
    cache.set(pdf,record);
  }
  if(record.entries)return record.entries;
  const tree=await record.outline;
  if(!active()||!Array.isArray(tree))return [];
  // Iterative traversal also handles deeply nested PDF outlines.
  const stack=[],flat=[],seen=new Set();
  function push(items,parent){
    if(!Array.isArray(items))return;
    for(let i=items.length-1;i>=0;--i)stack.push({item:items[i],parent});
  }
  push(tree,-1);
  while(stack.length){
    const {item,parent}=stack.pop();
    if(!item||seen.has(item))continue;
    seen.add(item);
    const external=item.url||item.unsafeUrl||item.action||item.attachment||item.setOCGState;
    const dest=external?null:item.dest;
    const index=flat.length;
    flat.push({parent,dest,title:safeTitle(item.title),index:-1,closed:item.count<0});
    push(item.items,index);
  }
  // Avoid creating thousands of simultaneous worker requests. Repeated named
  // destinations are common, e.g. multiple sections on the same cover page.
  let cursor=0;
  const requests=new Map();
  async function read(){
    while(cursor<flat.length && active()){
      const entry=flat[cursor++];
      const dest=entry.dest;
      if(!(typeof dest==='string'||Array.isArray(dest)))continue;
      const ref=Array.isArray(dest)?dest[0]:null;
      const id=typeof dest==='string'?'name:'+dest:ref&&typeof ref==='object'?'ref:'+ref.num+':'+ref.gen:dest;
      if(!requests.has(id))requests.set(id,resolvePage(pdf,dest,active));
      entry.index=await requests.get(id);
    }
  }
  await Promise.all(Array.from({length:Math.min(flat.length,4)},read));
  if(!active())return [];
  record.entries=flat.map(({parent,title,index,closed})=>({parent,title,index,closed}));
  record.outline=null;
  return record.entries;
}
async function readOutline(pages,sources,cache,active) {
  const groups=new Map();
  for(let i=0;i<pages.length;i++){
    const page=pages[i];
    if(page.blank||page.src==null||!Number.isInteger(page.idx))continue;
    if(!groups.has(page.src))groups.set(page.src,new Map());
    const map=groups.get(page.src);
    if(!map.has(page.idx))map.set(page.idx,i);
  }
  const roots=[];
  for(const [id,map] of groups){
    if(!active())return [];
    const source=sources.get(id);
    const entries=await sourceOutline(source?.doc,cache,active);
    if(!active())return [];
    const group=[];
    const mapped=entries.map(item=>({
      title:item.title,page:map.get(item.index),closed:item.closed,children:[]
    }));
    // Prune disabled and external leaf nodes. A heading without a destination
    // remains expandable if it has any usable descendants.
    for(let i=entries.length-1;i>=0;i--){
      const item=mapped[i];
      if(item.page===undefined&&!item.children.length)continue;
      item.children.reverse();
      const parent=mapped[entries[i].parent];
      (parent?parent.children:group).push(item);
    }
    group.reverse();
    if(groups.size===1)return group;
    roots.push({title:safeTitle(source?.name),page:map.values().next().value,children:group,closed:false});
  }
  return roots.some(group=>group.children.length)?roots:[];
}

export function mountWorkspaceOutline({editorStore,sources,gotoPage}){
  const $=id=>document.getElementById(id);
  const root=document.documentElement, sidebar=$('sidebar');
  const desktop=matchMedia('(min-width: 640px)');
  const events=new AbortController(), cache=new WeakMap();
  const on=(el,type,fn)=>el.addEventListener(type,fn,{signal:events.signal});
  const panel=node('nav','wo-panel');
  panel.id='wsOutline';
  panel.hidden=true;
  panel.dataset.i18nIgnore='';
  const head=node('div','wo-head');
  const outline=button('wo-tab'),thumbs=button('wo-tab'),close=button('wo-close');
  close.textContent='×';
  head.append(outline,thumbs,close);
  const content=node('div','wo-content'),title=node('strong','wo-name');
  const tree=node('div','wo-tree'),list=node('div','wo-list');
  tree.id='wsOutlineTree';tree.setAttribute('role','tree');tree.tabIndex=0;
  tree.append(list);outline.setAttribute('aria-controls',tree.id);
  const footer=node('div','wo-progress'),line=node('div','wo-line');
  const page=node('span','wo-number'),percent=node('strong','wo-percent');
  const progress=node('progress','wo-meter');
  line.append(page,percent);footer.append(line,progress);
  const jump=node('div','wo-jump'),input=node('input','wo-input'),go=button('wo-go');
  input.type='number';input.min='1';input.step='1';input.inputMode='numeric';
  jump.append(input,go);
  content.append(title,tree,footer,jump);
  panel.append(head,content);
  sidebar.prepend(panel);
  let view='outline',activeDoc=null,pages=null,count=0,current=-1;
  let roots=[],rows=[],anchors=[],selected=-1,cursor=0;
  let generation=0,frame=0,scrollFrame=0,first=-1,last=-1,english=false;
  const tr=(ko,en)=>english?en:ko;
  const enabled=()=>desktop.matches&&root.dataset.workspace==='focus'&&!document.body.classList.contains('readerQuiet')&&
    !root.hasAttribute('data-ws-pages')&&!root.hasAttribute('data-ws-mobile')&&
    !sidebar.classList.contains('hidden')&&editorStore.pages.length>0;
  const length=()=>roots.length?rows.length:count;
  const rowAt=index=>roots.length?rows[index]:{
    page:index,depth:0,parent:-1,children:[],title:tr('페이지 ','Page ')+(index+1)
  };
  function updateLabels(){
    english=root.lang.startsWith('en');
    panel.setAttribute('aria-label',tr('문서 탐색','Document navigation'));
    label(outline,tr('목차','Outline'));label(thumbs,tr('썸네일','Thumbnails'));
    close.title=tr('패널 닫기','Close panel');close.setAttribute('aria-label',close.title);
    progress.setAttribute('aria-label',tr('읽기 진행률','Reading progress'));
    input.setAttribute('aria-label',tr('페이지 번호','Page number'));
    label(go,tr('이동','Go'));
    tree.setAttribute('aria-label',roots.length?tr('문서 목차','Document outline'):tr('페이지 목록','Page list'));
  }
  function indexTree(){
    rows=[];anchors=[];
    const stack=[];
    function push(items,depth,parent,ancestor){
      for(let i=items.length-1;i>=0;i--)stack.push({entry:items[i],depth,parent,ancestor});
    }
    push(roots,0,-1,-1);
    while(stack.length){
      const {entry,depth,parent,ancestor}=stack.pop();
      const index=ancestor>=0?ancestor:rows.length;
      if(ancestor<0){
        entry.depth=depth;entry.parent=parent;
        rows.push(entry);
      }
      if(entry.page!==undefined)anchors.push({page:entry.page,index});
      push(entry.children,depth+1,index,ancestor>=0?ancestor:entry.closed?index:-1);
    }
    anchors.sort((a,b)=>a.page-b.page);
    first=last=-1;
  }
  function findActive(){
    if(!roots.length)return current;
    let lo=0,hi=anchors.length;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(anchors[mid].page<=current)lo=mid+1;else hi=mid;
    }
    return lo?anchors[lo-1].index:-1;
  }
  function rowNode(index){
    const item=rowAt(index),hasChildren=!!item.children.length;
    const row=node('div','wo-row');
    row.id='wsOutlineItem'+index;
    row.dataset.index=index;
    row.style.top=(index*ROW)+'px';
    row.style.setProperty('--wo-level',Math.min(item.depth,5));
    row.setAttribute('role','treeitem');
    row.setAttribute('aria-level',String(item.depth+1));
    row.setAttribute('aria-selected',String(index===cursor));
    if(index===selected)row.setAttribute('aria-current','page');
    if(hasChildren){
      row.setAttribute('aria-expanded',String(!item.closed));
      const fold=node('span','wo-fold','›');
      fold.setAttribute('aria-hidden','true');
      fold.title=item.closed?tr('펼치기','Expand'):tr('접기','Collapse');
      row.append(fold);
    }
    const text=item.title||(item.page===undefined?tr('섹션','Section'):tr('페이지 ','Page ')+(item.page+1));
    row.title=text;
    row.append(node('span','wo-label',text));
    if(item.page!==undefined)row.dataset.page=String(item.page+1);
    if(roots.length&&item.page!==undefined)row.append(node('span','wo-target',String(item.page+1)));
    return row;
  }
  // Keep only visible entries and a small buffer mounted, including for PDFs
  // with no bookmarks where every page needs its own navigation target.
  function paint(force=false){
    if(panel.hidden||content.hidden)return;
    const total=length(),start=Math.max(0,Math.floor(tree.scrollTop/ROW)-4);
    const end=Math.min(total,Math.ceil((tree.scrollTop+tree.clientHeight)/ROW)+4);
    if(!force&&start===first&&end===last)return;
    first=start;last=end;
    const fragment=document.createDocumentFragment();
    for(let i=start;i<end;i++)fragment.append(rowNode(i));
    list.replaceChildren(fragment);
    if(cursor>=start&&cursor<end)tree.setAttribute('aria-activedescendant','wsOutlineItem'+cursor);
    else tree.removeAttribute('aria-activedescendant');
  }
  function reveal(index){
    if(index<0)return;
    const top=index*ROW;
    if(top<tree.scrollTop)tree.scrollTop=top;
    else if(top+ROW>tree.scrollTop+tree.clientHeight)
      tree.scrollTop=top+ROW-tree.clientHeight;
  }
  function syncPage(reset=false){
    if(!pages||!count||content.hidden)return;
    const index=Math.max(0,Math.min(count-1,editorStore.currentPage||0));
    if(current===index&&!reset)return;
    current=index;
    const n=1+current;
    input.max=String(count);
    if(document.activeElement!==input)input.value=String(n);
    label(page,n+' / '+count+tr('쪽',' pages'));
    label(percent,Math.round(n*100/count)+'%');
    progress.max=count;progress.value=n;
    list.style.height=(length()*ROW)+'px';
    selected=findActive();
    cursor=Math.max(0,selected);
    reveal(cursor);paint(true);
  }
  function navigate(index){
    if(!enabled()||activeDoc!==editorStore.activeDocument||pages!==editorStore.pages||
      !Number.isInteger(index)||index<0||index>=pages.length)return;
    gotoPage(index+1,{restore:false});
    syncPage();
  }
  function expand(index){
    const item=rowAt(index);
    if(!item?.children.length)return;
    item.closed=!item.closed;
    indexTree();
    list.style.height=(length()*ROW)+'px';
    selected=findActive();
    cursor=index;
    reveal(cursor);paint(true);
  }
  function move(index){
    cursor=Math.min(Math.max(0,index),length()-1);
    reveal(cursor);paint(true);
  }
  function activate(index,toggle=false){
    const item=rowAt(index);
    if(!item)return;
    if(toggle||item.page===undefined)expand(index);
    else {navigate(item.page);move(index);}
  }
  function reset(){
    ++generation;activeDoc=null;pages=null;count=0;current=-1;cursor=0;
    roots=[];rows=[];anchors=[];
    first=last=-1;
    tree.removeAttribute('aria-busy');
    tree.removeAttribute('aria-activedescendant');
    list.replaceChildren();list.style.height='0px';
  }
  function update(){
    if(frame)cancelAnimationFrame(frame);
    frame=0;
    if(!enabled()){
      if(!panel.hidden){
        panel.hidden=true;delete sidebar.dataset.wsOutline;
        // Reader chrome hides frequently while scrolling. Keep the user's
        // expanded chapters for this same document, but cancel unfinished work.
        if(!document.body.classList.contains('readerQuiet')||tree.hasAttribute('aria-busy')||
          activeDoc!==editorStore.activeDocument||pages!==editorStore.pages)reset();
      }
      return;
    }
    const opening=panel.hidden,changed=sidebar.dataset.wsOutline!==view;
    const languageChange=english!==root.lang.startsWith('en');
    if(opening||changed||languageChange)updateLabels();
    panel.hidden=false;
    if(changed){
      sidebar.dataset.wsOutline=view;
      content.hidden=view==='thumbs';
      outline.setAttribute('aria-pressed',String(!content.hidden));
      thumbs.setAttribute('aria-pressed',String(content.hidden));
      sidebar.scrollTop=0;
      if(content.hidden)sidebar.querySelector('.thumb.current')?.scrollIntoView({block:'nearest'});
    }
    if(content.hidden){
      if(pages)reset();
      return;
    }
    const name=$('stFile')?.textContent||editorStore.documentName||'PDF';
    if(name!==title.textContent){label(title,name);title.title=name;}
    const doc=editorStore.activeDocument,nextPages=editorStore.pages;
    if(doc===activeDoc&&pages===nextPages&&count===nextPages.length){
      syncPage(opening||changed||languageChange);
      return;
    }
    reset();
    activeDoc=doc;pages=nextPages;count=pages.length;
    const ticket=generation;
    const active=()=>generation===ticket&&enabled()&&view==='outline'&&doc===editorStore.activeDocument&&
      nextPages===editorStore.pages&&nextPages.length===count;
    tree.setAttribute('aria-busy','true');
    updateLabels();syncPage(true);
    readOutline(nextPages,sources,cache,active).catch(()=>[]).then(items=>{
      if(!active())return;
      tree.removeAttribute('aria-busy');
      if(!items.length)return;
      roots=items;indexTree();updateLabels();syncPage(true);
    });
  }
  function schedule(){
    if(!frame&&(enabled()||!panel.hidden))frame=requestAnimationFrame(update);
  }
  on(outline,'click',()=>{view='outline';update();});
  on(thumbs,'click',()=>{view='thumbs';update();});
  on(close,'click',()=>$('btnThumbs')?.click());
  on(tree,'scroll',()=>{
    if(!scrollFrame)scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;paint();});
  });
  on(tree,'click',event=>{
    const row=event.target.closest('.wo-row');
    if(!row)return;
    tree.focus({preventScroll:true});
    activate(+row.dataset.index,!!event.target.closest('.wo-fold'));
  });
  on(tree,'keydown',event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return;
    const item=rowAt(cursor);
    if(!item)return;
    switch(event.key){
      case 'ArrowUp':move(cursor-1);break;
      case 'ArrowDown':move(cursor+1);break;
      case 'Home':move(0);break;
      case 'End':move(length()-1);break;
      case 'PageUp':move(cursor-Math.max(1,Math.floor(tree.clientHeight/ROW)));break;
      case 'PageDown':move(cursor+Math.max(1,Math.floor(tree.clientHeight/ROW)));break;
      case 'ArrowRight':
        if(item.children.length){if(item.closed)expand(cursor);else move(cursor+1);}
        break;
      case 'ArrowLeft':
        if(item.children.length&&!item.closed)expand(cursor);
        else if(item.parent>=0)move(item.parent);
        break;
      case 'Enter':case ' ':activate(cursor);break;
      default:return;
    }
    event.preventDefault();event.stopPropagation();
  });
  function commit(){
    if(!Number.isInteger(input.valueAsNumber)||input.valueAsNumber<1||input.valueAsNumber>count){
      input.value=String(current+1);input.select();return;
    }
    navigate(input.valueAsNumber-1);
    tree.focus({preventScroll:true});
  }
  on(go,'click',commit);
  on(input,'focus',()=>input.select());
  on(input,'keydown',event=>{
    event.stopPropagation();
    if(event.key==='Enter'){event.preventDefault();commit();}
    else if(event.key==='Escape'){input.value=String(current+1);input.blur();}
  });
  on(panel,'keydown',event=>{
    if(['Delete','Backspace'].includes(event.key)||((event.ctrlKey||event.metaKey)&&
      ['a','x','c','v'].includes(event.key.toLowerCase())))event.stopPropagation();
  });
  on(panel,'wheel',event=>{if(event.ctrlKey)event.stopPropagation();});
  on(desktop,'change',schedule);
  const updates=new MutationObserver(schedule);
  updates.observe(root,{attributes:true,attributeFilter:['data-workspace','data-ws-pages','data-ws-mobile','lang']});
  updates.observe(document.body,{attributes:true,attributeFilter:['class']});
  updates.observe(sidebar,{attributes:true,attributeFilter:['class']});
  for(const id of ['stFile','pageTotal'])if($(id))updates.observe($(id),{childList:true});
  const resize=new ResizeObserver(()=>{if(!panel.hidden&&!content.hidden&&count){reveal(cursor);paint();}});
  resize.observe(tree);
  update();
  return ()=>{
    ++generation;events.abort();updates.disconnect();resize.disconnect();
    if(frame)cancelAnimationFrame(frame);
    if(scrollFrame)cancelAnimationFrame(scrollFrame);
    delete sidebar.dataset.wsOutline;
    panel.remove();
  };
}
