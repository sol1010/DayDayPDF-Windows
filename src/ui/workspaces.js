// Keep the real command nodes. Reparenting preserves their live title, disabled
// state, keyboard bindings, analytics and platform-specific implementations.
const designs = ['fluent', 'glass', 'material'];
const workspaces = {
  studio: ['Studio', '편집과 디자인', 'Editing & design', 'M3 4h18v16H3zM8 4v16M16 4v16m-6-3h4'],
  office: ['Office', '사무용 리본', 'Ribbon', 'M3 4h18v16H3zM3 11h18M6 7.5h2m2 0h2m2 0h4'],
  engineering: ['Engineering', '도면 검토', 'Drawing review', 'M4 4h16v16H4zM4 9h16M9 9v11M14 15l2-2 2 2-2 2z'],
  focus: ['Focus', '집중 읽기', 'Reading', 'M7 3h10v18H7zM10 8h4m-4 4h4m-4 4h3'],
  touch: ['Touch', '펜과 터치', 'Pen & touch', 'M13 4H3v16h16v-9M9 15l1-4 9-9 3 3-9 9z'],
  tasks: ['Task Hub', '변환과 정리', 'Document tools', 'M3 4h18v16H3zM10 4v16M5.5 8h2m-2 4h2m-2 4h2'],
};
const paths = {
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  hand:'M6 12V6a1.5 1.5 0 0 1 3 0v5-8a1.5 1.5 0 0 1 3 0v8-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v7l1-2a1.8 1.8 0 0 1 3 2l-3 6q-1 3-5 3h-4q-3 0-5-4l-3-6a1.6 1.6 0 0 1 3-1l1 1',
  up:'m5 15 7-7 7 7',arrow:'M4 20 20 4M10 4h10v10',
  scan:'M3 8V5h4m10 0h4v3M3 16v3h4m10 0h4v-3M7 9h10M7 12h8M7 15h6',
  marker:'M6 13 17 2l5 5-11 11-5-5M4 15l5 5H2zM12 22h10',
  fit:'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M6 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0m9 4 3 3',
  width:'M2 4v16m20-16v16M5 12h14M9 8l-4 4 4 4m6-8 4 4-4 4',
  double:'M2 5h20v14H2zM12 5v14',single:'M5 2h14v20H5z',scroll:'M4 2h16v8H4zM4 14h16v8H4z',
  help:'M12 22a10 10 0 1 0 0-20 10 10 0 1 0 0 20M8.5 9a3.5 3.5 0 1 1 5 3l-1.5 1v1m0 3v.2',
  info:'M12 22a10 10 0 1 0 0-20 10 10 0 1 0 0 20M12 11v6m0-10v.3',
  keyboard:'M2 5h20v14H2zM5 9h1m3 0h1m3 0h1m3 0h1M5 12h1m3 0h1m3 0h1m3 0h1M7 15h10',
  copy:'M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM4 16H3V5a2 2 0 0 1 2-2h10v2',
  cut:'M9 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0m0 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8.5 8.5 21 21M8.5 15.5 21 3',
  paste:'M8 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h3M16 4h2a1 1 0 0 1 1 1v2M9 2h6v4H9zM11 10h10v12H11z',
  del:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  blank:'M5 3h9l5 5v13H5zM14 3v5h5M9 14h6m-3-3v6',
  crop:'M6 2v16h16M2 6h16v16',
  dupImg:'M8 3h13v13H8zM3 8v13h13M8 14l5-5 3 3 2-2 3 3M17 6v1',
  front:'M5 3h14M12 21V7m-6 6 6-6 6 6',
  back:'M5 21h14M12 3v14m-6-6 6 6 6-6',
  connectArrow:'M3 14h7v7H3zM10 14 20 4M12 4h8v8',
  erasePart:'M9 20 3 14 14 3l7 7-10 10H9zm-2-10 8 8M10 20h11',
  polyAddPoint:'M3 18l7-11 4 5M3 16v4m-2-2h4M13 18h8m-4-4v8',
  polyRemovePoint:'M3 18l7-11 4 5M2 17h2v2H2zM13 18h8',
  polyClose:'M3 11 12 3l9 8-4 10H7zM7 21l-4-10',
  menu:'M3 6h18M3 12h18M3 18h18', down:'m6 9 6 6 6-6',
  command:'M9 9h6v6H9zM9 9H6a3 3 0 1 1 3-3v3zm6 0V6a3 3 0 1 1 3 3zm0 6h3a3 3 0 1 1-3 3zm-6 0v3a3 3 0 1 1-3-3z',
  pages:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  pointer:'M5 3l15 10-7 1-3 7z', pencil:'M4 15 16 3l5 5L9 20l-6 1zM13 6l5 5',
  image:'M3 4h18v16H3zM3 17l5-5 4 4 3-3 6 6M16 8h1v1h-1z',
  output:'M12 16V3m-5 5 5-5 5 5M4 13v7h16v-7', resize:'M4 9V4h5m6 16h5v-5M4 4l6 6m4 4 6 6',
  close:'M6 6l12 12M6 18 18 6', print:'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
  open:'M3 18V5h7l2 3h8v3H6l-3 8h16l3-8h-3', save:'M4 4h12l4 4v12H4zM8 4v6h7V4m-7 16v-6h8v6',
  left:'M3 11a9 9 0 1 1 2 7M3 5v6h6',right:'M21 11a9 9 0 1 0-2 7m2-13v6h-6',
  merge:'M4 3h12v5H9v8H4zM9 8h11v13H9zM12 14h5m-2.5-2.5v5',
  translate:'M4 7h16l-4-4M20 17H4l4 4', settings:'M3 7h7m4 0h7M3 17h10m4 0h4M10 5h4v4h-4zM13 15h4v4h-4z',
  panel:'M3 4h18v16H3zM9 4v16M5 8h2m-2 4h2',
  topPanel:'M3 4h18v16H3zM3 9h18M6 6.5h2m2 0h2',
  toolPanel:'M3 4h18v16H3zM3 14.5h18M8 17.25h1m2.5 0h1m2.5 0h1',
  properties:'M3 4h18v16H3zM15 4v16m2-12h2m-2 4h2',
  dark:'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
  light:'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  swatch:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z',
};
function glyph(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','wsGlyph'); path.setAttribute('d', paths[id] || workspaces[id][3]);
  svg.append(path); return svg;
}
function node(tag, cls = '', text) {
  const el = document.createElement(tag); el.className = cls;
  if (text) el.textContent = text;
  return el;
}
function button(icon, label, action, cls = '') {
  const el = node('button', 'wsBtn ' + cls);
  el.type = 'button'; el.title = label; el.setAttribute('aria-label', label);
  if (icon) el.append(glyph(icon));
  el.append(node('span','wsCaption',label));
  if (action) el.onclick = action;
  return el;
}
// Keep the original command targets and their document / clipboard checks.
function mountContextMenus(listen,shortcut,reserved) {
  const menus=[...document.querySelectorAll('.wsContextMenu')];
  const icons={rotL:'left',rotR:'right',rot90:'right',cropImg:'crop',exportDlg:'output',printSel:'print',editParagraph:'pencil'};
  const bindings={blank:'blankPage',rotL:'rotL',rotR:'rotR',resize:'resizePages',exportDlg:'extractPages',printSel:'printPages',connectArrow:'connectArrow'};
  const fixed={copy:'Ctrl+C',cut:'Ctrl+X',paste:'Ctrl+V',del:'Delete',close:'Escape'};
  const items=[];
  for(const menu of menus){
    for(const item of menu.querySelectorAll('button')){
      const cmd=item.dataset.cmd || 'close',label=item.querySelector('.wsCaption');
      const icon=icons[cmd]||cmd;
      item.prepend(glyph(icon));
      label.id=menu.id+'-'+cmd+'-label';
      item.setAttribute('aria-labelledby',label.id);
      item.setAttribute('role','menuitem');
      item.tabIndex=-1;
      if(bindings[cmd])item.dataset.wsAction=bindings[cmd];
      items.push({item,cmd});
    }
    listen(menu,'click',e=>{
      const item=e.target.closest('button');
      if(!item || item.classList.contains('dim') || item.hidden){
        e.preventDefault();e.stopPropagation();
      }else if(item.classList.contains('wsContextClose')){
        e.stopPropagation();menu.style.display='none';
      }
    },true);
  }
  function sync(bind){
    for(const {item,cmd} of items){
      const key=bindings[cmd]?shortcut(bindings[cmd]):fixed[cmd]||'';
      bind(item,key && cmd!=='close' && !bindings[cmd] && reserved(key)?'':key);
    }
  }
  const current=()=>menus.find(menu=>menu.style.display==='block');
  function dismiss(){
    const menu=current();
    if(menu)menu.style.display='none';
    return !!menu;
  }
  listen(window,'resize',dismiss);
  listen(window,'keydown',e=>{
    const menu=current();
    if(!menu||e.defaultPrevented||e.isComposing||['Control','Shift','Alt','Meta'].includes(e.key))return;
    const visible=[...menu.querySelectorAll('button')].filter(b=>b.getClientRects().length);
    const enabled=visible.filter(b=>!b.classList.contains('dim'));
    const index=enabled.indexOf(document.activeElement);
    const letter=e.code?.startsWith('Key')?e.code.slice(3):e.key===' '?'Space':e.key.length===1?e.key.toUpperCase():e.key;
    const combo=(e.ctrlKey?'Ctrl+':'')+(e.altKey?'Alt+':'')+(e.shiftKey?'Shift+':'')+letter;
    const hit=visible.find(b=>b.dataset.wsKey===combo);
    if(hit){
      if(!e.repeat&&!hit.classList.contains('dim'))hit.click();
    }else if(['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
      const n=enabled.length;
      const next=e.key==='Home'?0:e.key==='End'?n-1:e.key==='ArrowUp'?(index<1?n-1:index-1):(index+1)%n;
      enabled[next]?.focus();
    }else if(index>=0&&(e.key==='Enter'||e.key===' ')){
      if(!e.repeat)enabled[index].click();
    }else{dismiss();return;}
    e.preventDefault();e.stopPropagation();
  },true);
  return {sync,dismiss};
}
// Use a single tooltip for controls that move between the bar, ribbons and side panels.
function mountCommandHints({listen,tr,shortcut,toolKeys}) {
  const tip=node('div','wsHint'),row=node('div','wsHintRow'),title=node('strong'),key=node('kbd'),detail=node('div','wsHintDetail');
  tip.id='wsCommandHint';tip.hidden=true;tip.setAttribute('role','tooltip');tip.dataset.i18nIgnore='';
  row.append(title,key);tip.append(row,detail);document.body.append(tip);
  const scope=':is(#toolbar,#wsTools,#wsTabs,#wsPageActions,#wsFileMenu,#statusbar,#workspaceInspector,#drawingBar,#textBar,#shapeTextBar,#wsQuickActions,#wsOutline,.wsWelcome)';
  const selector=scope+' :is(button,a,input,select),#shapeMenu [data-shape],.wsContextMenu button';
  const descriptions={
    officeFold:['메뉴 탭을 남기고 리본만 접거나 펼칩니다.','Keep the tabs visible and toggle the ribbon.'],
    officeHome:['편집, 회전, 검토 등 자주 쓰는 명령을 모아 봅니다.','Browse editing, rotation and review tools.'],
    officeEdit:['원문, 글자, 이미지와 도형을 편집합니다.','Edit text, images and shapes.'],
    officeComment:['펜과 형광펜, 화살표 등 검토 도구를 모아 봅니다.','Browse pens, highlighters and arrows.'],
    officePages:['삽입, 병합, 추출과 페이지 정리 도구를 엽니다.','Insert, merge, extract and organize pages.'],
    officeConvert:['파일 형식 변환과 이미지 내보내기 도구를 엽니다.','Convert documents and save pages as images.'],
    officeView:['페이지 보기 방식과 배율을 선택합니다.','Adjust page layout and zoom.'],
    officeHelp:['사용 안내, 단축키와 라이선스를 확인합니다.','Find the guide, shortcuts and licenses.'],
    officeGuide:['편집기 사용법을 단계별로 확인합니다.','Start the guided tour.'],
    officeKeys:['현재 단축키를 확인하거나 변경합니다.','View or change keyboard shortcuts.'],
    officeLicense:['프로그램에 사용된 라이선스를 확인합니다.','View license information.'],
    officeCrop:['페이지에서 남길 영역을 지정합니다.','Choose the page area to keep.'],
    officeMarker:['형광펜으로 강조할 부분을 표시합니다.','Mark important areas with a highlighter.'],
    officeEraser:['그린 선을 지웁니다.','Erase ink strokes.'],
    officePan:['페이지를 드래그해 이동합니다. Esc로 종료합니다.','Drag to pan. Press Esc to stop.'],
    officeInsert:['선택한 페이지 뒤에 다른 PDF를 삽입합니다.','Insert a PDF after the selected pages.'],
    officeImage:['현재 페이지에 이미지 파일을 삽입합니다.','Insert an image on the current page.'],
    officeRemove:['선택한 페이지를 삭제합니다.','Delete selected pages.'],
    officeOCR:['문자 인식으로 검색 가능한 PDF를 만듭니다.','Recognize text to make a searchable PDF.'],
    fileMenu:['열기, 저장, 인쇄 등 파일 명령을 모아 봅니다.','Browse file commands such as Open, Save and Print.'],
    thumbs:['페이지 미리보기 목록을 표시하거나 숨깁니다.','Show or hide page thumbnails.'],
    topToolbar:['상단 도구 모음을 표시하거나 숨깁니다.','Show or hide the top toolbar.'],
    workspaceTools:['현재 작업 환경의 도구 모음을 표시하거나 숨깁니다.','Show or hide tools for this workspace.'],
    inspector:['오른쪽에서 문서 정보와 도구 설정을 확인합니다.','See document details and tool settings on the right.'],
    inspectorFold:['오른쪽 패널을 좁게 접거나 원래 너비로 펼칩니다.','Collapse the right panel or expand it to its full width.'],
    openFile:['PDF 파일을 선택해 새 탭에서 엽니다.','Choose a PDF to open in a new tab.'],
    save:['현재 문서의 변경 사항을 저장합니다.','Save changes to the current document.'],
    saveAs:['새 이름이나 위치를 선택해 사본을 저장합니다.','Save a copy with a new name or location.'],
    print:['인쇄할 페이지와 출력 방식을 선택합니다.','Preview pages and choose print options.'],
    undo:['마지막 편집을 되돌립니다.','Reverse the last edit.'],
    redo:['실행 취소한 편집을 다시 적용합니다.','Reapply the last undone edit.'],
    search:['현재 문서에서 글자를 찾습니다.','Find text in this document.'],
    commands:['이름이나 단축키로 기능을 찾습니다.','Find commands by name or shortcut.'],
    organize:['페이지를 선택해 순서를 바꾸거나 회전하고 추출합니다.','Reorder, rotate or extract selected pages.'],
    blankPage:['문서에 빈 페이지를 추가합니다.','Add a blank page to the document.'],
    rotL:['페이지를 왼쪽으로 90도 돌립니다.','Rotate pages 90 degrees left.'],
    rotR:['페이지를 오른쪽으로 90도 돌립니다.','Rotate pages 90 degrees right.'],
    clearPages:['페이지 정리에서 선택한 페이지를 모두 해제합니다.','Clear the selection in Organize pages.'],
    resizePages:['선택한 페이지의 용지 크기를 변경합니다.','Change the size of selected pages.'],
    printPages:['선택한 페이지만 인쇄하도록 인쇄 창을 엽니다.','Preview and print only the selected pages.'],
    merge:['여러 PDF를 한 문서로 합칩니다.','Combine PDF files into one document.'],
    extractPages:['선택한 페이지를 별도 PDF로 저장합니다.','Save the selected pages as a separate PDF.'],
    convert:['문서 형식을 바꾸거나 OCR로 글자를 인식합니다.','Convert documents or recognize text with OCR.'],
    images:['페이지를 이미지 파일로 내보냅니다.','Save pages as image files.'],
    selectTool:['편집 도구를 끄고 개체를 선택합니다.','Leave the current tool and select objects.'],
    multiPick:['여러 개체를 한 번에 선택합니다.','Select multiple objects.'],
    fitPage:['현재 페이지 전체가 보이도록 배율을 조절합니다.','Fit the entire current page in the window.'],
    fitWidth:['페이지 너비를 창에 맞춥니다.','Match the page width to the window.'],
    draw:['펜, 형광펜 또는 지우개를 사용합니다.','Use a pen, highlighter or eraser.'],
    regionCopy:['영역을 드래그해 이미지로 복사합니다.','Drag over an area to copy it as an image.'],
    connectArrow:['두 도형을 화살표로 연결합니다.','Link two shapes with an arrow.'],
    addText:['페이지를 눌러 글자를 추가합니다.','Click the page to add text.'],
    lockPdf:['PDF를 열 때 필요한 암호를 설정합니다.','Set a password to open the PDF.'],
    unlockPdf:['PDF의 암호 보호를 해제합니다.','Remove password protection from the PDF.'],
    preferences:['화면, 단축키와 프로그램 동작을 설정합니다.','Change appearance, shortcuts and app preferences.'],
    appearance:['테마와 작업 도구 배치를 선택합니다.','Choose a theme and workspace layout.'],
    language:['메뉴와 도구의 표시 언어를 선택합니다.','Choose the interface language.'],
  };
  let target=null,timer=0,savedTitle=null,previous=null;
  function hide(){
    clearTimeout(timer);tip.hidden=true;
    if(!target)return;
    if(savedTitle && !target.hasAttribute('title'))target.title=savedTitle;
    if(target.getAttribute('aria-describedby')===tip.id){
      if(previous)target.setAttribute('aria-describedby',previous);else target.removeAttribute('aria-describedby');
    }
    target=null;
  }
  function show(b){
    if(!b.isConnected||!b.getClientRects().length){hide();return;}
    const source=document.getElementById(b.dataset.wiSource) ||
      (b.dataset.wiView && document.querySelector('#statusbar [data-vm="'+b.dataset.wiView+'"]')) ||
      (b.dataset.wiShape && document.querySelector('#shapeMenu [data-shape="'+b.dataset.wiShape+'"]')) || b;
    const action=source.dataset.wsAction || (source.hasAttribute('data-language-toggle')?'language':'');
    const spec=toolKeys[action];
    const ariaKey=source.getAttribute('aria-keyshortcuts')?.split(' ')[0].replace('Control+','Ctrl+');
    let keys=source.dataset.wsKey ?? (shortcut(action)||ariaKey||'');
    let name=b.getAttribute('aria-label') || (b.closest('.wsContextMenu')&&b.querySelector('.wsCaption').textContent) || (spec && tr(spec[1],spec[2])) ||
      b.querySelector('.lbl,.wsCaption')?.textContent.trim() || savedTitle || b.textContent.trim();
    let help=descriptions[action]?tr(...descriptions[action]):b.closest('.wsContextMenu')?savedTitle:'';
    if(keys && name.endsWith(' ('+keys+')'))name=name.slice(0,-keys.length-3);
    if(source.id==='btnHome'){
      keys=tr('포커스 후 Enter','Enter when focused');
      help=tr('공식 홈페이지를 브라우저에서 엽니다.','Open the official website in your browser.');
    }else if(source.id==='btnSaveAs'){
      name=tr('다른 이름으로 저장','Save as');
    }else if(source.id==='btnShape'){
      name=tr('도형 삽입','Insert shape');
      keys=tr('사각형 ','Rectangle ')+shortcut('shapeRect')+' · '+tr('타원 ','Ellipse ')+shortcut('shapeCircle');
      help=tr('도형을 고른 뒤 페이지에서 드래그해 그립니다.','Choose a shape, then drag to draw it on the page.');
    }else if(source.dataset.shape){
      help=source.dataset.shape==='polyline'
        ? tr('점을 차례로 클릭하고 우클릭해 마칩니다.','Click each point and right-click to finish.')
        : tr('페이지에서 드래그해 그립니다.','Drag on the page to draw.');
    }else if(action==='editMode'){
      name=tr('원본 편집','Edit original');
      if(shortcut('editTextOnly'))help=tr('인식된 텍스트만 편집','Edit recognized text only')+'  '+shortcut('editTextOnly');
    }else if(source.id==='btnZoomIn'||source.id==='btnZoomOut'){
      name=tr(source.id==='btnZoomIn'?'확대':'축소',source.id==='btnZoomIn'?'Zoom in':'Zoom out');
      keys=tr('Ctrl+휠','Ctrl+wheel');
    }else if(source.id==='zoomInput')name=tr('배율 입력 · 100%로 보기','Zoom level · Actual size');
    else if(source.id==='pageJump'){name=tr('페이지 번호 입력','Go to page');keys='Enter';}
    if(action&&!keys)keys=tr('단축키 미지정','No shortcut assigned');
    if(!name){hide();return;}
    title.textContent=name;key.textContent=keys;key.hidden=!keys;
    detail.textContent=help;detail.hidden=!help;
    tip.hidden=false;b.setAttribute('aria-describedby',tip.id);
    const r=b.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight;
    let x=r.left+(r.width-w)/2,y=r.bottom+7;
    if(b.closest('#main #wsTools,#workspaceInspector,#wsFileMenu,.wsContextMenu')&&r.width<innerWidth/2&&
       (r.right+w+8<innerWidth||r.left>w+8)){
      x=r.right+w+8<innerWidth?r.right+8:r.left-w-8;y=r.top+(r.height-h)/2;
    }else if(y+h>innerHeight-6)y=r.top-h-7;
    tip.style.left=Math.round(Math.max(6,Math.min(x,innerWidth-w-6)))+'px';
    tip.style.top=Math.round(Math.max(6,Math.min(y,innerHeight-h-6)))+'px';
  }
  function enter(e){
    if(e.pointerType==='touch'||e.buttons||!(e.target instanceof Element))return;
    const b=e.target.closest(selector);
    if(!b||b===target||e.type==='focusin'&&!b.matches(':focus-visible'))return;
    hide();target=b;savedTitle=b.getAttribute('title');previous=b.getAttribute('aria-describedby');
    // Keep the native title for touch and restore it when leaving the control.
    if(savedTitle)b.removeAttribute('title');
    timer=setTimeout(()=>show(b),e.type==='focusin'?100:320);
  }
  const leave=e=>{if(target?.contains(e.target)&&!target.contains(e.relatedTarget))hide();};
  listen(document,'pointerover',enter,true);listen(document,'pointerout',leave,true);
  listen(document,'focusin',enter);listen(document,'focusout',leave);
  listen(window,'scroll',e=>{if(target&&e.target.contains?.(target))hide();},true);
  for(const type of ['pointerdown','keydown','resize','blur'])listen(window,type,hide,type!=='blur');
  return ()=>{hide();tip.remove();};
}
export function mountWorkspaces({ settings, editorStore: store, isViewer, canEdit, shortcut=()=>'', toolKeys, reserved,
  createOfficeRibbon,officeCommands,publishPanels,
  selectTool, gotoPage, onLayout, refreshOrganizer, selectAll, clearSelection, toggleSelect,
  openPrintDialog, openSizeDialog, openExportDialog, focusThumbnails, allowPrint = () => true }) {
  const root = document.documentElement, body = document.body;
  const el = id => document.getElementById(id);
  const toolbar = el('toolbar'), main = el('main'), viewer = el('viewer'), sidebar = el('sidebar');
  const tr = (ko, en) => (window.anfyPDFI18n || window.DaydayPDFI18n)?.language === 'en' || root.lang === 'en' ? en : ko;
  // The Windows minimum is 667 DIP. Keep the desktop workspace intact at that width.
  const small = matchMedia('(width < 640px)');
  const abort = new AbortController();
  const listen = (target, event, fn, capture = false) => target.addEventListener(event, fn, {capture,signal:abort.signal});
  const read = key => { try { return settings[key].read(); } catch { return null; } };
  const save = (key,val) => { try { settings[key].write(val); } catch {} };
  const prefs = [];
  let layout, officeTab = 'home', pageMode = false, priorHidden = false, currentDoc, priorView;
  let toolsHidden=false, topHidden=false, inspectorHidden=false;
  const language = (s) => s[0].toUpperCase()+s.slice(1);
  const label = tr('테마와 작업 환경', 'Theme and workspace');
  const glassInput = el('setGlassEffect');
  const openDocument=button('open',tr('PDF 열기','Open PDF'),()=>el('btnOpen').click(),'wsPrimary');
  const welcome=node('div','wsWelcome');
  const findCommand=button('command',tr('명령 찾기','Commands'));
  findCommand.dataset.wsCommand='';
  welcome.append(openDocument,findCommand);
  el('dropHint').append(welcome);
  const originalLabel=el('btnOrig').querySelector('.lbl');
  const textLabel=el('btnText').querySelector('.lbl');
  textLabel.textContent=tr('글자 추가','Add text');
  originalLabel.textContent=tr('원본 편집','Edit original');
  const selectedDesign = () => root.hasAttribute('data-glass') ? 'glass' :
    (read('workspaceTheme') === 'material' ? 'material' : 'fluent');
  function setDesign(id) {
    save('workspaceTheme', id);
    glassInput.checked = id === 'glass';
    glassInput.dispatchEvent(new Event('change',{bubbles:true}));
    syncDesign();
  }
  function syncDesign() {
    const design = selectedDesign();
    root.dataset.wsTheme = design;
    switcher.title = label + ' · ' + language(design) + ' / ' + workspaces[layout][0];
    switcher.setAttribute('aria-label',switcher.title);
    for (const panel of prefs) {
      for (const b of panel.querySelectorAll('[data-design],[data-layout],[data-color-mode]')) {
        const on = b.dataset.design === design || b.dataset.layout === layout || b.dataset.colorMode === root.dataset.theme;
        b.setAttribute('aria-pressed',String(on));
      }
    }
  }
  const themeRow = document.querySelector('.themeOptions');
  const colorLabel=tr('색상 모드','Color mode');
  function preferencePanel(quick=false) {
    const panel=node('div','wsChoices');
    panel.setAttribute('data-i18n-ignore','');
    const themes=node('div','wsThemes'), modes=node('div','wsModes');
    for (const id of designs) {
      const b=button(null,language(id),()=>setDesign(id));
      b.dataset.design=id;
      const sample=node('span','wsSample');
      sample.setAttribute('aria-hidden','true');
      sample.append(node('i',''),node('i',''),node('i',''));
      b.prepend(sample); themes.append(b);
    }
    for (const [id,[name,ko,en]] of Object.entries(workspaces)) {
      const b=button(id,name,()=>{save('workspace',id); applyLayout(id);});
      b.title=tr(ko,en); b.dataset.layout=id;
      b.lastChild.append(node('small','',tr(ko,en))); modes.append(b);
    }
    panel.append(node('strong','wsLegend',tr('디자인 테마','Design theme')),themes);
    if (quick && themeRow) {
      // Use the host's available modes and the same save/notify path as full settings.
      const colors=node('div','wsColors');
      colors.setAttribute('role','group');
      colors.setAttribute('aria-label',colorLabel);
      const names={dark:tr('다크','Dark'),light:tr('라이트','Light'),white:tr('화이트','White'),black:tr('블랙','Black')};
      for (const opt of themeRow.querySelectorAll('.themeOpt[data-theme]')) {
        const id=opt.dataset.theme;
        const b=button(id==='black'||id==='white'?'swatch':id,names[id],()=>opt.click());
        b.dataset.colorMode=id;
        colors.append(b);
      }
      panel.append(node('strong','wsLegend',colorLabel),colors);
    }
    panel.append(node('strong','wsLegend',tr('작업 환경','Workspace')),modes);
    prefs.push(panel); return panel;
  }
  if (themeRow) {
    themeRow.before(preferencePanel());
    themeRow.querySelector('label').textContent=colorLabel;
    glassInput.closest('label').hidden=true;
  }
  const switcher=button('studio',label,null,'wsSwitch');
  switcher.id='wsSwitch'; switcher.append(glyph('down'));
  const palette=button('command',tr('명령 찾기','Commands'),null,'wsCommand');
  palette.dataset.wsCommand='';
  const menuBtn=button('menu',tr('파일','File'),null,'wsFile');
  const pageBtn=button('pages',tr('페이지 정리','Organize pages'),()=>organize(!pageMode),'wsPageButton');
  const panelControls=node('div','wsPanelControls');
  panelControls.id='wsPanelControls';
  panelControls.setAttribute('role','group');
  panelControls.setAttribute('aria-label',tr('패널 표시','Panel visibility'));
  panelControls.setAttribute('data-i18n-ignore','');
  const panelButtons=new Map();
  function panelButton(key,icon,controls,cls='') {
    const b=button(icon,'',()=>togglePanel(key),'wsPanelButton '+cls);
    b.id='ws'+language(key);
    b.setAttribute('aria-controls',controls);
    panelButtons.set(key,b);
    panelControls.append(b);
    return b;
  }
  const thumb=panelButton('thumbs','panel','sidebar','wsCompact');
  panelButton('topToolbar','topPanel','toolbar');
  const toolButton=panelButton('workspaceTools','toolPanel','wsTools wsTabs');
  const inspectorButton=panelButton('inspector','properties','workspaceInspector');
  const edit=button('pencil',tr('편집 도구','Edit tools'),()=>togglePanel('workspaceTools'),'wsFocusToggle');
  const spacer=toolbar.querySelector('.toolbarSpacer')||el('btnSettings');
  el('btnHome').after(menuBtn);
  // Keep the command targets for search, shortcuts and the Office View tab.
  // The Windows title bar hosts their visible menu independently of both bars.
  if(publishPanels){
    panelControls.classList.add('wsPark');
    panelControls.hidden=true;
    body.append(panelControls);
  }else menuBtn.after(panelControls);
  spacer.before(pageBtn,edit);
  spacer.after(palette,switcher);
  const options=node('div','wsPop wsOptions'), file=node('div','wsPop wsFileMenu');
  options.id='wsAppearance'; file.id='wsFileMenu';
  options.append(preferencePanel(true));
  const settingsLink=button('settings',tr('전체 설정','All settings'),()=>el('btnSettings').click());
  options.append(settingsLink); body.append(file,options);
  let menu=null, owner=null;
  function close(returnFocus=false) {
    if (!menu) return;
    menu.hidden=true; owner.setAttribute('aria-expanded','false');
    if (returnFocus) owner.focus({preventScroll:true});
    menu=owner=null;
  }
  function position() {
    if (!menu) return;
    const box=owner.getBoundingClientRect();
    menu.style.left=Math.max(8,Math.min(box.left,innerWidth-menu.offsetWidth-8))+'px';
    menu.style.top=Math.max(6,Math.min(box.bottom+7,innerHeight-menu.offsetHeight-8))+'px';
  }
  function popup(btn,panel) {
    panel.hidden=true; panel.setAttribute('role','group');
    panel.setAttribute('aria-label',btn.title);
    btn.setAttribute('aria-controls',panel.id);btn.setAttribute('aria-expanded','false');
    btn.onclick=event=>{
      const wasOpen=menu===panel;
      close(); if (wasOpen) return;
      owner=btn;menu=panel;panel.hidden=false;btn.setAttribute('aria-expanded','true');
      panel.scrollTop=0;
      position();
      if (event.detail===0) panel.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
    };
  }
  popup(switcher,options); popup(menuBtn,file);
  const disposeHints=mountCommandHints({listen,tr,shortcut,toolKeys});
  const contextMenus=mountContextMenus(listen,shortcut,reserved);
  listen(window,'pointerdown',e=>{ if(menu&&!menu.contains(e.target)&&!owner.contains(e.target))close(); },true);
  listen(document,'click',e=>{ if(menu && (file.contains(e.target)||settingsLink.contains(e.target))) close(); });
  listen(window,'keydown',e=>{
    if(e.defaultPrevented)return;
    if (menu && e.key==='Escape') { e.preventDefault();e.stopImmediatePropagation();close(true);return; }
    if(e.key==='Escape' && el('shapeMenu')?.getClientRects().length){
      e.preventDefault();e.stopImmediatePropagation();
      el('shapeMenu').style.display='none';
      el('btnShape')?.focus({preventScroll:true});
      return;
    }
    if (menu && ['ArrowDown','ArrowUp'].includes(e.key)) {
      const items=[...menu.querySelectorAll('button:not(:disabled)')].filter(b=>b.getClientRects().length);
      const step=e.key==='ArrowDown'?1:-1;
      items[(items.indexOf(document.activeElement)+step+items.length)%items.length]?.focus();
      e.preventDefault(); e.stopPropagation();
    } else if (pageMode && e.key==='Escape' && !document.querySelector('.overlay.show,dialog[open]')) {
      organize(false);e.preventDefault();e.stopPropagation();
    }
  }, true);
  listen(document,'focusin',e=>{if(menu && !menu.contains(e.target)&&owner!==e.target)close();});
  listen(toolbar,'scroll',position);
  const tools=node('div','wsTools'), tabs=node('div','wsTabs'), group=node('div','wsPageActions');
  tools.id='wsTools'; tools.setAttribute('role','group');tools.setAttribute('aria-label',tr('작업 도구','Tools'));
  tabs.id='wsTabs';group.id='wsPageActions';
  const ribbon=node('div','wsRibbon');
  ribbon.append(tabs);
  toolbar.after(ribbon); main.before(group);
  let lastPanelState='';
  function syncPanelButtons() {
    const items=[];
    function state(key,shown,ko,en,shortKo,shortEn) {
      const b=panelButtons.get(key),keyText=shortcut(key);
      const title=tr(ko+(shown?' 숨기기':' 표시'),(shown?'Hide ':'Show ')+en);
      if(publishPanels && !b.hidden)items.push({key,shown,name:tr(ko,language(en)),hint:title,shortcut:keyText||''});
      const caption=b.querySelector('.wsCaption'), text=tr(shortKo,shortEn);
      if(caption.textContent!==text)caption.textContent=text;
      b.dataset.wsAction=key;
      b.title=title+(keyText?' ('+keyText+')':'');
      b.setAttribute('aria-label',title);
      b.setAttribute('aria-pressed',String(shown));
      if(keyText)b.setAttribute('aria-keyshortcuts',keyText.replace('Ctrl+','Control+'));
      else b.removeAttribute('aria-keyshortcuts');
    }
    state('thumbs',!sidebar.classList.contains('hidden'),'썸네일','thumbnails','썸네일','Thumbnails');
    state('topToolbar',!topHidden,'상단 도구 모음','top toolbar','상단 바','Top bar');
    state('workspaceTools',!toolsHidden,'작업 도구 모음','workspace toolbar','도구','Tools');
    if(layout==='engineering')state('inspector',!inspectorHidden,'검토 도구함','tool chest','검토','Review');
    else state('inspector',!inspectorHidden,'문서 속성 패널','properties panel','속성','Properties');
    if(publishPanels){
      const state={title:tr('패널 표시','Panel visibility'),items};
      const signature=JSON.stringify(state);
      if(signature!==lastPanelState){lastPanelState=signature;publishPanels(state);}
    }
  }
  function syncToolVisibility(){
    const reader=isViewer(),focus=layout==='focus',hide=toolsHidden;
    root.toggleAttribute('data-ws-tools-hidden',hide);
    tools.hidden=reader||(pageMode&&(layout!=='office'||small.matches))||hide;
    tabs.hidden=layout!=='office'||tools.hidden;
    edit.hidden=reader||!focus||pageMode;
    edit.setAttribute('aria-expanded',String(!hide));
    toolButton.hidden=reader||pageMode;
    thumb.hidden=pageMode;
    syncPanelButtons();
  }
  function panelHidden(key) {
    if(key==='thumbs')return pageMode ? priorHidden : sidebar.classList.contains('hidden');
    if(key==='workspaceTools')return toolsHidden;
    return key==='inspector' ? inspectorHidden : topHidden;
  }
  function setPanelHidden(key,hidden) {
    if(key==='thumbs'){
      if(pageMode)priorHidden=hidden;
      else sidebar.classList.toggle('hidden',hidden);
    }else if(key==='workspaceTools'){
      toolsHidden=hidden;
      if(hidden)el('shapeMenu').style.display='none';
    }else if(key==='inspector'){
      inspectorHidden=hidden;
      root.toggleAttribute('data-ws-inspector-hidden',inspectorHidden);
      if(inspectorHidden && el('workspaceInspector')?.contains(document.activeElement))
        inspectorButton.focus({preventScroll:true});
    }else if(key==='topToolbar'){
      topHidden=hidden;
      const active=!publishPanels && panelControls.contains(document.activeElement);
      if(!publishPanels){
        if(topHidden)el('statusbar').prepend(panelControls);
        else menuBtn.after(panelControls);
      }
      root.toggleAttribute('data-ws-top-hidden',topHidden);
      (topHidden?el('statusbar'):toolbar).scrollLeft=0;
      if(active)panelButtons.get(key).focus({preventScroll:true});
    }
  }
  function refreshPanels(toolsChanged) {
    if(toolsChanged){renderTools();return;}
    compactNeeded=true;syncPanelButtons();syncFrame();queuePosition();onLayout();
  }
  function restorePanels(beforeRender=false) {
    let changed=false, toolsChanged=false;
    for(const key of panelButtons.keys()){
      if(key==='thumbs' && body.classList.contains('tutorialActive'))continue;
      const hidden=settings.panels.isHidden(key,layout);
      if(hidden===panelHidden(key))continue;
      setPanelHidden(key,hidden);
      changed=true;
      if(key==='workspaceTools')toolsChanged=true;
    }
    if(changed && !beforeRender)refreshPanels(toolsChanged);
  }
  function togglePanel(key,remember=true) {
    if(key==='thumbs' && pageMode){organize(false);return;}
    const b=panelButtons.get(key);
    if(!b || b.hidden)return;
    close();
    const hidden=!panelHidden(key);
    if(remember)settings.panels.setHidden(key,layout,hidden);
    setPanelHidden(key,hidden);
    refreshPanels(key==='workspaceTools');
  }
  // The spacer keeps the actual reading area in flex layout while the PDF
  // itself scrolls on a separate surface behind the surrounding controls.
  const frame=node('div','wsViewport');
  frame.id='wsViewport'; frame.setAttribute('aria-hidden','true');
  viewer.before(frame);
  // Use native scroll thumbs above Glass so the page can paint through the
  // scrollbar gutters. The viewer remains the only owner of page position.
  const rails=['vertical','horizontal'].map(axis=>{
    const vertical=axis==='vertical';
    const track=node('div','wsScrollTrack '+axis);
    track.setAttribute('aria-hidden','true');track.tabIndex=-1;
    const extent=node('div','');
    track.append(extent);main.append(track);
    const pos=vertical?'scrollTop':'scrollLeft';
    const size=vertical?'height':'width';
    const pageSize=vertical?'scrollHeight':'scrollWidth';
    const visibleSize=vertical?'clientHeight':'clientWidth';
    let synced=0;
    function follow(){
      const next=viewer[pos];
      if(track[pos]!==next)track[pos]=next;
      synced=track[pos];
    }
    listen(track,'scroll',()=>{
      if(track[pos]!==synced && track[visibleSize])viewer[pos]=track[pos];
    });
    function measure(){
      if(!track[visibleSize])return;
      const range=viewer[pageSize]-viewer[visibleSize];
      const length=(track[visibleSize]+Math.max(0,range))+'px';
      if(extent.style[size]!==length)extent.style[size]=length;
      track.classList.toggle('wsIdle',range<=0);
      follow();
    }
    return {track,measure,follow};
  });
  listen(viewer,'scroll',()=>{
    if(root.dataset.wsTheme==='glass'&&!small.matches&&!pageMode)for(const rail of rails)rail.follow();
  });
  const original = new Map();
  const remember = id=>{
    const b=original.get(id)?.b || el('btn'+id);
    if (b && !original.has(id)) {const mark=document.createComment(id);b.before(mark);original.set(id,{b,mark});}
    return b;
  };
  const move = (id,dest) => {const b=remember(id);if (b)dest.append(b);};
  const restored = () => { for (const {b,mark} of original.values()) mark.after(b); };
  const edits=['Orig','Text','Draw','Shape','ConnectArrow','Region','MultiPick'];
  const fileItems=[
    ['Open','open','파일 열기','Open'],['Save','save','저장','Save'],
    ['SaveAs','save','다른 이름으로 저장','Save as'],['Append','merge','PDF 병합','Merge PDFs'],
    ['Blank','open','빈 페이지 추가','Add blank page'],
    ['RotL','left','왼쪽 회전','Rotate left'],['RotR','right','오른쪽 회전','Rotate right'],
    ['DocumentTools','translate','변환','Convert'],['Print','print','인쇄','Print'],
    ['Undo','left','실행 취소','Undo'],['Redo','right','다시 실행','Redo'],
    ['Settings','settings','설정','Settings']
  ];
  const fileRefs=[];
  for (const [id,icon,ko,en] of fileItems) {
    const target=el('btn'+id); if(!target)continue;
    const b=button(icon,tr(ko,en),()=>{close();target.click();});
    file.append(b);fileRefs.push([target,b]);
  }
  const toImage=()=>{
    if (isViewer() || el('btnDocumentTools')?.disabled)return;
    el('btnDocumentTools')?.click();
    const list=el('documentOutput');
    if(list?.closest('.overlay.show') && !list.disabled && list.querySelector('[value="png"]')) {
      list.value='png'; list.dispatchEvent(new Event('change',{bubbles:true}));
    }
  };
  const png=()=>button('image',tr('이미지 내보내기','Export images'),toImage,'wsPng');
  const exportFile=png();file.lastChild.before(exportFile);
  const defaultTool=button('pointer',tr('선택','Select'),selectTool,'wsChoose');
  const fullOutput=button('output',tr('페이지 추출','Extract pages'),openExportDialog,'wsExtract');
  const workPng=png();
  const pageTitle=node('strong','wsCount');
  const pageItems=[
    button(null,tr('전체 선택','Select all'),()=>{focusThumbnails();selectAll();},'wsSelectAll'),
    button(null,tr('선택 해제','Clear'),clearSelection,'wsClearAll'),
    button('left',tr('왼쪽 회전','Rotate left'),()=>el('btnRotL').click()),
    button('right',tr('오른쪽 회전','Rotate right'),()=>el('btnRotR').click()),
    button('resize',tr('크기 변경','Resize'),openSizeDialog),
    button('print',tr('인쇄','Print'),()=>openPrintDialog(true),'wsPrintPages'),
    button('output',tr('추출','Extract'),openExportDialog,'wsPrimary'),
  ];
  group.append(pageTitle,...pageItems,button('close',tr('닫기','Close'),()=>organize(false),'wsCompact'));
  const printPages=group.querySelector('.wsPrintPages');
  const shapeTools={};
  for(const item of document.querySelectorAll('#shapeMenu [data-shape]')){
    const shape=item.dataset.shape;
    if(shape!=='rect' && shape!=='ellipse')shapeTools['shape'+language(shape)]=item;
  }
  const keyTargets={
    ...shapeTools,
    fileMenu:menuBtn,openFile:el('btnOpen'),preferences:el('btnSettings'),appearance:switcher,
    get language(){return toolbar.querySelector('[data-language-toggle]');},
    organize:pageBtn,merge:el('btnAppend'),blankPage:el('btnBlank'),extractPages:fullOutput,
    clearPages:pageItems[1],resizePages:pageItems[4],printPages:pageItems[5],
    prevPage:el('pgPrev'),nextPage:el('pgNext'),
    scrollView:el('statusbar').querySelector('[data-vm="scroll"]'),
    singleView:el('statusbar').querySelector('[data-vm="single"]'),
    doubleView:el('statusbar').querySelector('[data-vm="double"]'),
    convert:el('btnDocumentTools'),images:workPng,selectTool:defaultTool,
    lockPdf:el('btnPdfLock'),unlockPdf:el('btnPdfUnlock'),fitPage:el('btnFitPage'),
  };
  function runShortcut(action){
    if(action.startsWith('office')||(action==='resizePages'&&!pageMode&&root.hasAttribute('data-office'))){
      officeRibbon.run(action);return;
    }
    const b=keyTargets[action];
    if(!b||b.hidden||b.disabled)return;
    if(isViewer()&&!['openFile','fileMenu','language','preferences','appearance','fitPage','prevPage','nextPage','scrollView','singleView','doubleView'].includes(action))return;
    if(b.parentNode===group&&!pageMode)return;
    if(b.dataset.shape&&(pageMode||el('btnShape').disabled||b.classList.contains('dim')))return;
    if(['fileMenu','appearance','language'].includes(action)&&topHidden)togglePanel('topToolbar',false);
    if(b!==owner)close();
    b.click();
  }
  const shortcuts=new Map([
    ...Object.entries({Save:'save',SaveAs:'saveAs',Print:'print',Undo:'undo',Redo:'redo',RotL:'rotL',RotR:'rotR',
      Orig:'editMode',Text:'addText',Draw:'draw',ConnectArrow:'connectArrow',Region:'regionCopy',MultiPick:'multiPick',
      Fit:'fitWidth',Thumbs:'thumbs'}).map(([id,key])=>[el('btn'+id),key]),
    [el('zoomInput'),'actualSize'],[edit,'workspaceTools'],[openDocument,'openFile'],[exportFile,'images'],
    [settingsLink,'preferences'],[pageItems[2],'rotL'],[pageItems[3],'rotR'],[pageItems[6],'extractPages'],
  ]);
  function syncShortcuts(){
    syncPanelButtons();
    for(const [action,b] of Object.entries(keyTargets))if(b)shortcuts.set(b,action);
    for(const [target,b] of fileRefs)shortcuts.set(b,shortcuts.get(target));
    const commandKey=reserved('Ctrl+K')?'':'Ctrl+K';
    const searchKey=reserved('Ctrl+F')?'':'Ctrl+F';
    const bind=(b,key)=>{
      if(!b)return;
      if(key)b.setAttribute('aria-keyshortcuts',key.replace('Ctrl+','Control+'));
      else b.removeAttribute('aria-keyshortcuts');
      b.dataset.wsKey=key;
      if(b.parentNode===file||b.parentNode?.classList.contains('wsContextMenu')){
        const kbd=b.querySelector('kbd')||node('kbd');
        kbd.dataset.i18nIgnore='';
        kbd.textContent=key;kbd.hidden=!key; b.append(kbd);
      }
    };
    contextMenus.sync(bind);
    officeRibbon.syncKeys(bind);
    for(const [b,action] of shortcuts){
      if(!b||!action)continue;
      b.dataset.wsAction=action;
      const key=shortcut(action);
      bind(b,key);
      if(toolKeys[action]||b.parentNode===file||b===edit||pageItems.includes(b)){
        const name=b.getAttribute('aria-label')||(toolKeys[action]?tr(toolKeys[action][1],toolKeys[action][2]):b.textContent.trim());
        b.title=name+(key?' ('+key+')':'');
      }
    }
    for(const b of [palette,findCommand]){
      b.dataset.wsAction='commands';bind(b,commandKey);
      b.title=b.getAttribute('aria-label')+(commandKey?' ('+commandKey+')':'');
    }
    el('btnSearch').dataset.wsAction='search';bind(el('btnSearch'),searchKey);
    bind(pageItems[0],'Ctrl+A');
    bind(group.lastChild,'Escape');
    el('btnShape').setAttribute('aria-keyshortcuts',[shortcut('shapeRect'),shortcut('shapeCircle')].map(s=>s.replace('Ctrl+','Control+')).join(' '));
    for(const b of document.querySelectorAll('#shapeMenu [data-shape]')){
      const action={rect:'shapeRect',ellipse:'shapeCircle'}[b.dataset.shape];
      if(action)bind(b,shortcut(action));
    }
  }
  const statusbar=el('statusbar'),readBar=node('div','wsReadProgress'),readValue=node('i','');
  readBar.append(readValue);statusbar.after(readBar);
  let updating=false;
  function organize(on) {
    if (on && (isViewer() || !store.pages.length || !canEdit())) return;
    if(on===pageMode)return;
    if (on) {
      priorView={top:viewer.scrollTop,left:viewer.scrollLeft,zoom:store.zoom};
      selectTool();focusThumbnails();priorHidden=sidebar.classList.contains('hidden');
      currentDoc=store.activeDocument;sidebar.classList.remove('hidden');
    } else {
      sidebar.classList.toggle('hidden',priorHidden);
    }
    if(on&&layout==='office')officeTab='pages';
    pageMode=on; root.toggleAttribute('data-ws-pages',on);
    // Tiles already in view won't generate another intersection on entry.
    if (on) refreshOrganizer();
    pageBtn.setAttribute('aria-pressed',String(on)); renderTools();
    if (!on) {
      if(store.activeDocument===currentDoc && priorView.zoom===store.zoom)
        viewer.scrollTo({left:priorView.left,top:priorView.top,behavior:'instant'});
      sidebar.querySelector('.thumb.current')?.scrollIntoView({block:'nearest'});
      currentDoc=priorView=null;
    }
  }
  listen(sidebar,'click',e=>{
    if(!pageMode)return;
    const tile=e.target.closest('.thumb'); if(!tile)return;
    e.stopImmediatePropagation();focusThumbnails();
    if(e.detail<2)toggleSelect(+tile.dataset.k,e.shiftKey);
  },true);
  listen(sidebar,'dblclick',e=>{
    const tile=e.target.closest('.thumb');if (!pageMode || !tile)return;
    const k=+tile.dataset.k;organize(false);gotoPage(k+1);
  },true);
  const compactTabs=['home','edit','pages','convert'];
  const officeRibbon=createOfficeRibbon({node,button,glyph,listen,tr,el,toolbar,tabs,tools,ribbon,menuBtn,palette,
    move,commands:officeCommands,store,shortcut,pageBtn,defaultTool,fullOutput,workPng,
    openSizeDialog,organize,renderTools,chooseTab(id){
      officeTab=id;
      if(pageMode&&id!=='pages')organize(false);
      else renderTools();
    }});
  let resizeFrame=0, destroyed=false, modeReader=isViewer(), compactNeeded=true;
  function setPixels(element,property,value) {
    const pixels=Math.max(0,value)+'px';
    if(element.style.getPropertyValue(property)!==pixels)element.style.setProperty(property,pixels);
  }
  function syncFrame() {
    if(destroyed || !frame.offsetWidth) return;
    // End the scrollbar above the full-width bottom bar. Floating controls
    // leave the paper visible underneath and are already covered by the insets.
    const footer=layout==='focus'?readBar:root.dataset.wsTheme==='glass'?null:statusbar;
    setPixels(main,'--ws-footer-height',footer?.offsetHeight||0);
    // Only reserve a track when the native horizontal scrollbar is present.
    setPixels(main,'--ws-scrollbar-height',footer===statusbar?viewer.offsetHeight-viewer.clientHeight:0);
    const r=frame.getBoundingClientRect();
    const edges={left:r.left,top:r.top,right:viewer.clientWidth-r.right,bottom:viewer.clientHeight-r.bottom};
    for(const [edge,value] of Object.entries(edges))setPixels(viewer,'--ws-inset-'+edge,value);
  }
  // Re-evaluate density on a window or command-set change, not on every
  // page scroll. The file menu always exposes the secondary commands.
  function fitToolbar() {
    compactNeeded=false;
    toolbar.classList.remove('wsCondensed','wsTight','wsMini');
    if(small.matches || !toolbar.clientWidth) return;
    if(root.dataset.toolbarDisplay==='labels' && toolbar.scrollWidth>toolbar.clientWidth+2)toolbar.classList.add('wsCondensed');
    if(toolbar.scrollWidth>toolbar.clientWidth+2)toolbar.classList.add('wsTight');
    if(toolbar.scrollWidth>toolbar.clientWidth+2)toolbar.classList.add('wsMini');
  }
  function queuePosition() {
    if(resizeFrame || destroyed)return;
    resizeFrame=requestAnimationFrame(()=>{
      resizeFrame=0;
      if(compactNeeded){fitToolbar();if(pageMode)refreshOrganizer();}
      syncFrame();
      for(const rail of rails)rail.measure();
      if(layout==='studio'&&!small.matches&&!tools.hidden){
        const r=(frame.offsetWidth?frame:viewer).getBoundingClientRect();
        tools.style.setProperty('--ws-mid',(r.left+r.width/2-main.getBoundingClientRect().left)+'px');
        tools.style.setProperty('--ws-width',Math.max(100,r.width-12)+'px');
      }
      position();
    });
  }
  function syncStatus() {
    const reader=isViewer(), has=store.pages.length>0;
    root.toggleAttribute('data-ws-empty',!has);
    const editable=!reader && has && !el('btnText').disabled;
    if(pageMode && (!editable || store.activeDocument!==currentDoc || sidebar.classList.contains('hidden'))) {
      organize(false);return;
    }
    if(modeReader!==reader){modeReader=reader;renderTools();return;}
    for (const [target,b] of fileRefs) {
      b.disabled=target.disabled;
      b.hidden=target.hidden || (reader&&target.hasAttribute('data-editor-only')) ||
        (target.id==='btnPrint' && !allowPrint()) ||
        (['btnUndo','btnRedo'].includes(target.id)&&!toolbar.classList.contains('wsMini')&&layout!=='focus');
    }
    openDocument.disabled=el('btnOpen').disabled;
    exportFile.hidden=reader;
    workPng.disabled=exportFile.disabled=!!el('btnDocumentTools')?.disabled;
    const selected=store.selectedPages.size;
    pageBtn.disabled=!editable;
    fullOutput.disabled=!editable || !selected;
    defaultTool.disabled=!editable;
    if(layout==='office')officeRibbon.sync(editable);
    if(pageMode){
      printPages.hidden=!allowPrint();
      pageTitle.textContent=small.matches ? tr(selected+'개 선택',selected+' selected') :
        tr('페이지 정리  ·  '+selected+'개 선택','Pages  ·  '+selected+' selected');
      pageItems.forEach((b,i)=>{ b.disabled=!editable || (i!==0&&!selected); });
    }
    readValue.style.width=(has ? (store.currentPage+1)*100/store.pages.length : 0)+'%';
  }
  function renderTools() {
    if(updating)return;
    compactNeeded=true;
    updating=true;
    restored();tools.replaceChildren();
    root.toggleAttribute('data-ws-mobile',small.matches);
    const reader=isViewer(), office=layout==='office', focus=layout==='focus';
    syncToolVisibility();
    // One organizer button also serves the command palette. Studio keeps its
    // floating dock for editing, while page-oriented tool groups own it directly.
    if(pageBtn.parentNode!==toolbar)edit.before(pageBtn);
    pageBtn.hidden=reader||pageMode;
    group.hidden=!pageMode;
    readBar.hidden=!focus;
    if(small.matches&&!compactTabs.includes(officeTab))officeTab='home';
    for(const t of tabs.children){
      t.hidden=small.matches&&!compactTabs.includes(t.dataset.tab);
      t.setAttribute('aria-pressed',String(t.dataset.tab===officeTab));
    }
    officeRibbon.place(office&&!reader&&!small.matches,!tabs.hidden,pageMode);
    if(!office||small.matches||reader){
      if(small.matches||focus)tabs.after(tools);else main.prepend(tools);
    }
    const all=ids=>ids.forEach(id=>move(id,tools));
    const sep=()=>tools.append(node('span','wsDivider'));
    const editing=()=>{tools.append(defaultTool);all(edits);};
    const pages=()=>{if(!tools.hidden)tools.append(pageBtn);};
    if(office&&!reader&&!small.matches&&!tabs.hidden){
      officeRibbon.draw(officeTab);
    }else if(!reader && !pageMode && office&&small.matches){
      all(['Blank','RotL','RotR',...edits]);
      tools.replaceChildren();
      if(officeTab==='home'){ editing();sep();all(['Blank','RotL','RotR']);sep();pages();tools.append(workPng);}
      if(officeTab==='edit'){ editing();sep();all(['Append']); }
      if(officeTab==='pages'){ pages();all(['Blank','RotL','RotR','Append']);tools.append(fullOutput); }
      if(officeTab==='convert'){tools.append(workPng);if(!tools.hidden)all(['DocumentTools']);all(['Append']);tools.append(fullOutput);}
    } else if(!reader && !pageMode){
      if(layout==='tasks'){
        // File commands (open, save and print) always belong to the top bar.
        tools.append(node('strong','wsTaskTitle',tr('페이지 작업','Pages')));
        pages();all(['Append']);tools.append(fullOutput);sep();
        tools.append(node('strong','wsTaskTitle',tr('변환 및 내보내기','Convert & Export')));
        if(!tools.hidden)all(['DocumentTools']);
        tools.append(workPng);sep();
        tools.append(node('strong','wsTaskTitle',tr('편집 도구','Editing')));editing();
      } else {
        editing();
        if(layout!=='studio'){sep();pages();}
        if(layout==='engineering') {sep();all(['RotL','RotR','Blank']);}
        if(layout==='touch') tools.append(workPng);
      }
    }
    if (pageMode&&(!office||small.matches||tabs.hidden)) all(edits);
    // Secondary commands retain their original handlers and states even when
    // their ribbon tab is closed. They stay in the DOM for keyboard shortcuts.
    for(const {b} of original.values()) if(!b.isConnected) parking.append(b);
    tools.scrollLeft=0;
    updating=false; syncStatus();syncFrame();queuePosition();onLayout();
  }
  const parking=node('div','wsPark');
  parking.hidden=true;toolbar.append(parking);
  function applyLayout(id) {
    layout=Object.hasOwn(workspaces,id)?id:'studio';
    root.dataset.workspace=layout;
    restorePanels(true);
    switcher.firstChild.replaceWith(glyph(layout));
    switcher.querySelector('.wsCaption').textContent=workspaces[layout][0];
    officeTab='home';
    syncDesign();renderTools();
  }
  // Padding changes the viewer's content box, so write it on the next frame.
  const resize=new ResizeObserver(queuePosition);
  resize.observe(frame);resize.observe(viewer);resize.observe(main);resize.observe(toolbar);
  resize.observe(el('pagesBox'));
  for(const rail of rails)resize.observe(rail.track);
  const state=new MutationObserver(syncStatus);
  for (const [target] of fileRefs.concat([[el('btnText')]]))state.observe(target,{attributes:true,attributeFilter:['hidden','disabled']});
  for (const id of ['stFile','stSel','pageTotal']) state.observe(el(id),{childList:true});
  const panelObserver=new MutationObserver(syncPanelButtons);
  panelObserver.observe(sidebar,{attributes:true,attributeFilter:['class']});
  panelObserver.observe(root,{attributes:true,attributeFilter:['lang']});
  state.observe(sidebar,{attributes:true,attributeFilter:['class']});
  state.observe(body,{attributes:true,attributeFilter:['class']});
  const designObserver=new MutationObserver(syncDesign);
  const officeObserver=new MutationObserver(()=>{if(layout==='office')syncStatus();});
  for(const key of ['Orig','Text','Shape','Region','Draw','ConnectArrow']){
    officeObserver.observe(el('btn'+key),{attributes:true,attributeFilter:['class']});
  }
  for(const vm of statusbar.querySelectorAll('[data-vm]'))officeObserver.observe(vm,{attributes:true,attributeFilter:['class']});
  officeObserver.observe(root,{attributes:true,attributeFilter:['data-ws-theme','lang']});
  designObserver.observe(root,{attributes:true,attributeFilter:['data-glass','data-theme']});
  listen(small,'change',renderTools);
  const invalidateSize=()=>{compactNeeded=true;queuePosition();};
  const densityObserver=new MutationObserver(invalidateSize);
  densityObserver.observe(root,{attributes:true,attributeFilter:['data-toolbar-display','data-toolbar-size','lang','data-ws-theme']});
  listen(window,'resize',invalidateSize);
  listen(menuBtn,'click',syncStatus);
  const contents=new MutationObserver(invalidateSize);
  contents.observe(toolbar,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
  listen(window,'storage',e=>{
    if (!e.key||e.key==='pdfEditor.workspace') applyLayout(read('workspace'));
    else if(settings.panels.matches(e.key))restorePanels();
    if (!e.key||e.key==='pdfEditor.workspaceTheme')syncDesign();
  });
  listen(document,'visibilitychange',()=>{if(!document.hidden)restorePanels();});
  listen(glassInput,'change',syncDesign);
  listen(document,'click',e=>{ if(pageMode && e.target.closest('#btnReaderMode'))organize(false); },true);
  applyLayout(read('workspace'));
  syncShortcuts();
  return {
    togglePanel,restorePanels,syncPanelButtons,syncShortcuts,runShortcut,
    setInspectorAvailable(available){
      if(inspectorButton.hidden === available){
        inspectorButton.hidden = !available;
        syncPanelButtons();
      }
    },
    closeTop() {
      if(contextMenus.dismiss())return true;
      if(menu){close(true);return true;}
      if(pageMode&&!document.querySelector('.overlay.show,dialog[open]')){organize(false);return true;}
      return false;
    },
    dispose() {
      disposeHints();
      officeObserver.disconnect();officeRibbon.fold.remove();officeRibbon.stopPan();
      for(const attr of ['data-office','data-office-native','data-office-tabs'])root.removeAttribute(attr);
      destroyed=true;abort.abort();resize.disconnect();state.disconnect();contents.disconnect();designObserver.disconnect();densityObserver.disconnect();panelObserver.disconnect();
      cancelAnimationFrame(resizeFrame);restored();original.forEach(({mark})=>mark.remove());
      for (const n of [parking,ribbon,frame,tools,group,file,options,menuBtn,switcher,palette,edit,pageBtn,panelControls,readBar,welcome,...prefs]) n.remove();
      for(const rail of rails)rail.track.remove();
      main.style.removeProperty('--ws-footer-height');
      main.style.removeProperty('--ws-scrollbar-height');
      for (const edge of ['left','top','right','bottom']) viewer.style.removeProperty('--ws-inset-'+edge);
      glassInput.closest('label').hidden=false;
      for(const attr of ['data-ws-theme','data-workspace','data-ws-pages','data-ws-mobile','data-ws-empty','data-ws-tools-hidden','data-ws-inspector-hidden','data-ws-top-hidden'])root.removeAttribute(attr);
    }
  };
}
