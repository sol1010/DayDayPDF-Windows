export const EDITOR_SETTING_KEYS = Object.freeze({
  printOptions: 'pdfEditor.printOptions',
  startupMode: 'pdfEditor.startupMode',
  tutorialSeen: 'pdfEditor.tutorialSeen',
  toolbarDisplay: 'pdfEditor.toolbarDisplay',
  toolbarSize: 'pdfEditor.toolbarSize',
  workspace: 'pdfEditor.workspace',
  workspaceTheme: 'pdfEditor.workspaceTheme',
  autosave: 'pdfEditor.autosave',
  thumbW: 'pdfEditor.thumbW',
  theme: 'pdfEditor.theme',
  glassEffect: 'pdfEditor.glassEffect',
  keymap: 'pdfEditor.keymap',
  thumbsKey: 'pdfEditor.thumbsKey',
  drawing: 'pdfEditor.drawing',
  lastText: 'pdfEditor.lastText',
  lastShape: 'pdfEditor.lastShape',
  lastShapeText: 'pdfEditor.lastShapeText',
  barPin: 'pdfEditor.barPin',
  barPos: 'pdfEditor.barPos',
  shapeTextBarPin: 'pdfEditor.shapeTextBarPin',
  shapeTextBarPos: 'pdfEditor.shapeTextBarPos',
  palRecent: 'pdfEditor.palRecent',
  panelW: 'pdfEditor.panelW',
  dupQ: 'pdfEditor.dupQ',
  viewMode: 'pdfEditor.viewMode',
});

function createPanelSettings(storage) {
  const prefix = 'pdfEditor.workspace.panel.';
  const keyOf = (panel, layout) => prefix + panel + (panel === 'workspaceTools' ? '.' + layout : '');
  const unsaved = new Map();
  return Object.freeze({
    matches(key) { return key === null || key.startsWith(prefix); },
    isHidden(panel, layout) {
      const key = keyOf(panel, layout);
      if (unsaved.has(key)) return unsaved.get(key);
      try {
        const value = storage.getItem(key);
        if (value === '0' || value === '1') return value === '0';
      } catch {}
      return panel === 'workspaceTools' && layout === 'focus';
    },
    setHidden(panel, layout, hidden) {
      const key = keyOf(panel, layout);
      try {
        storage.setItem(key, hidden ? '0' : '1');
        unsaved.delete(key);
      } catch { unsaved.set(key, hidden); }
    },
  });
}

export function createSettingsAdapter(storage) {
  const keyOf = name => {
    const key = EDITOR_SETTING_KEYS[name];
    if (!key) throw new Error(`알 수 없는 편집기 설정입니다: ${name}`);
    return key;
  };
  return Object.freeze({
    panels: createPanelSettings(storage),
    get(name) { return storage.getItem(keyOf(name)); },
    set(name, value) { storage.setItem(keyOf(name), value); },
    remove(name) { storage.removeItem(keyOf(name)); },
  });
}
