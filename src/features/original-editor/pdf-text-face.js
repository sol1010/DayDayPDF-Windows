function embeddedFontData(F, M, font) {
  if (F.FPDFFont_GetIsEmbedded?.(font) !== 1 || !F.FPDFFont_GetFontData) return null;
  const out = M.wasmExports.malloc(4);
  let ptr = 0;
  try {
    if (!F.FPDFFont_GetFontData(font, 0, 0, out)) return null;
    const length = new DataView(M.HEAPU8.buffer).getUint32(out, true);
    if (!length || length > 64 * 1024 * 1024) return null;
    ptr = M.wasmExports.malloc(length);
    if (!ptr || !F.FPDFFont_GetFontData(font, ptr, length, out)) return null;
    return M.HEAPU8.slice(ptr, ptr + length);
  } finally { if (ptr) M.wasmExports.free(ptr); M.wasmExports.free(out); }
}

export function readOriginalTextFace(F, M, font, fontkit, readName) {
  const family = readName(F, M, font, ['FPDFFont_GetFamilyName']);
  const base = readName(F, M, font, ['FPDFFont_GetBaseFontName']).replace(/^[A-Z]{6}\+/, '');
  const bytes = embeddedFontData(F, M, font);
  let sfnt = null, rights = null, weight = 0, italic = false;
  if (bytes?.length >= 12) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint16(4);
    for (let i = 0; i < count && 28 + 16*i <= bytes.length; i++) {
      const pos = 12 + 16*i;
      if (view.getUint32(pos) !== 0x4f532f32) continue;
      const start = view.getUint32(pos+8), size = view.getUint32(pos+12);
      if (size >= 10 && start <= bytes.length-size) {
        weight = view.getUint16(start+4);
        rights = view.getUint16(start+8);
        if (size >= 64) italic = !!(view.getUint16(start+62) & 1);
      }
      break;
    }
    if (rights !== null && [0,8].includes(rights & 15) && !(rights & 512)) {
      try { sfnt = fontkit.create(bytes); } catch {}
    }
  }
  if (!(weight >= 1 && weight <= 1000)) {
    const reported = F.FPDFFont_GetWeight?.(font);
    weight = /bold|heavy|black/i.test(base) ? 700 : reported >= 1 && reported <= 1000 ? reported : 400;
  }
  return { family: family || base, base, weight, italic: italic || /italic|oblique/i.test(base),
    bytes: sfnt ? bytes : null, sfnt, rights };
}

export function sourceCovers(face, text) {
  if (!face.sfnt) return false;
  try {
    for (const ch of new Set(text)) {
      const glyph = face.sfnt.glyphForCodePoint(ch.codePointAt(0));
      if (!glyph.id || (!/\s/u.test(ch) && !glyph.path.commands.length)) return false;
    }
    return true;
  } catch { return false; }
}

export function installedTextFace(faces, face) {
  const norm = value => String(value || '').normalize('NFKC').replace(/^[A-Z]{6}\+/, '').replace(/[\s,_-]/g, '').toLowerCase();
  const names = [face.family, face.base].map(norm);
  const suffix = /^(?:(?:extra|ultra|semi|demi)?(?:bold|light)|regular|medium|thin|black|heavy|italic|oblique|roman|psmt|mt)*$/;
  return faces.filter(f => f.weight === face.weight && !!f.italic === face.italic &&
    /^(Editable|Installable)(ButNoSubsetting)?$/.test(f.rights) &&
    [f.name, f.label, ...(f.aliases || [])].some(alias => {
      const a = norm(alias);
      return a && names.some(n => n.startsWith(a) && suffix.test(n.slice(a.length)));
    })).sort((a,b) => Math.abs(a.stretch-5) - Math.abs(b.stretch-5))[0];
}
