// The editor owns permissions, document mutations, undo and clipboard transactions.
// Each entry addresses an existing command or a choice in an existing dialog.
const commands = [
  // Control[:variant], Korean label, English label, search terms, keymap action.
  ['btnOpen', 'PDF 열기', 'Open PDF', '파일 불러오기 가져오기 open file'],
  ['btnSave', '저장', 'Save', '파일 저장하기', 'save'],
  ['btnSaveAs', '다른 이름으로 저장', 'Save as', '사본 복사본 다른이름 새이름 save a copy', 'saveAs'],
  ['btnPrint', '인쇄 미리보기', 'Print preview', '프린트 출력 인쇄하기 print', 'print'],
  ['btnSearch', '문서에서 찾기', 'Find in document', '검색 본문 검색 내용 검색 텍스트 search find'],
  ['btnOrig', '원본 편집', 'Edit original', '기존 글자 수정 텍스트 편집 개체 편집 모드 edit text', 'editMode'],
  ['btnOrig:text', '인식된 텍스트 편집', 'Edit recognized text', '글자 수정 OCR 문자 편집', 'editTextOnly'],
  ['btnText', '글자 추가', 'Add text', '글자 쓰기 입력 텍스트 상자 삽입 type text box', 'addText'],
  ['btnDraw', '그리기', 'Draw', '펜 마커 형광펜 주석 필기 pen ink markup', 'draw'],
  ['btnThumbs', '썸네일 패널 전환', 'Toggle thumbnails', '페이지 목록 미리보기 섬네일 사이드바 sidebar pages', 'thumbs'],
  ['wsWorkspaceTools', '작업 도구 모음 표시/숨기기', 'Toggle workspace toolbar', '작업 도구모음 편집 도구 리본 숨기기 표시 dock ribbon hide show', 'workspaceTools'],
  ['wsInspector', '문서 속성 패널 표시/숨기기', 'Toggle document properties', '오른쪽 창 속성 검토 도구함 숨기기 표시 inspector tool chest hide show', 'inspector'],
  ['wsInspectorFold', '문서 속성 패널 접기/펼치기', 'Collapse/expand document properties', '오른쪽 창 검토 도구함 접기 펼치기 inspector tool chest collapse expand', 'inspectorFold'],
  ['wsTopToolbar', '상단 도구 모음 표시/숨기기', 'Toggle top toolbar', '도구모음 상단 메뉴 숨기기 표시 menu bar hide show', 'topToolbar'],
  ['wsPageButton', '페이지 정리', 'Organize pages', '페이지 순서 변경 이동 정렬 전체 선택 썸네일 그리드 thumbnails reorder grid'],
  ['btnUndo', '실행 취소', 'Undo', '되돌리기', 'undo'],
  ['btnRedo', '다시 실행', 'Redo', '재실행', 'redo'],
  ['btnAppend', 'PDF 병합', 'Merge PDFs', '파일 합치기 결합 문서 묶기 combine join append'],
  ['btnPrint:selection', '선택한 페이지 인쇄', 'Print selected pages', '선택 영역 출력 print selection'],
  ['btnThumbs:extract', '선택한 페이지 추출', 'Extract selected pages', '분할 내보내기 쪽 저장 Export split', 'extractPages'],
  ['btnBlank', '빈 페이지 추가', 'Insert blank page', '새 페이지 삽입 add page'],
  ['btnRotL', '페이지 왼쪽 회전', 'Rotate pages left', '반시계 90도 rotate', 'rotL'],
  ['btnRotR', '페이지 오른쪽 회전', 'Rotate pages right', '시계 방향 90도 rotate', 'rotR'],
  ['btnFitPage', '페이지 전체 맞춤', 'Fit page', '화면 맞춤 전체 보기 fit screen'],
  ['btnFit', '폭 맞춤', 'Fit width', '너비 맞추기 가로 맞춤', 'fitWidth'],
  ['btnZoomIn', '확대', 'Zoom in', '크게 배율'],
  ['btnZoomOut', '축소', 'Zoom out', '작게 배율'],
  ['btnRegion', '영역 복사', 'Copy region', '범위 복사 캡처 snapshot capture', 'regionCopy'],
  ['btnMultiPick', '다중 선택', 'Select multiple objects', '여러 개체 선택 multi select', 'multiPick'],
  ['btnShape:rect', '사각형 삽입', 'Insert rectangle', '도형 네모 shape box', 'shapeRect'],
  ['btnShape:ellipse', '원 또는 타원 삽입', 'Insert ellipse', '도형 원형 shape circle', 'shapeCircle'],
  ['btnShape:line', '직선 삽입', 'Insert line', '도형 선분 shape', 'shapeLine'],
  ['btnShape:arrow', '화살표 삽입', 'Insert arrow', '도형 방향 shape', 'shapeArrow'],
  ['btnShape:triangle', '삼각형 삽입', 'Insert triangle', '도형 shape', 'shapeTriangle'],
  ['btnShape:star', '별 삽입', 'Insert star', '도형 shape', 'shapeStar'],
  ['btnShape:polyline', '연결선 삽입', 'Insert polyline', '도형 선분 shape', 'shapePolyline'],
  ['btnConnectArrow', '연결 화살표', 'Connect shapes', '도형 연결선 connector', 'connectArrow'],
  ['btnDocumentTools', '문서 변환', 'Convert document', '내보내기 이미지 변환 Export'],
  ['btnDocumentTools:png', 'PNG 이미지로 내보내기', 'Export PNG images', '이미지로 저장 사진 그림 변환 png zip', 'images'],
  ['btnDocumentTools:jpg', 'JPG 이미지로 내보내기', 'Export JPG images', '이미지로 저장 사진 그림 변환 jpeg zip'],
  ['btnDocumentTools:pdf', 'OCR 검색 가능한 PDF', 'OCR searchable PDF', '텍스트 문자 인식 스캔 scan'],
  ['btnDocumentTools:editable-pdf', 'OCR 편집 가능한 PDF', 'OCR editable PDF', '텍스트 문자 인식 스캔 scan'],
  ['btnDocumentTools:docx', 'Word 문서로 변환', 'Convert to Word', '워드 문서 변환 docx'],
  ['btnDocumentTools:xlsx', 'Excel 문서로 변환', 'Convert to Excel', '엑셀 표 문서 변환 xlsx'],
  ['btnDocumentTools:pptx', 'PowerPoint로 변환', 'Convert to PowerPoint', '파워포인트 문서 변환 pptx'],
  ['btnDocumentTools:hwp', '한글 문서로 변환', 'Convert to HWP', '한컴 한글 문서 변환 hwp'],
  ['btnDocumentTools:import', '문서를 PDF로 변환', 'Convert document to PDF', '가져오기 워드 엑셀 한글 import hwpx'],
  ['btnPdfLock', 'PDF 암호 설정', 'Set PDF password', '잠금 보호 비밀번호 lock protect'],
  ['btnPdfUnlock', 'PDF 암호 해제', 'Remove PDF password', '잠금 해제 비밀번호 unlock'],
  ['btnSettings', '설정', 'Settings', '환경 설정 테마 단축키 preferences theme shortcuts'],
  ['wsSwitch', '테마와 작업 환경', 'Theme and workspace', '작업 공간 디자인 도구 모음 리본 도면 읽기 터치 유리 효과 글래스 studio office engineering focus touch tasks fluent glass material'],
];
const readActions = new Set(['btnOpen', 'btnPrint', 'btnSearch', 'btnThumbs', 'btnFitPage', 'btnFit',
  'btnZoomIn', 'btnZoomOut', 'btnSettings', 'wsSwitch', 'wsWorkspaceTools', 'wsInspector', 'wsInspectorFold', 'wsTopToolbar']);
const byId = id => document.getElementById(id);
const inputTarget = el => el?.isContentEditable || el?.closest?.('input, textarea, select, [role="textbox"]');
const english = () => ((window.anfyPDFI18n || window.DaydayPDFI18n)?.language || document.documentElement.lang || 'ko').startsWith('en');
const label = (ko, en) => english() ? en : ko;
const normalize = s => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const keyName = key => key ? [key.ctrl && 'Ctrl', key.alt && 'Alt', key.shift && 'Shift',
  key.key === ' ' ? 'Space' : key.key.length === 1 ? key.key.toUpperCase() : key.key].filter(Boolean).join('+') : '';
const blocked = () => document.body.classList.contains('tutorialActive') ||
  document.querySelector('.overlay.show:not(#wsCommandPalette), dialog[open]:not(#wsCommandPalette), #spinner.show');
const visible = el => el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
const icons = {
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  copy: 'M9 9h11v12H9zM5 15H3V3h11v2',
  cut: 'M10 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm0 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM9 9l11 11M9 15 20 4',
  right: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  crop: 'M6 3v15h15M3 6h15v15',
  bold: 'M7 4h6a4 4 0 0 1 0 8H7zm0 8h7a4 4 0 0 1 0 8H7z',
  more: 'M5 12h.5m6.25 0h.5m6.25 0h.5',
  close: 'M6 6l12 12M18 6 6 18',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', icons[name]);
  if (name === 'more') path.setAttribute('stroke-width', '3');
  svg.append(path);
  return svg;
}
function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

export function mountWorkspaceActions({
  pageFitRect,
  editorStore, canEdit = () => false, isViewer = () => false,
  keymap = () => ({}), selection = () => ({}),
  copyCurrentSelection, showObjMenu, openExportDialog, openPrintDialog, editTextOnly, allowPrint = () => true,
}) {
  const phone = matchMedia('(max-width: 768px)');
  const abort = new AbortController();
  const on = (target, type, handler, capture = false) =>
    target.addEventListener(type, handler, { capture, signal: abort.signal });
  const dialog = node('dialog', '', 'overlay');
  dialog.id = 'wsCommandPalette';
  dialog.dataset.i18nIgnore = '';
  const field = node('div', '', 'ws-command-field');
  const input = node('input');
  input.type = 'search';
  input.enterKeyHint = 'go';
  input.autocapitalize = 'off';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'wsCommandResults');
  const escape = node('button', 'Esc');
  escape.type = 'button';
  field.append(icon('search'), input, escape);
  const list = node('div');
  list.id = 'wsCommandResults';
  list.setAttribute('role', 'listbox');
  const footer = node('div', '', 'ws-command-info');
  const status = node('span');
  status.setAttribute('role', 'status');
  const help = node('span');
  footer.append(status, help);
  dialog.append(field, list, footer);
  const quick = node('div');
  quick.id = 'wsQuickActions';
  quick.hidden = true;
  quick.dataset.i18nIgnore = '';
  quick.setAttribute('role', 'toolbar');
  document.body.append(dialog, quick);

  let recent = [], results = [], index = -1, savedFocus = null;
  const pages = () => editorStore.selectedPages?.size || 0;
  function available() {
    const viewer = isViewer(), writable = !viewer && canEdit(), keys = keymap();
    const choices = [];
    for (const [id, ko, en, terms, shortcut] of commands) {
      const [target, variant] = id.split(':');
      if (target === 'btnPrint' && !allowPrint()) continue;
      const button = target === 'wsPageButton' ? document.querySelector('button.wsPageButton') : byId(target);
      if (!button || button.hidden || button.disabled || button.getAttribute('aria-disabled') === 'true') continue;
      if (target === 'wsInspectorFold' && !visible(button)) continue;
      if (!readActions.has(id) && (viewer || (!writable && !['btnPdfUnlock', 'btnSave', 'btnSaveAs'].includes(id)))) continue;
      let run = () => button.click();
      if (variant === 'selection') {
        if (!pages() || !openPrintDialog) continue;
        run = () => openPrintDialog(true);
      } else if (variant === 'extract') {
        if (!pages() || !openExportDialog) continue;
        run = openExportDialog;
      } else if (variant === 'text') {
        if (!editTextOnly) continue;
        run = editTextOnly;
      } else if (target === 'btnShape') {
        const item = byId('shapeMenu')?.querySelector('[data-shape="' + variant + '"]');
        if (!item || item.hidden || item.classList.contains('dim')) continue;
        run = () => item.click();
      } else if (variant && target === 'btnDocumentTools') {
        const output = byId('documentOutput');
        if (!output?.querySelector('option[value="' + variant + '"]')) continue;
        run = () => {
          button.click();
          if (!output.disabled && output.closest('.overlay.show')) {
            output.value = variant;
            output.dispatchEvent(new Event('change', { bubbles: true }));
            output.focus();
          }
        };
      }
      const key = variant ? keyName(keys[shortcut]) :
        (button.dataset.wsKey ?? keyName(keys[shortcut]));
      const names = [normalize(ko), normalize(en)];
      choices.push({ id, button, run, key, name: label(ko, en), names,
        match: [...names, normalize(terms), normalize(key)] });
    }
    return choices;
  }
  function select(next) {
    list.children[index]?.setAttribute('aria-selected', 'false');
    index = next;
    const row = list.children[index];
    if (!row) { input.removeAttribute('aria-activedescendant'); return; }
    row.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }
  function filter() {
    const text = input.value.trim(), query = normalize(text), words = text.split(/\s+/).map(normalize);
    const rank = item => {
      if (!query) return recent.includes(item.id) ? recent.indexOf(item.id) - recent.length : 0;
      if (item.names.includes(query)) return 0;
      if (item.names.some(n => n.startsWith(query))) return 1;
      if (item.names.some(n => n.includes(query))) return 2;
      return item.match.some(n => n.includes(query)) ? 3 : 4;
    };
    results = available().filter(item => words.every(w => item.match.some(n => n.includes(w))))
      .sort((a,b) => rank(a) - rank(b));
    const rows = results.map(({id, button, key, name}, i) => {
      const row = node('div', '', 'ws-command-option');
      row.id = 'wsCommand-' + i;
      row.setAttribute('role', 'option');
      row.dataset.id = id;
      const glyph = button.querySelector('i, svg')?.cloneNode(true) || icon('right');
      glyph.removeAttribute('id');
      glyph.setAttribute('aria-hidden', 'true');
      row.append(glyph, node('span', name));
      if (!query && recent.includes(id)) row.append(node('small', label('최근 사용', 'Recent')));
      if (key) row.append(node('kbd', key));
      return row;
    });
    list.replaceChildren(...rows);
    if (!rows.length) list.append(node('p', label('일치하는 명령이 없습니다. 다른 단어로 검색해 보세요.', 'No matching commands. Try another search.')));
    status.textContent = label('명령 ' + rows.length + '개', rows.length + ' commands');
    list.scrollTop = 0;
    index = -1;
    select(rows.length ? 0 : -1);
  }
  function sizePalette() {
    if (!dialog.open) return;
    // Soft keyboards can shrink the visual viewport without resizing the
    // layout viewport. Keep the query and the results in the visible area.
    const viewport = window.visualViewport;
    const height = viewport?.height || innerHeight;
    dialog.style.setProperty('--wa-height', Math.floor(height) + 'px');
    dialog.style.setProperty('--wa-top', Math.max(0, viewport?.offsetTop || 0) + 'px');
    dialog.toggleAttribute('data-short', height < 300);
    escape.textContent = phone.matches ? label('닫기', 'Close') : 'Esc';
  }
  function open() {
    if (dialog.open || abort.signal.aborted || blocked() || inputTarget(document.activeElement)) return false;
    savedFocus = document.activeElement;
    quick.hidden = true;
    const title = label('명령 검색', 'Search commands');
    dialog.setAttribute('aria-label', title);
    list.setAttribute('aria-label', label('사용 가능한 명령', 'Available commands'));
    input.setAttribute('aria-label', title);
    input.setAttribute('aria-expanded', 'true');
    input.placeholder = phone.matches ? title : label('명령 검색 또는 작업 입력', 'Search commands or type an action');
    escape.title = label('닫기', 'Close');
    help.textContent = label('↑ ↓ 이동　 Enter 실행　 Esc 닫기', '↑ ↓ Navigate　 Enter Run　 Esc Close');
    input.value = '';
    dialog.classList.add('show');
    dialog.showModal();
    sizePalette();
    filter();
    input.focus({ preventScroll: true });
    return true;
  }
  function resetPalette() {
    if (dialog.open || !dialog.classList.contains('show')) return;
    dialog.classList.remove('show');
    input.setAttribute('aria-expanded', 'false');
    if (savedFocus?.isConnected && savedFocus !== document.body) savedFocus.focus({ preventScroll: true });
    savedFocus = null;
    refresh();
  }
  function close() {
    if (!dialog.open) return;
    dialog.close();
    resetPalette();
  }
  function run(id) {
    if (!dialog.open || blocked()) return close();
    // A host policy or tab can change while the chooser has focus.
    const item = available().find(command => command.id === id);
    if (!item) return filter();
    recent = [id, ...recent.filter(previous => previous !== id)].slice(0, 3);
    close();
    item.run();
  }
  on(document, 'ws-open-command', open);
  on(document, 'click', event => {
    if (event.target.closest?.('[data-ws-command]')) open();
  });
  on(input, 'input', filter);
  // A tap should not dismiss the keyboard and shift the list before click.
  // Leave touch scrolling to the browser.
  on(list, 'mousedown', event => {
    if (event.target.closest('[role=option]')) event.preventDefault();
  });
  on(escape, 'click', close);
  on(dialog, 'close', resetPalette);
  on(dialog, 'cancel', event => { event.preventDefault(); close(); });
  on(dialog, 'click', event => {
    event.stopPropagation();
    if (event.target === dialog) close();
    const option = event.target.closest('[role=option]');
    if (option) run(option.dataset.id);
  });

  const viewer = byId('viewer');
  let frame = 0, dragging = false, active = null, dismissed = null;
  function current() {
    if (phone.matches || dialog.open || dragging || isViewer() || !editorStore.pages.length ||
        document.documentElement.hasAttribute('data-ws-pages') || inputTarget(document.activeElement) ||
        document.body.matches('.drawingMode, .spacePan, .regionMode, .shapeMode, .dragging, .readerMode')) return null;
    const { focusArea, objects = [], originals = [], busy } = selection();
    if (focusArea === 'sidebar') return null;
    const count = objects.length + originals.length;
    if (!count || busy || blocked() || !canEdit()) return null;
    if (['objMenu','ctxMenu','shapeMenu','palettePop','wsAppearance','wsFileMenu'].some(id => visible(byId(id)))) return null;
    const anchor = objects[0]?.mark || originals[0];
    if (!visible(anchor) || anchor.isContentEditable) return null;
    const kind = count > 1 ? 'group' : objects[0]?.obj?.type === 'img' ? 'image' :
      anchor.classList.contains('textMark') || (originals.length && byId('textBar')?.classList.contains('origText')) ? 'text' : 'object';
    const mixed = !!objects.length && !!originals.length;
    const group = count > 1 && !mixed && objects.length && anchor.parentElement.querySelector('.multiSelectionBounds');
    // Use the editor's group outline for large selections. Do not force separate
    // layout reads on hundreds of original PDF drawing primitives while scrolling.
    if (!group && count > 80) return null;
    const marks = group ? [group] : [...objects.map(item => item.mark), ...originals];
    return { anchor, marks, count, kind, mixed, original: !!originals.length, doc: editorStore.activeDocument };
  }
  const same = (a,b) => a && b && a.anchor === b.anchor && a.count === b.count && a.kind === b.kind &&
    a.mixed === b.mixed && a.doc === b.doc;
  function dismiss() {
    dismissed = active;
    quick.hidden = true;
    active = null;
  }
  function makeQuick(state) {
    quick.replaceChildren();
    const { count, kind, mixed } = state;
    quick.setAttribute('aria-label', label('선택 도구', 'Selection tools'));
    if (count > 1) quick.append(node('span', label(count + '개 선택', count + ' items'), 'ws-quick-count'));
    function add(action, ko, en, text = false) {
      const button = node('button'), name = label(ko, en);
      button.type = 'button';
      button.title = name;
      button.dataset.action = action;
      const shortcut={copy:'Control+C',cut:'Control+X',bold:'Control+B',close:'Escape'}[action];
      if(shortcut)button.setAttribute('aria-keyshortcuts',shortcut);
      button.setAttribute('aria-label', name);
      button.tabIndex = quick.querySelector('button') ? -1 : 0;
      button.append(icon(action));
      if (text) button.append(node('span', name));
      quick.append(button);
    }
    if (kind === 'text' && visible(byId('tbBold')) && !visible(byId('textBar'))) add('bold', '굵게', 'Bold');
    if (kind === 'image' && visible(byId('tbImgCrop'))) add('crop', '자르기', 'Crop', true);
    if (copyCurrentSelection) {
      add('copy', '복사', 'Copy', true);
      add('cut', '잘라내기', 'Cut');
    }
    if (showObjMenu && !mixed) add('more', '더보기', 'More');
    add('close', '선택 도구 닫기', 'Hide selection tools');
  }
  function position(state) {
    const corners = state.marks.map(mark => mark.getBoundingClientRect());
    const bounds = pageFitRect(viewer);
    const left = Math.max(bounds.left, Math.min(...corners.map(b => b.left)));
    const right = Math.min(bounds.right, Math.max(...corners.map(b => b.right)));
    const top = Math.max(bounds.top, Math.min(...corners.map(b => b.top)));
    const bottom = Math.min(bounds.bottom, Math.max(...corners.map(b => b.bottom)));
    if (left >= right || top >= bottom) return false;
    const w = quick.offsetWidth, h = quick.offsetHeight, gap = 12;
    const x = (left + right - w) / 2, y = (top + bottom - h) / 2;
    const spots = [
      [x, bottom + gap], [x, top - h - 56], [right + gap, y], [left - w - gap, y],
    ];
    const avoid = ['textBar', 'shapeTextBar', 'searchBar', 'regionBar', 'wsTools']
      .map(byId).filter(visible).map(el => el.getBoundingClientRect());
    for (let [cx,cy] of spots) {
      cx = Math.max(bounds.left + 6, Math.min(cx, bounds.right - w - 6));
      cy = Math.max(bounds.top + 6, Math.min(cy, bounds.bottom - h - 6));
      if (cx + w > bounds.right - 4 || cy + h > bounds.bottom ||
          (cx < right + 6 && cx + w > left - 6 && cy < bottom + 6 && cy + h > top - 6) ||
          avoid.some(b => cx < b.right + 4 && cx+w > b.left-4 && cy < b.bottom + 4 && cy+h > b.top-4)) continue;
      quick.style.left = Math.round(cx) + 'px';
      quick.style.top = Math.round(cy) + 'px';
      return true;
    }
    return false;
  }
  function renderQuick() {
    frame = 0;
    const state = current();
    if (!state || same(state, dismissed)) { quick.hidden = true; active = null; return; }
    if (!same(state, active)) makeQuick(state);
    active = state;
    quick.hidden = false;
    const bold = quick.querySelector('[data-action=bold]');
    if (bold) bold.setAttribute('aria-pressed', String(byId('tbBold').classList.contains('active')));
    if (!position(state)) quick.hidden = true;
  }
  function refresh() {
    if (!abort.signal.aborted && !frame) frame = requestAnimationFrame(renderQuick);
  }
  on(quick, 'click', event => {
    event.stopPropagation();
    const button = event.target.closest('button');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'close') return dismiss();
    const state = current();
    if (!same(active, state)) return refresh();
    if (action === 'copy' || action === 'cut') copyCurrentSelection(action === 'cut');
    else if (action === 'bold') byId('tbBold').click();
    else if (action === 'crop') byId('tbImgCrop').click();
    else if (action === 'more') {
      const r = button.getBoundingClientRect();
      showObjMenu(r.left, r.bottom + 5, state.original);
    }
    refresh();
  });

  function keydown(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const key = event.key;
    const paletteKey = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey &&
      (event.code === 'KeyK' || key.toLowerCase() === 'k');
    if (dialog.open) {
      event.stopPropagation();
      if (key === 'Escape' || paletteKey) {
        event.preventDefault();
        if (!event.repeat) close();
      } else if (key === 'Enter' && event.target === input) {
        event.preventDefault();
        if (!event.repeat && results[index]) run(results[index].id);
      } else if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault();
        input.focus();
        if (results.length) select((index + (key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
      }
      return;
    }
    if (inputTarget(event.target) || blocked()) return;
    if (paletteKey) {
      // A user-assigned shortcut takes priority over the built-in launcher.
      if (Object.values(keymap()).some(k => k?.ctrl && !k.shift && !k.alt && k.key.toLowerCase() === 'k')) return;
      if (event.repeat || open()) { event.preventDefault(); event.stopImmediatePropagation(); }
    } else if (!quick.hidden && key === 'Escape') {
      event.preventDefault(); event.stopImmediatePropagation(); dismiss();
    } else if (quick.contains(event.target)) {
      const buttons = [...quick.querySelectorAll('button')];
      const start = buttons.indexOf(event.target);
      const next = { ArrowLeft: start - 1, ArrowRight: start + 1, Home: 0, End: buttons.length - 1 }[key];
      if (next !== undefined) {
        event.preventDefault(); event.stopImmediatePropagation();
        buttons[start].tabIndex = -1;
        const target = buttons[(next + buttons.length) % buttons.length];
        target.tabIndex = 0;
        target.focus({preventScroll:true});
      } else if (key === ' ' || key === 'Enter') event.stopPropagation();
    }
  }
  on(window, 'keydown', keydown, true);
  on(window, 'pointerdown', event => {
    if (event.target.closest?.('#viewer, #sidebar')) {
      dismissed = null;
      dragging = true;
      quick.hidden = true;
    }
  }, true);
  for (const type of ['pointerup','pointercancel','dragend','blur']) {
    on(window, type, () => { dragging = false; refresh(); }, true);
  }
  for (const type of ['click','keyup','focusin','focusout']) on(document, type, refresh, true);
  on(window, 'resize', () => { sizePalette(); refresh(); });
  if (window.visualViewport) {
    on(window.visualViewport, 'resize', sizePalette);
    on(window.visualViewport, 'scroll', sizePalette);
  }
  on(viewer, 'scroll', refresh);
  const resize = new ResizeObserver(refresh);
  resize.observe(viewer);
  const observer = new MutationObserver(refresh);
  for (const el of [document.body, document.documentElement, ...document.querySelectorAll(
    '#textBar,#shapeTextBar,#tbBold,#ctxMenu,#objMenu,#palettePop,#sidebar,#spinner,.overlay:not(#wsCommandPalette)')]) {
    observer.observe(el, { attributes:true, attributeFilter:['style','class','hidden','data-ws-pages','data-workspace'] });
  }
  // Original selections can arrive asynchronously without a formatting bar.
  const boxes = new MutationObserver(changes => {
    if (changes.some(r => r.target.classList?.contains('pageWrap'))) refresh();
  });
  boxes.observe(viewer, { childList: true, subtree: true });
  refresh();
  function destroy() {
    abort.abort();
    observer.disconnect();
    boxes.disconnect();
    resize.disconnect();
    cancelAnimationFrame(frame);
    close();
    quick.remove();
    dialog.remove();
  }
  return { open, refresh, destroy };
}
