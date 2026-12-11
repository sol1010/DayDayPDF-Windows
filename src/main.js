import { mountEditorApp } from './editor-app.js';

const bootSplash = document.getElementById('appBootSplash');
const bootStatus = document.getElementById('appBootStatus');
const editorMode = 'desktop-view';
const bootProgressTimer = setTimeout(() => bootSplash?.classList.add('showProgress'), 2000);

async function finishBootSplash() {
  clearTimeout(bootProgressTimer);
  document.documentElement.removeAttribute('data-booting');
  if (bootSplash && !document.hidden) {
    const duration = 100;
    const fade = bootSplash.animate([{ opacity: 1 }, { opacity: 0 }], { duration, fill: 'forwards' });
    window.chrome?.webview?.postMessage({ type: 'presentation-fading', apiVersion: 4, duration });
    const finishWhenHidden = () => { if (document.hidden) fade.finish(); };
    document.addEventListener('visibilitychange', finishWhenHidden);
    try { await fade.finished; }
    catch (error) { if (error.name !== 'AbortError') console.warn(error); }
    finally { document.removeEventListener('visibilitychange', finishWhenHidden); }
  }
  bootSplash?.remove();
  window.dispatchEvent(new Event('pdf-editor-ready'));
  window.chrome?.webview?.postMessage({ type: 'presentation-ready', apiVersion: 4 });
}
window.addEventListener('pdf-editor-dismiss-boot-splash', finishBootSplash, { once: true });

try {
  const editorApp = await mountEditorApp({
    mode: editorMode,
  });
  await Promise.resolve(window.pdfEditorStartupPromise).catch(() => {});
} catch (error) {
  clearTimeout(bootProgressTimer);
  bootSplash?.classList.add('showProgress', 'loadFailed');
  if (bootStatus) bootStatus.textContent = '편집기를 불러오지 못했습니다';
  if (editorMode === 'desktop-view' && window.chrome?.webview) {
    window.chrome.webview.postMessage({
      type: 'startup-error',
      apiVersion: 4,
      message: String(error?.message || error).slice(0, 240),
    });
  }
  console.error(error);
}
