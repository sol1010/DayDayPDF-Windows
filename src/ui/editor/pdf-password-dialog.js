export function askPdfPassword({ name, owner = false, retry = false, translate }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog pdfPasswordDialog';
  dialog.innerHTML = `<form autocomplete="off">
    <h3></h3>
    <p data-filename data-i18n-ignore translate="no"></p>
    <div class="row"><input type="password" autocomplete="off" spellcheck="false" autofocus></div>
    <p role="alert"></p>
    <p data-recovery></p>
    <div class="btns"><button type="button" class="btn"></button><button type="submit" class="btn primary"></button></div>
  </form>`;
  const title = translate(owner ? '편집 제한 암호(소유자 암호)를 입력하세요' : '열람 암호를 입력하세요.');
  dialog.setAttribute('aria-label', title);
  dialog.querySelector('h3').textContent = title;
  dialog.querySelector('[data-filename]').textContent = name;
  dialog.querySelector('[data-recovery]').textContent = translate('암호로 연 문서는 자동 복구되지 않습니다. 편집 후 다른 이름으로 저장하세요.');
  const input = dialog.querySelector('input');
  input.setAttribute('aria-label', translate('암호'));
  const error = dialog.querySelector('[role=alert]');
  if (retry) error.textContent = translate('암호가 올바르지 않습니다');
  const cancel = dialog.querySelector('[type=button]');
  cancel.textContent = translate('취소');
  dialog.querySelector('[type=submit]').textContent = translate(owner ? '확인' : '열기');
  return new Promise(resolve => {
    function finish(value) {
      input.value = '';
      dialog.close();
      dialog.remove();
      resolve(value);
    }
    dialog.onkeydown = event => event.stopPropagation();
    dialog.oncancel = event => { event.preventDefault(); finish(null); };
    cancel.onclick = () => finish(null);
    input.oninput = () => { error.textContent = ''; };
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      if (input.value.length) finish(input.value);
      else {
        error.textContent = translate('암호를 입력하세요');
        input.focus();
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
  });
}
