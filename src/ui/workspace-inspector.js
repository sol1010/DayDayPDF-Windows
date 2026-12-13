// All editing goes through the existing drawing/selection controllers. In particular,
// a slider commit is one command in the same undo history as the floating toolbar.
const NS = 'http://www.w3.org/2000/svg';
const icons = {
  panel:'M3 4h18v16H3zM14 4v16m-6-11 3 3-3 3',
  paper:'M5 3h9l5 5v13H5zM14 3v5h5M9 12h6m-6 4h6',
  minus:'M5 12h14', plus:'M12 5v14M5 12h14', remove:'M6 6l12 12M18 6 6 18',
  rect:'M4 5h16v14H4z', ellipse:'M21 12a9 8 0 1 1-18 0 9 8 0 1 1 18 0',
  arrow:'M4 20 20 4M8 4h12v12', line:'M5 19 19 5', text:'M4 8V4h16v4m-8-4v16m-4 0h8',
  pen:'m4 15 12-12 5 5L9 20l-6 1zM14 5l5 5m-15 5 5 5',
  check:'m4 12 5 5L20 6', edit:'M11 4H4v16h16v-7M10 11l9-9 3 3-9 9-4 1z',
  stroke:'M2 14Q6 4 11 12T22 9',
};
const presetKey='pdfEditor.workspace.reviewPens.v1';
const brushes=['pen','pencil','marker','highlighter'];
const maxPens=6;
function validPen(p) {
  return p && brushes.includes(p.brush) && /^#[0-9a-f]{6}$/i.test(p.color) &&
    Number.isFinite(p.width) && p.width>=.1 && p.width<=40 &&
    Number.isFinite(p.opacity) && p.opacity>=5 && p.opacity<=100;
}
function readPens() {
  try {
    const data=JSON.parse(localStorage.getItem(presetKey));
    return Array.isArray(data)?data.filter(validPen).slice(0,maxPens):[];
  } catch { return []; }
}
function el(tag,cls,text) {
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!=null)node.textContent=text;
  return node;
}
function icon(name) {
  const svg=document.createElementNS(NS,'svg'),path=document.createElementNS(NS,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',icons[name]);
  svg.append(path);
  return svg;
}
function fire(target,type='change') {
  target.dispatchEvent(new Event(type,{bubbles:true}));
}
function pageSize(page) {
  const width=Math.round(page?._w1*25.4/72),height=Math.round(page?._h1*25.4/72);
  if(!(width>0&&height>0))return '—';
  const a=Math.min(width,height),b=Math.max(width,height);
  const paper=[[841,1189],[594,841],[420,594],[297,420],[210,297],[148,210]]
    .findIndex(([w,h])=>Math.abs(a-w)<=1&&Math.abs(b-h)<=1);
  return (paper<0?'':'A'+paper+' · ')+width+' × '+height+' mm';
}
export function mountWorkspaceInspector({editorStore,canEdit=()=>false,onLayout=()=>{},onAvailability=()=>{},hide,
  closePickers,positionSelection,setInkColor,wheelInkWidth,foldShortcut=()=>''}) {
  const $=id=>document.getElementById(id);
  const root=document.documentElement,body=document.body,main=$('main');
  const panel=el('aside');
  panel.id='workspaceInspector';
  panel.hidden=true;
  panel.setAttribute('data-i18n-ignore','');
  main.append(panel);
  const ink=$('drawingBar'),bar=$('textBar'),shapeText=$('shapeTextBar');
  const brush=ink?.querySelector('[data-ink-brush]');
  const width=ink?.querySelector('[data-ink-width]');
  const opacity=ink?.querySelector('[data-ink-opacity]');
  const color=$('inkColor');
  const palette=$('palettePop'),paletteHome=document.createComment('color palette');
  const room=matchMedia('(min-width: 1060px) and (min-height: 480px)');
  const controller=new AbortController(),options={signal:controller.signal};
  const listen=(node,type,fn)=>node?.addEventListener(type,fn,options);
  let pens=readPens(),collapsed=false,key='',frame=0,observedPage=null,layoutWidth=0;
  let english=false,updates=[],available=false;
  const label=(ko,en)=>english?en:ko;
  const supported=()=>room.matches&&!root.hasAttribute('data-ws-pages')&&!root.hasAttribute('data-ws-mobile');
  const writable=()=>editorStore.pages.length>0&&!body.classList.contains('readerMode')&&canEdit();
  const update=fn=>updates.push(fn);
  function schedule(){
    if(!frame&&(supported()||available))frame=requestAnimationFrame(refresh);
  }
  function action(parent,name,run,{picture='',onlyIcon=false,edit=true,cls=''}={}) {
    const button=el('button',cls);
    button.type='button';
    button.setAttribute('aria-label',name);
    if(picture)button.append(icon(picture));
    if(!onlyIcon)button.append(el('span','',name));
    button.title=name;
    if(edit)button.dataset.editorOnly='';
    button.addEventListener('click',event=>{
      event.stopPropagation();
      if(!supported()||panel.hidden||(edit&&!writable()))return;
      run(button);
      schedule();
    });
    parent.append(button);
    return button;
  }
  function forward(parent,source,name,opts) {
    if(!source)return;
    const button=action(parent,name,()=>{if(!source.disabled)source.click();},opts);
    if(source.id)button.dataset.wiSource=source.id;
    else if(source.dataset.vm)button.dataset.wiView=source.dataset.vm;
    update(()=>{
      button.disabled=source.disabled;
      if(source.classList.contains('active')||button.hasAttribute('aria-pressed'))
        button.setAttribute('aria-pressed',String(source.classList.contains('active')));
    });
    return button;
  }
  function group(parent,cls='wi-row') {
    const node=el('div',cls);parent.append(node);return node;
  }
  function section(parent,title,edit=true) {
    const box=el('section','wi-section');
    if(edit)box.dataset.editorOnly='';
    if(title)box.append(el('h3','',title));
    parent.append(box);
    return box;
  }
  function row(parent,title) {
    const box=group(parent,'wi-row wi-field');
    box.append(el('span','wi-label',title));
    return box;
  }
  function field(parent,source,caption,{units='',edit=true,live=false}={}) {
    if(!source)return;
    const wrap=caption?row(parent,caption):parent;
    const range=source.type==='range',numeric=source.type==='number';
    const ctl=el(source.tagName==='SELECT'?'select':'input');
    if(ctl.tagName==='SELECT'){
      const names={left:label('왼쪽','Left'),center:label('가운데','Center'),right:label('오른쪽','Right'),
        top:label('위','Top'),middle:label('중앙','Middle'),bottom:label('아래','Bottom')};
      for(const opt of source.options)ctl.add(new Option(names[opt.value]||opt.textContent,opt.value));
    }else{
      ctl.type=source.type;
      if(range||numeric){ctl.min=source.min;ctl.max=source.max;ctl.step=source.step;}
    }
    ctl.setAttribute('aria-label',caption||source.getAttribute('aria-label')||source.title);
    if(source.id)ctl.dataset.wiSource=source.id;
    const suffix=units?el('span','wi-unit'):null;
    if(range){
      wrap.classList.add('wi-range');
      if(suffix)wrap.append(suffix);
    }
    wrap.append(ctl);
    if(suffix&&!range)wrap.append(suffix);
    const paint=()=>{if(suffix)suffix.textContent=(range?ctl.value:'')+units;};
    const sync=()=>{
      ctl.disabled=source.disabled;
      if(numeric&&document.activeElement===ctl)return;
      if(ctl.type==='checkbox')ctl.checked=source.checked;
      else if(ctl.value!==source.value)ctl.value=source.value;
      paint();
    };
    function relay(type) {
      if(panel.hidden||!supported()||source.disabled||(edit&&!writable()))return;
      if(ctl.type==='checkbox')source.checked=ctl.checked;
      else{
        if(numeric){
          if(!Number.isFinite(ctl.valueAsNumber)){ctl.value=source.value;return;}
          ctl.value=String(Math.min(+source.max,Math.max(+source.min,ctl.valueAsNumber)));
        }
        source.value=ctl.value;
      }
      fire(source,type);
      schedule();
    }
    ctl.oninput=()=>{paint();if(live)relay('input');};
    ctl.onchange=()=>relay('change');
    if(numeric){
      if(source===width){
        ctl.title=source.title;
        ctl.onwheel=e=>{
          wheelInkWidth(e);
          if(e.defaultPrevented)ctl.value=source.value;
        };
      }
      ctl.onfocus=()=>ctl.select();
      ctl.onkeydown=e=>{
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();ctl.value=source.value;ctl.blur();}
        if(e.key==='Enter'){e.preventDefault();ctl.blur();}
      };
      ctl.onblur=schedule;
    }
    update(sync);
  }
  function swatch(parent,source,name) {
    if(!source)return;
    const button=forward(parent,source,name,{cls:'wi-color'});
    button.setAttribute('aria-controls',palette.id);
    // Keep one picker, eyedropper and recent-color history for all the swatches.
    // Move it before the forwarded click measures and scrolls the picker into view.
    button.addEventListener('click',()=>{
      if(!paletteHome.isConnected)palette.replaceWith(paletteHome);
      if(button.nextElementSibling!==palette)button.after(palette);
    },true);
    const chip=el('i');
    button.prepend(chip);
    update(()=>{
      button.setAttribute('aria-expanded',String(button.nextElementSibling===palette&&palette.style.display==='block'));
      const value=source.dataset.col;
      chip.style.backgroundColor=value;
      button.lastChild.textContent=(value||'').toUpperCase();
      button.title=name+' · '+value;
    });
    return button;
  }
  function documentInfo(parent){
    const doc=section(parent,label('파일','File'),false);
    const line=group(doc,'wi-row wi-filename'),name=el('strong');
    line.append(icon('paper'),name);
    const page=row(doc,label('현재 페이지','Page')),size=row(doc,label('크기','Size'));
    const number=el('span'),measure=el('span');
    page.append(number);size.append(measure);
    update(()=>{
      const file=$('stFile')?.textContent||editorStore.documentName;
      if(name.textContent!==file)name.title=name.textContent=file;
      number.textContent=(editorStore.currentPage+1)+' / '+editorStore.pages.length;
      measure.textContent=pageSize(editorStore.pages[editorStore.currentPage]);
    });
    const view=section(parent,label('보기','View'),false);
    const modes=group(view,'wi-grid wi-three');
    const titles=[label('연속','Scroll'),label('1장','Single'),label('2장','Spread')];
    ['scroll','single','double'].forEach((v,i)=>forward(modes,document.querySelector('#statusbar [data-vm="'+v+'"]'),titles[i],{edit:false}));
    const zoom=group(view,'wi-row wi-zoom');
    forward(zoom,$('btnZoomOut'),label('축소','Zoom out'),{onlyIcon:true,picture:'minus',edit:false});
    field(zoom,$('zoomInput'),'',{units:'%',edit:false});
    forward(zoom,$('btnZoomIn'),label('확대','Zoom in'),{onlyIcon:true,picture:'plus',edit:false});
    const fits=group(view,'wi-grid');
    forward(fits,$('btnFitPage'),label('화면 맞춤','Fit page'),{edit:false});
    forward(fits,$('btnFit'),label('폭 맞춤','Fit width'),{edit:false});
  }
  function textProperties(parent,prefix,original=false) {
    const box=section(parent,prefix==='st'?label('도형 텍스트','Shape text'):original?label('원본 글자','Original text'):label('글자 서식','Text style'));
    const font=forward(box,$(prefix+'FontButton'),label('글꼴 선택','Choose font'),{cls:'wi-font'});
    if(font)update(()=>{
      const value=$(prefix+'FontLabel').textContent;
      if(font.lastChild.textContent!==value)font.lastChild.textContent=font.title=value;
    });
    field(box,$(prefix+'Size'),label('크기','Size'),{units:'pt'});
    forward(box,$(prefix+'Bold'),label('굵게','Bold'),{cls:'wi-bold'});
    if(!original){
      field(box,$(prefix+'Align'),label('가로 정렬','Horizontal'));
      field(box,$(prefix+'Valign'),label('세로 정렬','Vertical'));
    }
    const paint=section(parent,label('글자 색상','Text color'));
    swatch(paint,$(prefix+'Color'),label('글자 색상','Text color'));
    field(paint,$(prefix+'ColorOp'),label('불투명도','Opacity'),{units:'%'});
  }
  function shapeProperties(parent){
    const stroke=section(parent,label('선','Stroke'));
    if(!$('tbInkBrush')?.hidden)field(stroke,$('tbInkBrush'),label('붓','Brush'));
    field(stroke,$('tbStrokeOn'),label('선 표시','Show stroke'));
    swatch(stroke,$('tbStroke'),label('선 색상','Stroke color'));
    field(stroke,$('tbSw'),label('두께','Width'),{units:'pt'});
    field(stroke,$('tbStrokeOp'),label('불투명도','Opacity'),{units:'%'});
    if(!$('tbLineCap')?.hidden)field(stroke,$('tbLineCap'),label('끝단','Line cap'));
    if(!$('tbArrowCtl')?.hidden){
      forward(stroke,$('tbArrowCtl').querySelector('[data-connector-anchor]'),label('도형 네 면 중앙에 연결','Snap to side midpoints'));
      field(stroke,$('tbConnectorStyle'),label('연결선','Connector'));
      field(stroke,$('tbArrowEnd'),label('끝 모양','Arrow tip'));
      if(!$('tbArrowHeadCtl')?.hidden)field(stroke,$('tbArrowHead'),label('머리 크기','Head size'));
    }
    if(!$('tbFillCtl')?.hidden){
      const fill=section(parent,label('채우기','Fill'));
      field(fill,$('tbFillOn'),label('채우기 표시','Show fill'));
      swatch(fill,$('tbFill'),label('채우기 색상','Fill color'));
      field(fill,$('tbFillOp'),label('불투명도','Opacity'),{units:'%'});
    }
    if(shapeText?.style.display==='flex')textProperties(parent,'st');
  }
  function shortcuts(parent,engineering=false){
    const box=section(parent,engineering?label('기본 기호','Symbols'):label('빠른 작업','Quick tools'));
    const tools=group(box,'wi-grid');
    forward(tools,$('btnText'),label('글자 추가','Add text'),{picture:'text'});
    forward(tools,$('btnDraw'),label('그리기','Draw'),{picture:'pen'});
    const shapes=group(box,'wi-grid wi-four');
    for(const [kind,ko,en] of [['rect','사각형','Rectangle'],['ellipse','타원','Ellipse'],['line','직선','Line'],['arrow','화살표','Arrow']]){
      const item=document.querySelector('#shapeMenu [data-shape="'+kind+'"]');
      if(!item)continue;
      const button=action(shapes,label(ko,en),()=>{
        if(!$('btnShape').disabled&&!item.classList.contains('dim'))item.click();
      },{picture:kind,onlyIcon:true});
      button.dataset.wiShape=kind;
      update(()=>button.disabled=$('btnShape').disabled||item.classList.contains('dim'));
    }
    forward(box,$('btnOrig'),label('원본 편집','Edit original'),{picture:'edit'});
  }
  function currentPen(){
    return {brush:brush.value,width:+width.value,opacity:+opacity.value,color:color.dataset.col};
  }
  function loadPen(p){
    if(!validPen(p)||$('btnDraw').disabled)return;
    if(ink.hidden)$('btnDraw').click();
    if(ink.hidden)return;
    brush.value=p.brush;
    fire(brush);
    width.value=String(p.width);opacity.value=String(p.opacity);
    setInkColor(p.color);
  }
  function changePens(next){
    pens=next;key='';
    try{localStorage.setItem(presetKey,JSON.stringify(pens));}catch{ /* Session only. */ }
  }
  function toolChest(parent,drawing){
    if(!brush||!width||!color||!opacity)return;
    const box=section(parent,label('내 검토 도구','Review pens'));
    const defaults=[
      {name:label('수정 요청','Correction'),brush:'pen',width:2.5,color:'#d32f2f',opacity:100},
      {name:label('부위 표시','Outline'),brush:'pen',width:2,color:'#1a56c4',opacity:100},
      {name:label('현장 확인','Highlight'),brush:'highlighter',width:18,color:'#ffd43b',opacity:35},
      {name:label('검토 완료','Reviewed'),brush:'marker',width:6,color:'#009688',opacity:80},
    ];
    const matches=p=>drawing&&brush.value===p.brush&&+width.value===p.width&&+opacity.value===p.opacity&&color.dataset.col===p.color;
    if(drawing&&brush.value!=='eraser'){
      const save=action(box,label('현재 펜 저장','Save current pen'),()=>{
        const pen=currentPen();
        if(validPen(pen)&&pens.length<maxPens&&!pens.some(matches))changePens([pen,...pens]);
      },{picture:'plus'});
      update(()=>{
        save.disabled=!validPen(currentPen())||pens.some(matches)||pens.length>=maxPens;
        save.title=pens.length>=maxPens?label('저장한 펜을 하나 지우면 새 펜을 추가할 수 있습니다.','Remove a saved pen to make room.'):save.getAttribute('aria-label');
      });
    }
    for(const p of [...pens,...defaults]){
      const title=p.name||[...brush.options].find(o=>o.value===p.brush)?.textContent||p.brush;
      const line=group(box,'wi-row wi-preset');
      const button=action(line,title,()=>loadPen(p),{picture:'stroke'});
      const sample=button.firstChild;
      sample.style.color=p.color;
      sample.style.strokeWidth=String(Math.min(8,Math.max(2,p.width)));
      const info=el('small','',p.width+' pt');
      button.append(info);
      button.title=title+' · '+p.color.toUpperCase()+' · '+p.width+' pt · '+p.opacity+'%';
      button.setAttribute('aria-label',button.title);
      update(()=>{
        button.disabled=$('btnDraw').disabled;
        button.setAttribute('aria-pressed',String(matches(p)));
      });
      if(!p.name)action(line,label('저장한 펜 제거','Remove saved pen')+' · '+title+' '+p.width+' pt',
        ()=>changePens(pens.filter(item=>item!==p)),{picture:'remove',onlyIcon:true,cls:'wi-remove'});
    }
  }
  function dockControls(expanded,mode){
    const wasDocked=bar.hasAttribute('data-wi-docked');
    if(wasDocked||expanded)closePickers();
    if(paletteHome.isConnected)paletteHome.replaceWith(palette);
    ink?.toggleAttribute('data-wi-docked',expanded&&mode==='drawing');
    // The selection controller owns inline display and the pinned position.
    // Only suppress its floating surfaces while the inspector can replace them.
    bar.toggleAttribute('data-wi-docked',expanded);
    shapeText?.toggleAttribute('data-wi-docked',expanded);
    if(wasDocked&&!expanded&&bar.style.display==='flex')positionSelection();
  }
  function drawingProperties(parent){
    const box=section(parent,label('그리기 설정','Drawing'));
    field(box,brush,label('종류','Brush'));
    if(brush.value==='eraser')field(box,ink.querySelector('[data-eraser-tip]'),label('모양','Tip'));
    field(box,width,label('두께','Width'),{units:'pt'});
    if(brush.value!=='eraser'){
      const colors=group(box,'wi-swatches');
      for(const value of ['#d32f2f','#1a56c4','#009688','#ffd43b','#673ab7','#243d51']){
        const chip=action(colors,label('선 색상','Stroke color')+' '+value,()=>setInkColor(value),{onlyIcon:true});
        chip.style.backgroundColor=value;
        update(()=>chip.setAttribute('aria-pressed',String(color.dataset.col===value)));
      }
      swatch(box,color,label('다른 색상','More colors'));
      field(box,opacity,label('불투명도','Opacity'),{units:'%',live:true});
      const sample=group(box,'wi-sample');
      const preview=icon('stroke');
      sample.append(preview);
      update(()=>{
        preview.style.color=color.dataset.col;
        preview.style.opacity=String(+opacity.value/100);
        preview.style.strokeWidth=String(Math.min(9,Math.max(.5,(+width.value||1)*.5)));
      });
    }
    forward(box,ink.querySelector('[data-ink-done]'),label('그리기 완료','Done drawing'),{picture:'check',cls:'wi-primary'});
  }
  function state(edit){
    if(!edit)return 'document';
    if(ink&&!ink.hidden&&brush&&width&&opacity&&color)return 'drawing';
    if(bar?.style.display!=='flex')return 'document';
    if(bar.classList.contains('mixedSelection'))return 'mixed';
    if(bar.classList.contains('imgSel'))return 'image';
    if($('tbTextCtl')?.style.display==='flex')return 'text';
    return 'shape';
  }
  function toggleCollapsed(){
    if(panel.hidden||!supported()||!editorStore.pages.length||root.hasAttribute('data-ws-inspector-hidden'))return;
    const restore=panel.contains(document.activeElement);
    collapsed=!collapsed;
    refresh();
    if(restore)panel.querySelector('.wi-collapse')?.focus({preventScroll:true});
  }
  function syncFoldShortcut(){
    const toggle=panel.querySelector('.wi-collapse');
    if(!toggle)return;
    const keys=foldShortcut();
    toggle.dataset.wsAction='inspectorFold';
    toggle.title=toggle.getAttribute('aria-label')+(keys?' ('+keys+')':'');
    if(keys)toggle.setAttribute('aria-keyshortcuts',keys.replace('Ctrl+','Control+'));
    else toggle.removeAttribute('aria-keyshortcuts');
  }
  function render(engineering,edit,mode){
    dockControls(edit&&!collapsed,mode);
    updates=[];
    panel.replaceChildren();
    const title=mode==='text'?label('문자 속성','Text properties'):
      mode==='shape'?label('도형 속성','Shape properties'):
      mode==='image'?label('이미지 속성','Image properties'):
      engineering?label('검토 도구함','Tool chest'):
      mode==='drawing'?label('펜 설정','Pen settings'):label('문서 속성','Document properties');
    panel.setAttribute('aria-label',title);
    panel.classList.toggle('wi-collapsed',collapsed);
    const heading=group(panel,'wi-heading');
    if(!collapsed)heading.append(el('h2','',title));
    const toggle=action(heading,(collapsed?label('펼치기','Expand'):label('접기','Collapse'))+' · '+title,
      toggleCollapsed,{edit:false,picture:'panel',onlyIcon:true,cls:'wi-collapse'});
    toggle.id='wsInspectorFold';
    toggle.setAttribute('aria-expanded',String(!collapsed));
    syncFoldShortcut();
    if(hide)action(heading,label('완전히 숨기기','Hide panel')+' · '+title,hide,
      {edit:false,picture:'remove',onlyIcon:true,cls:'wi-hide'}).dataset.wiSource='wsInspector';
    if(collapsed)return;
    const contents=group(panel,'wi-content');
    if(mode==='mixed'){
      const box=section(contents,''),count=el('h3');
      box.append(count);
      update(()=>{count.textContent=bar.querySelector('.mixedSelectionCount')?.textContent;});
      forward(box,$('tbDelete'),label('선택 항목 삭제','Delete selection'),{picture:'remove'});
    }
    if(mode==='text')textProperties(contents,'tb',bar.classList.contains('origText'));
    if(mode==='shape')shapeProperties(contents);
    if(mode==='image'){
      const box=section(contents,label('이미지','Image'));
      field(box,$('tbFillOp'),label('불투명도','Opacity'),{units:'%'});
      forward(box,$('tbImgCrop'),label('이미지 자르기','Crop image'));
    }
    if(mode==='drawing')drawingProperties(contents);
    if(engineering)toolChest(contents,mode==='drawing');
    if(edit&&engineering&&mode!=='drawing')shortcuts(contents,true);
    documentInfo(contents);
    if(edit&&!engineering&&mode==='document')shortcuts(contents);
  }
  const pageObserver=new ResizeObserver(schedule);
  const layoutObserver=new ResizeObserver(()=>{
    const next=panel.offsetWidth;
    if(next!==layoutWidth){
      layoutWidth=next;
      if(editorStore.pages.length)onLayout();
    }
  });
  function refresh(){
    if(frame)cancelAnimationFrame(frame);
    frame=0;
    available=supported() && editorStore.pages.length>0;
    onAvailability(available);
    panel.hidden=!available || root.hasAttribute('data-ws-inspector-hidden');
    const current=panel.hidden?null:$('pg'+editorStore.currentPage);
    if(current!==observedPage){
      pageObserver.disconnect();
      if(current)pageObserver.observe(current);
      observedPage=current;
    }
    if(panel.hidden){dockControls(false);key='';return;}
    english=root.lang.startsWith('en');
    const edit=writable(),engineering=edit&&root.dataset.workspace==='engineering';
    const mode=state(edit);
    const next=[english,engineering,collapsed,edit,mode,bar?.className,shapeText?.style.display,
      brush?.value==='eraser',...['tbInkBrush','tbFillCtl','tbArrowCtl','tbArrowHeadCtl','tbLineCap'].map(id=>$(id)?.hidden)].join('|');
    if(key!==next){key=next;render(engineering,edit,mode);}
    for(const sync of updates)sync();
  }
  // Observe controller output only, never the PDF DOM tree or the panel's own fields.
  const observer=new MutationObserver(schedule);
  observer.observe(palette,{attributes:true,attributeFilter:['style']});
  observer.observe(root,{attributes:true,attributeFilter:['lang','data-workspace','data-editor-mode','data-ws-pages','data-ws-mobile','data-ws-inspector-hidden']});
  observer.observe(body,{attributes:true,attributeFilter:['class']});
  for(const node of [bar,shapeText,ink,$('stFile'),$('stSel'),$('pageTotal'),$('btnText'),$('btnOrig'),$('btnDraw'),$('btnShape'),
     ...document.querySelectorAll('#statusbar .vm')]){
    if(!node)continue;
    observer.observe(node,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','disabled','style','data-col','class']});
    for(const type of ['input','change','wheel'])listen(node,type,schedule);
  }
  // Commit the previous numeric field before the canvas changes the selection.
  window.addEventListener('pointerdown',event=>{
    const active=document.activeElement;
    if(active!==event.target&&panel.contains(active)&&active.matches('input[type=number]'))active.blur();
  },{...options,capture:true});
  listen(room,'change',schedule);
  listen(window,'storage',event=>{
    if(event.key===presetKey){pens=readPens();key='';schedule();}
  });
  layoutObserver.observe(panel);
  refresh();
  return Object.freeze({refresh,toggleCollapsed,syncFoldShortcut,dispose(){
    controller.abort();observer.disconnect();pageObserver.disconnect();layoutObserver.disconnect();
    dockControls(false);
    if(frame)cancelAnimationFrame(frame);
    updates=[];panel.remove();
  }});
}
