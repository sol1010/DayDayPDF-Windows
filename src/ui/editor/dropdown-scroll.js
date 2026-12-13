// Only step a closed single-value picker. Native open lists handle scrolling.
function stepSelect(select, direction) {
  const options = select.options;
  const start = select.selectedIndex < 0 && direction < 0 ? options.length : select.selectedIndex;
  for (let i = start + direction; i >= 0 && i < options.length; i += direction) {
    const option = options[i];
    if (option.matches(':disabled') || option.closest('[hidden]') || option.style.display === 'none') continue;
    select.selectedIndex = i;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    break;
  }
}

export function createDropdownWheel({ canEdit, stepColor }) {
  const supportsOpen = CSS.supports('selector(select:open)');
  let previous = null, lastTime = 0, distance = 0;
  return function dropdownWheel(event) {
    if (event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey ||
        event.altKey || event.shiftKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const target = event.target;
    const menu = target.closest?.('#shapeMenu');
    // In a narrow window the shape list is a single horizontal strip.
    if (menu && menu.scrollWidth > menu.clientWidth + 1 && menu.scrollHeight <= menu.clientHeight + 1) {
      event.preventDefault();
      menu.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? menu.clientWidth : 1);
      return;
    }
    const control = target.closest?.('select,.swBtn,.fontPickerButton,.wi-font,.wi-color');
    if (!control || control.matches(':disabled,[aria-disabled=true],[aria-hidden=true]') ||
        control.closest('[inert],[hidden]')) return;
    const native = control.tagName === 'SELECT';
    if (native && (control.multiple || control.size > 1 || (supportsOpen && control.matches(':open')))) return;
    if ((!native || control.closest('#drawingBar,#textBar,#shapeTextBar,[data-editor-only],#fontPicker')) && !canEdit()) return;

    // Inspector selects relay change themselves. Its custom buttons point to the
    // toolbar control that owns the value, even when that bar is hidden.
    const doc = control.ownerDocument;
    const source = !native && control.dataset.wiSource ? doc.getElementById(control.dataset.wiSource) : control;
    if (!source || source.disabled) return;
    const color = source.classList.contains('swBtn');
    const select = native ? control : color ? null : doc.getElementById(source.id.replace(/Button$/, ''));
    if (!color && (select?.tagName !== 'SELECT' || select.disabled)) return;

    event.preventDefault();
    event.stopPropagation();
    // Accumulate small trackpad deltas. At either end stay on the same value
    // and keep the surrounding panel or document still.
    if (control !== previous || event.timeStamp - lastTime > 180 || distance * event.deltaY < 0) distance = 0;
    previous = control;
    lastTime = event.timeStamp;
    distance += event.deltaY;
    if (!event.deltaMode && Math.abs(distance) < 36) return;
    const direction = Math.sign(distance);
    distance = 0;
    if (color) stepColor(source, direction);
    else stepSelect(select, direction);
  };
}
