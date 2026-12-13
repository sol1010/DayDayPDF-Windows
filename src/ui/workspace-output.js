// These views describe the controller's current output. They never open a PDF,
// paint a new page, or participate in the save / print commands.
const labels = {
  ko: ['인쇄 미리보기', '이미지 내보내기', '최대 300 DPI', '결과 PDF를 새 탭에서 엽니다.', (n, sheets) => n + '부 · 약 ' + sheets + '장'],
  en: ['Print preview', 'Export images', 'Up to 300 DPI', 'The PDF opens in a new tab.', (n, sheets) => '× ' + n + ' · ≈ ' + sheets + (sheets === 1 ? ' sheet' : ' sheets')],
  ja: ['印刷プレビュー', '画像の書き出し', '最大 300 DPI', 'PDF は新しいタブで開きます。', (n, sheets) => n + '部 · 約' + sheets + '枚'],
  vi: ['Xem trước bản in', 'Xuất ảnh', 'Tối đa 300 DPI', 'PDF sẽ mở trong thẻ mới.', (n, sheets) => n + ' bản · ≈ ' + sheets + ' tờ'],
  zh: ['打印预览', '导出图片', '最高 300 DPI', '将在新标签页中打开 PDF。', (n, sheets) => n + ' 份 · 约 ' + sheets + ' 张'],
};
const printLabels = {
  ko: { pdf:'선명 · 권장', image:'이미지', compat:'호환용', order:'인쇄 순서', fit:'맞춤', in:'미리보기 확대', out:'미리보기 축소', close:'닫기', fewer:'부수 줄이기', more:'부수 늘리기', copies:'인쇄 부수', method:'인쇄 방식', range:'페이지 범위', pages:n=>n+'쪽' },
  en: { pdf:'Recommended', image:'Image', compat:'Compatible', order:'Print order', fit:'Fit', in:'Zoom in', out:'Zoom out', close:'Close', fewer:'Fewer copies', more:'More copies', copies:'Copies', method:'Print as', range:'Page range', pages:n=>n+(n===1?' page':' pages') },
  ja: { pdf:'高精細・推奨', image:'画像', compat:'互換性優先', order:'印刷順序', fit:'全体', in:'拡大', out:'縮小', close:'閉じる', fewer:'部数を減らす', more:'部数を増やす', copies:'部数', method:'印刷方式', range:'印刷範囲', pages:n=>n+'ページ' },
  vi: { pdf:'Đề xuất', image:'Ảnh', compat:'Tương thích', order:'Thứ tự in', fit:'Vừa', in:'Phóng to', out:'Thu nhỏ', close:'Đóng', fewer:'Giảm số bản', more:'Tăng số bản', copies:'Số bản', method:'Cách in', range:'Phạm vi', pages:n=>n+' trang' },
  zh: { pdf:'清晰 · 推荐', image:'图像', compat:'兼容模式', order:'打印顺序', fit:'适合', in:'放大', out:'缩小', close:'关闭', fewer:'减少份数', more:'增加份数', copies:'份数', method:'打印方式', range:'页面范围', pages:n=>n+' 页' },
};
function language() {
  return (window.anfyPDFI18n || window.DaydayPDFI18n)?.language || document.documentElement.lang.split('-')[0] || 'ko';
}
function copy() {
  return labels[language()] || labels.en;
}

function node(tag, className, value) {
  const element = document.createElement(tag);
  element.className = className;
  if (value != null) element.textContent = value;
  return element;
}

function summary(tag, className) {
  const element = node(tag, className);
  // Keep filenames and formatted counts intact when the UI language changes.
  element.setAttribute('data-i18n-ignore', '');
  element.translate = false;
  return element;
}

function title(value) {
  const label = node('strong', 'ws-out-name', value);
  label.title = value;
  return label;
}

// Reuse up to three completed thumbnails. Offscreen and uncached pages get
// a numbered document glyph instead of triggering work in the PDF renderer.
function samplePages(indexes, total, extension) {
  const strip = node('div', 'ws-out-strip');
  for (const index of indexes) {
    const tile = node('figure', 'ws-out-tile');
    const preview = node('div', 'ws-out-page');
    const cached = document.querySelector('.thumb[data-k="' + index + '"][data-rendered] img[data-url]');
    if (cached?.complete && cached.naturalWidth > 1) {
      const image = node('img', 'ws-out-img');
      image.alt = '';
      image.src = cached.src;
      image.addEventListener('error', () => image.remove(), { once: true });
      preview.append(image);
    }
    const number = String(index + 1);
    const caption = extension && total > 1 ? 'page-' + number.padStart(4, '0') + '.' + extension : number;
    tile.append(preview, node('figcaption', 'ws-out-index', caption));
    strip.append(tile);
  }
  if (total > indexes.length) strip.append(node('span', 'ws-out-more', '+' + (total - indexes.length)));
  return strip;
}

export function mountWorkspaceOutput({ getSelectedPages, getDocumentName, getPageCount, adjustPrintZoom, text = value => value }) {
  const byId = id => document.getElementById(id);
  const filename = () => (getDocumentName() || 'document').replace(/\.pdf$/i, '') + '.pdf';
  const cleanup = [];
  const events = new AbortController();
  const watchOverlay = (overlay, refresh) => {
    const observer = new MutationObserver(refresh);
    observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    cleanup.push(() => observer.disconnect());
    refresh();
  };
  const print = byId('prOverlay');
  if (print) {
    const field = s => print.querySelector(s);
    const surface = byId('prPreview'), total = byId('prPreviewTotal'), zoom = byId('prPreviewZoom');
    const mode = byId('prMode'), copies = byId('prCopies'), printer = byId('prPrinter');
    const cards = print.querySelectorAll('[name=prMethod]');
    const estimate = field('.ws-out-estimate'), name = field('.prDocument');
    const dimensions = field('.prDimensions'), sequence = field('.prSequence');
    const action = key => field('[data-pr-action="'+key+'"]');
    const listen = (el, type, fn) => el.addEventListener(type, fn, { signal:events.signal });
    const change = el => el.dispatchEvent(new Event('change', { bubbles:true }));
    listen(action('close'), 'click', () => byId('prCancel').click());
    for (const key of ['in','out','fit']) listen(action(key), 'click', () => adjustPrintZoom(key));
    if (copies) for (const key of ['fewer','more']) listen(action(key), 'click', () => {
      if (key === 'more') copies.stepUp(); else copies.stepDown();
      change(copies);
    });
    // Keep the controller's saved mode and restricted-document rules authoritative.
    for (const card of cards) listen(card, 'change', () => {
      if (card.checked && !card.disabled) { mode.value = card.value; change(mode); }
    });
    const refresh = () => {
      if (!print.classList.contains('show')) return;
      const pages = Number(total.textContent);
      const active = printer?.selectedOptions[0];
      const desktop = copies && !byId('prDesktopOptions').hidden;
      for (const card of cards) {
        card.checked = mode.value === card.value;
        card.disabled = mode.disabled || mode.querySelector('[value="'+card.value+'"]').disabled;
      }
      if (copies) {
        action('fewer').disabled = copies.valueAsNumber <= 1;
        action('more').disabled = copies.valueAsNumber >= 999;
      }
      action('fit').toggleAttribute('data-fitted', zoom.textContent === '100%');
      action('fit').disabled = !pages;
      action('in').disabled = !pages || parseInt(zoom.textContent,10) >= 400;
      action('out').disabled = !pages || parseInt(zoom.textContent,10) <= 40;
      const sheet = surface.dataset.sheet || '';
      const paper = desktop && byId('prPaper').value !== 'auto' && byId('prPaper').querySelector('[value=auto]');
      const orientation = surface.width > surface.height ? text('가로') : text('세로');
      dimensions.textContent = sheet && paper ? byId('prPaper').selectedOptions[0].textContent + ' ' + orientation + ' · ' + sheet : sheet;
      sequence.textContent = total.dataset.order || '';
      field('.prOrder').hidden = !pages;
      let value = '';
      if (desktop && active?.value && pages && copies.validity.valid && copies.valueAsNumber > 0) {
        const n = copies.valueAsNumber;
        const perSheet = byId('prDuplex').value === 'single' ? 1 : 2;
        value = active.dataset.pdf === 'true' ? 'PDF · × ' + n : copy()[4](n, Math.ceil(pages / perSheet) * n);
      }
      estimate.textContent = value;
      estimate.hidden = !value;
    };
    const describe = () => {
      const l = printLabels[language()] || printLabels.en;
      for (const el of print.querySelectorAll('[data-pr-label]'))
        el.textContent = el.dataset.prLabel === 'preview' ? copy()[0] : l[el.dataset.prLabel];
      for (const btn of print.querySelectorAll('[data-pr-action]')) {
        btn.title = l[btn.dataset.prAction];
        btn.setAttribute('aria-label', btn.title);
      }
      const panHelp = {ko:'Ctrl+휠로 확대/축소 · 스페이스바+드래그로 이동',en:'Ctrl+wheel to zoom · Space+drag to pan',ja:'Ctrl+ホイールで拡大縮小 · スペース+ドラッグで移動',vi:'Ctrl+cuộn để thu phóng · Space+kéo để di chuyển',zh:'Ctrl+滚轮缩放 · 空格+拖动平移'};
      byId('prPrevBox').title = panHelp[language()] || panHelp.en;
      field('[for=prRange]').textContent = l.range;
      byId('prMethodLabel').textContent = l.method;
      if (copies) field('[for=prCopies]').textContent = l.copies;
      name.textContent = name.title = print.classList.contains('show') ? filename() + ' · ' + l.pages(getPageCount()) : '';
      refresh();
    };
    watchOverlay(print, describe);
    const observer = new MutationObserver(refresh);
    observer.observe(total, { childList:true });
    observer.observe(zoom, { childList:true });
    observer.observe(surface, { attributes:true, attributeFilter:['data-sheet'] });
    if (printer) observer.observe(printer, { childList:true, attributes:true, attributeFilter:['disabled'] });
    if (copies) listen(copies, 'input', refresh);
    listen(print, 'change', refresh);
    cleanup.push(() => observer.disconnect());
  }

  // Conversion exports the entire document, even if thumbnails are selected.
  // When the user picks an external PDF, its page count is only known at run time.
  const tools = byId('documentToolsOverlay');
  if (tools && !tools.querySelector('.ws-out-files')) {
    const files = summary('aside', 'ws-out-files');
    files.hidden = true;
    tools.querySelector('.documentToolsDialog').append(files);
    const refresh = () => {
      const format = byId('documentOutput').value;
      const visible = tools.classList.contains('show') && ['png', 'jpg'].includes(format);
      tools.toggleAttribute('data-ws-images', visible);
      files.hidden = !visible;
      files.replaceChildren();
      if (!visible) return;
      const current = tools.querySelector('[data-pdf-source]').hidden;
      const count = current ? getPageCount() : 0;
      const file = current ? filename() : byId('documentPdfInput').files[0]?.name;
      const formatName = format.toUpperCase();
      const badge = node('span', 'ws-out-badge', formatName + ' · ' + copy()[2]);
      files.append(node('span', 'ws-out-title', copy()[1]), badge);
      if (file) files.append(title(file));
      if (count > 0) {
        const indexes = Array.from({ length: Math.min(count, 3) }, (_, i) => i);
        files.append(samplePages(indexes, count, format));
        const result = file.replace(/\.pdf$/i, '') + '.' + (count > 1 ? 'zip' : format);
        const detail = node('div', 'ws-out-result');
        detail.append(node('span', 'ws-out-meta', text('전체 페이지') + ' · ' + formatName + ' × ' + count), title(result));
        files.append(detail);
      } else {
        files.append(node('span', 'ws-out-meta', text('전체 페이지') + ' · ' + formatName + ' / ZIP'));
      }
    };
    // The workspace shortcut dispatches a non-bubbling change event.
    byId('documentOutput').addEventListener('change', refresh, { signal: events.signal });
    byId('documentPdfInput').addEventListener('change', refresh, { signal: events.signal });
    watchOverlay(tools, refresh);
    cleanup.push(() => { tools.removeAttribute('data-ws-images'); files.remove(); });
  }

  // The thumbnail menu creates a separate PDF tab. It is not the ZIP command.
  const extract = byId('exOverlay');
  if (extract && !extract.querySelector('.ws-out-selection')) {
    const card = summary('div', 'ws-out-selection');
    const dialog = extract.querySelector('.dialog');
    const heading = dialog.querySelector('h3');
    const enhance = (el, attr, value) => {
      if (el.hasAttribute(attr)) return;
      el.setAttribute(attr, value);
      cleanup.push(() => el.removeAttribute(attr));
    };
    enhance(heading, 'id', 'wsExportTitle');
    enhance(dialog, 'role', 'dialog');
    enhance(dialog, 'aria-modal', 'true');
    enhance(dialog, 'aria-labelledby', heading.id);
    heading.after(card);
    watchOverlay(extract, () => {
      card.replaceChildren();
      if (!extract.classList.contains('show')) return;
      const pages = [...getSelectedPages()].sort((a, b) => a - b);
      card.append(title(filename()), samplePages(pages.slice(0, 3), pages.length),
        node('span', 'ws-out-meta', copy()[3]));
    });
    cleanup.push(() => card.remove());
  }
  return () => {
    events.abort();
    cleanup.splice(0).forEach(dispose => dispose());
  };
}
