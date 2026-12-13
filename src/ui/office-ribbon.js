// The ribbon moves live editor controls, including the buttons owned by the
// document and security controllers. Only Office-specific commands are new.
export function createOfficeRibbon({node,button,glyph,listen,tr,el,toolbar,tabs,tools,ribbon,menuBtn,palette,
    move,commands,store,shortcut,pageBtn,defaultTool,fullOutput,workPng,
    openSizeDialog,chooseTab,organize,renderTools}) {
  const root=document.documentElement;
  let active=false, folded=false, organizing=false, lastChrome='';
  const items=new Map();
  const fold=button('up',tr('리본 접기','Collapse ribbon'),()=>{folded=!folded;renderTools();},'wsOfficeFold');
  fold.hidden=true;
  fold.dataset.wsAction='officeFold';
  toolbar.append(fold);
  fold.setAttribute('aria-controls','wsTools');
  for(const [id,ko,en] of [
    ['home','홈','Home'],['edit','편집','Edit'],['comment','주석','Comment'],
    ['pages','페이지','Pages'],['convert','변환','Convert'],['view','보기','View'],['help','도움말','Help']
  ]){
    const tab=button(null,tr(ko,en),()=>{
      folded=false;
      chooseTab(id);
    });
    tab.dataset.tab=id;
    tab.dataset.wsAction='office'+id[0].toUpperCase()+id.slice(1);
    tabs.append(tab);
  }
  function stopPan(){
    if(document.body.classList.contains('officePan'))commands.pan(false);
  }
  function extra(id,icon,ko,en,run,options={}){
    const item=button(icon,tr(ko,en),run,'wsOfficeExtra');
    item.dataset.office=id;
    items.set(id,{item,options});
    return item;
  }
  const setting=name=>{el('btnSettings').click();document.querySelector('.setNavBtn[data-set-pane="'+name+'"]')?.click();};
  function output(value){
    el('btnDocumentTools').click();
    const field=el('documentOutput');
    if(field?.closest('.overlay.show')&&!field.disabled&&field.querySelector('option[value="'+value+'"]')){
      field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));
    }
  }
  function brush(value){
    if(!document.body.classList.contains('drawingMode'))el('btnDraw').click();
    const field=el('drawingBar').querySelector('[data-ink-brush]');
    if(field){field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));}
  }
  extra('hand','hand','이동','Pan',()=>commands.pan(!document.body.classList.contains('officePan')),{read:true,key:'officePan'});
  extra('insert','blank','PDF 삽입','Insert PDF',()=>commands.insertFile(false),{key:'officeInsert'});
  extra('photo','image','이미지','Image',()=>commands.insertFile(true),{key:'officeImage'});
  extra('remove','del','삭제','Delete',commands.deletePages,{selection:true,key:'officeRemove'});
  extra('size','resize','크기 변경','Resize',openSizeDialog,{key:'resizePages'});
  extra('crop','crop','자르기','Crop',commands.openCropDialog,{key:'officeCrop'});
  extra('arrow','arrow','화살표','Arrow',()=>document.querySelector('#shapeMenu [data-shape="arrow"]').click(),{key:'shapeArrow'});
  extra('ocr','scan','문자 인식','OCR',()=>output('pdf'),{key:'officeOCR'});
  extra('highlight','marker','형광펜','Highlight',()=>brush('highlighter'),{key:'officeMarker'});
  extra('erase','erasePart','지우개','Eraser',()=>brush('eraser'),{key:'officeEraser'});
  extra('guide','help','사용 안내','Guide',()=>el('setTutorialStart').click(),{always:true,key:'officeGuide'});
  extra('keys','keyboard','단축키','Shortcuts',()=>setting('shortcuts'),{always:true,key:'officeKeys'});
  extra('license','info','라이선스','Licenses',()=>setting('licenses'),{always:true,key:'officeLicense'});
  for(const [id,icon,ko,en,target,key] of [
    ['fit','fit','맞춤','Fit page','btnFitPage','fitPage'],['width','width','폭 맞춤','Fit width','btnFit','fitWidth'],
    ['thumbs','panel','썸네일','Thumbnails','wsThumbs','thumbs'],
    ['scroll','scroll','연속','Continuous','[data-vm="scroll"]','scrollView'],
    ['single','single','1장','Single','[data-vm="single"]','singleView'],
    ['double','double','2장','Two pages','[data-vm="double"]','doubleView'],
  ]){
    const source=target.startsWith('[')?document.querySelector('#statusbar '+target):el(target);
    extra(id,icon,ko,en,()=>source.click(),{read:true,source,key});
  }
  // Native title-bar actions always refer to the currently active document.
  function publish(){
    if(!commands.native)return;
    const save=el('btnSave').hidden?el('btnSaveAs'):el('btnSave');
    const caption=(ko,en,id)=>tr(ko,en)+(shortcut(id)?' ('+shortcut(id)+')':'');
    const state=active?{
      active:true,design:root.dataset.wsTheme,
      canSave:!save.disabled,canUndo:!el('btnUndo').disabled,canRedo:!el('btnRedo').disabled,
      save:save.id==='btnSaveAs'?caption('다른 이름으로 저장','Save as','saveAs'):caption('저장','Save','save'),
      undo:caption('실행 취소','Undo','undo'),redo:caption('다시 실행','Redo','redo'),
      settings:caption('설정','Settings','preferences'),
    }:{active:false};
    const signature=JSON.stringify(state);
    if(signature!==lastChrome){
      if(active||lastChrome)commands.publish(state);
      lastChrome=signature;
    }
  }
  function syncKeys(bind){
    for(const tab of tabs.children)bind(tab,shortcut(tab.dataset.wsAction));
    for(const {item,options} of items.values())if(options.key){
      item.dataset.wsAction=options.key;
      bind(item,shortcut(options.key));
    }
    bind(fold,shortcut('officeFold'));publish();
  }
  function run(action){
    if(!active)return;
    const tab=[...tabs.children].find(b=>b.dataset.wsAction===action);
    if(tab){if(!tabs.hidden)tab.click();return;}
    if(action==='officeFold'){if(!fold.hidden)fold.click();return;}
    for(const {item,options} of items.values())if(action===options.key){
      if(options.selection&&!item.getClientRects().length)return;
      if(organizing&&!item.disabled&&['officeImage','officeMarker','officeEraser','officePan'].includes(action))organize(false);
      item.click();break;
    }
  }
  function sync(editable){
    publish();
    if(!active)return;
    for(const [id,{item,options}] of items){
      const blocked=!options.always && (options.read?!store.pages.length:!editable);
      const deselected=options.selection&&(!store.selectedPages.size||store.selectedPages.size===store.pages.length);
      const disabled=!!(blocked||deselected||options.source?.disabled||
        (id==='ocr'&&el('btnDocumentTools')?.disabled)||(id==='insert'&&el('btnAppend')?.disabled));
      if(item.disabled!==disabled)item.disabled=disabled;
      if(options.source?.dataset.vm)item.setAttribute('aria-pressed',String(options.source.classList.contains('active')));
    }
    const pan=document.body.classList.contains('officePan');
    items.get('hand').item.setAttribute('aria-pressed',String(pan));
    const drawing=['Orig','Text','Draw','Shape','ConnectArrow','Region'].some(id=>el('btn'+id)?.classList.contains('active'));
    defaultTool.setAttribute('aria-pressed',String(!pan&&!drawing));
  }
  function place(enabled,showTabs,pageMode){
    if(active&&!enabled)stopPan();
    active=enabled;organizing=pageMode;
    if(!active&&lastChrome)publish();
    root.toggleAttribute('data-office',active);
    root.toggleAttribute('data-office-native',active&&commands.native);
    const expanded=active&&showTabs;
    fold.hidden=!expanded;
    if(root.hasAttribute('data-office-tabs')!==expanded)palette.firstChild.replaceWith(glyph(expanded?'search':'command'));
    root.toggleAttribute('data-office-tabs',expanded);
    if(active){
      if(tabs.parentNode!==toolbar)menuBtn.after(tabs);
      ribbon.append(tools);
    }else if(tabs.parentNode!==ribbon)ribbon.prepend(tabs);
    const label=tr(expanded?'명령 검색':'명령 찾기',expanded?'Search commands':'Commands');
    const span=palette.querySelector('.wsCaption');
    if(span.textContent!==label){
      span.textContent=label;
      palette.setAttribute('aria-label',label);
    }
    fold.setAttribute('aria-expanded',String(!folded));
    fold.title=tr(folded?'리본 펼치기':'리본 접기',folded?'Expand ribbon':'Collapse ribbon');
    fold.setAttribute('aria-label',fold.title);
    if(expanded&&folded)tools.hidden=true;
  }
  function draw(tab){
    const page=tab==='pages',home=tab==='home',edit=tab==='edit',comment=tab==='comment';
    const viewer=tab==='view',convert=tab==='convert',help=tab==='help';
    let group;
    function section(ko,en){
      group=node('div','wsOfficeGroup');
      group.setAttribute('role','group');group.setAttribute('aria-label',tr(ko,en));
      group.append(node('span','wsOfficeLegend',tr(ko,en)));
      tools.append(group);
    }
    function put(id,ko,en,parent=group){
      const b=typeof id!=='string'?id:items.get(id)?.item||el('btn'+id);
      if(!b)return;
      if(typeof id==='string'&&!items.has(id))move(id,parent);
      else parent.append(b);
      b.dataset.officeLabel=ko?tr(ko,en):b.querySelector('.lbl,.wsCaption')?.textContent.trim()||b.getAttribute('aria-label');
    }
    function stack(){
      const pair=node('div','wsOfficePair');group.append(pair);return pair;
    }
    section('파일','File');
    put('Open');put('Save');put('SaveAs','저장','Save as');put('Print');
    if(!help&&!convert){
      section('도구','Tools');
      put(defaultTool);put('hand');
    }
    if(home||edit){
      section('내용 편집','Content');
      put('Orig');put('Text');put('photo');put('Shape');
      if(edit){put('ConnectArrow','연결','Connect');put('Region','범위 복사','Copy area');put('crop');}
    }
    if(page||edit){
      section('쪽 관리','Manage');
      put('insert','삽입','Insert');put('Append');put(fullOutput,'추출','Extract');put('remove');
    }
    if(home||page){
      section('페이지','Pages');
      put('RotL','왼쪽 회전','Rotate left');put('RotR','오른쪽 회전','Rotate right');
      const sizes=stack();put('size',null,null,sizes);put('Blank','빈 페이지','Blank',sizes);
    }
    if(comment||home||page){
      section('검토','Review');
      put('Draw');
      if(comment){put('highlight');put('erase');put('Text');put('Shape');put('ConnectArrow','연결','Connect');}
      put('arrow');put('Region','범위 복사','Copy area');
    }
    if(home||page||convert){
      section('문서 작업','Document');
      if(home)put('Append');
      if(page&&!organizing)put(pageBtn,'쪽 정리','Organize');
      if(convert){put('DocumentTools','변환','Convert');put('Append');put(fullOutput,'추출','Extract');}
      put(workPng,convert?'이미지 내보내기':'내보내기',convert?'Export images':'Export');
      const security=stack();
      put('ocr',null,null,security);
      put('PdfLock','암호 설정','Protect',security);put('PdfUnlock','암호 해제','Unlock',security);
    }
    if(viewer){
      section('문서 보기','Page view');
      put('scroll');put('single');put('double');put('thumbs');
      section('배율','Zoom');put('width');
    }
    if(help){
      section('도움말','Help');put('guide');put('keys');put('license');
    }
    if(!help){
      section('탐색','Navigate');
      put('Search');put('fit');
    }
  }
  listen(tools,'click',e=>{
    if(!active)return;
    const target=e.target.closest('button');
    if(!target)return;
    if(target.dataset.office!=='hand')stopPan();
    if(organizing && (['btnOrig','btnText','btnDraw','btnShape','btnConnectArrow','btnRegion','btnSearch'].includes(target.id) ||
       ['hand','arrow','fit','photo'].includes(target.dataset.office)))organize(false);
  },true);
  listen(window,'keydown',e=>{
    if(!active || !document.body.classList.contains('officePan') || [' ','Shift','Control','Alt'].includes(e.key)||commands.isPanKey(e))return;
    stopPan();
  },true);
  listen(tools,'wheel',e=>{
    if(!active||e.ctrlKey||e.shiftKey||tools.scrollWidth<=tools.clientWidth+1||!e.deltaY)return;
    tools.scrollLeft+=e.deltaY;e.preventDefault();
  });
  return {place,draw,sync,syncKeys,run,fold,stopPan};
}
