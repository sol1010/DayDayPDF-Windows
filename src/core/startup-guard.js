export function createStartupReveal({ requestFrame, cancelFrame, reveal }) {
  let frame = null, finished = false;
  return function requestReveal(getPresentation) {
    if (finished) return;
    if (frame !== null) cancelFrame(frame);
    let previous = null;
    function check() {
      if (getPresentation) {
        const current = getPresentation();
        if (!current || current !== previous) {
          previous = current;
          frame = requestFrame(check);
          return;
        }
      }
      finished = true;
      reveal();
    }
    if (getPresentation) frame = requestFrame(check);
    else check();
  };
}

export function waitForStartupContentReady({
  hasActiveContent,
  hasPaintedContent,
  isRenderSettled,
  requestFrame,
  setTimer,
  clearTimer,
  now,
  timeoutMs = 12000,
  settleDelayMs = 250,
}) {
  const started = now();
  return new Promise(resolve => {
    let resolved = false;
    let paintFramesQueued = false;
    let deadline = null;

    const resolveOnce = () => {
      if (resolved) return;
      resolved = true;
      if (deadline !== null) clearTimer(deadline);
      resolve();
    };
    const resolveAfterPaintFrames = () => {
      if (paintFramesQueued || resolved) return;
      paintFramesQueued = true;
      requestFrame(() => requestFrame(resolveOnce));
    };

    deadline = setTimer(resolveOnce, Math.max(1, Number(timeoutMs) || 12000));

    const check = () => {
      if (resolved) return;
      const noContent = !hasActiveContent();
      const painted = !noContent && hasPaintedContent();
      const settled = !noContent && now() - started >= settleDelayMs && isRenderSettled();
      if (noContent || painted || settled) resolveAfterPaintFrames();
      else requestFrame(check);
    };
    requestFrame(check);
  });
}
