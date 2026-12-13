// This factory is also serialized into the isolated page clipboard worker.
// Keep it self-contained and use the PDF library of the destination context.
export function createPageTransfer(lib) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFPageLeaf, PDFPage, PDFNull } = lib;
  const N = name => PDFName.of(name);
  const get = (dict, key) => dict instanceof PDFDict ? dict.get(N(key)) : undefined;
  const lookup = (dict, key) => dict instanceof PDFDict ? dict.lookup(N(key)) : undefined;
  const items = array => array instanceof PDFArray ? array.asArray() : [];
  const text = value => value?.decodeText?.();
  const kind = dict => get(dict, 'Type');
  const nameTree = (catalog, src) => {
    const names = new Map(), seen = new Set();
    const stack = [lookup(lookup(catalog, 'Names'), 'Dests')];
    while (stack.length) {
      const node = stack.pop();
      if (!(node instanceof PDFDict) || seen.has(node)) continue;
      seen.add(node);
      const pairs = items(lookup(node, 'Names'));
      for (let i = 0; i + 1 < pairs.length; i += 2)
        names.set(text(src.lookup(pairs[i])), src.lookup(pairs[i + 1]));
      for (const kid of items(lookup(node, 'Kids'))) stack.push(src.lookup(kid));
    }
    return names;
  };

  // Assign every output leaf before traversing any page dictionaries. A reference
  // to a page may only resolve to one of these leaves, never a detached copy.
  async function copyPages(output, source, indices, { whole = false, title = false,
    images = new Map(), single = false } = {}) {
    if (!indices.length) return [];
    await source.flush();
    const src = source.context, dst = output.context, root = source.catalog;
    const originals = source.getPages();
    const chosen = indices.map(i => originals[i]);
    if (chosen.some(p => !p)) throw new Error('PDF 페이지를 찾을 수 없습니다.');
    const complete = whole && indices.length === originals.length && new Set(indices).size === originals.length;
    const remap = new Map(), pending = [], fields = new Set(), pages = [];
    for (const p of chosen) {
      const node = PDFPageLeaf.fromMapWithContext(new Map(), dst);
      const page = PDFPage.of(node, dst.register(node), output);
      if (!remap.has(p.ref)) remap.set(p.ref, page.ref);
      pages.push(page);
      for (const ref of items(lookup(p.node, 'Annots'))) {
        let field = src.lookup(ref);
        if (get(field, 'Subtype') !== N('Widget')) continue;
        while (field instanceof PDFDict && !fields.has(field)) {
          fields.add(field);
          field = lookup(field, 'Parent');
        }
      }
    }
    // A single-source subset can keep the structure tree when every tagged
    // element belongs to the retained pages (e.g. removing a blank appendix).
    // Never import a partial tree containing other pages' alternate text.
    function retainsStructure() {
      const tree = lookup(root, 'StructTreeRoot');
      if (!single || !tree || lookup(output.catalog, 'StructTreeRoot')) return false;
      const queue = [get(tree, 'K')], seen = new Set();
      let attached = false;
      while (queue.length) {
        const node = src.lookup(queue.pop());
        if (!node || seen.has(node)) continue;
        seen.add(node);
        if (node instanceof PDFArray) {
          for (const v of items(node)) queue.push(v);
        } else if (node instanceof PDFDict) {
          const parent = get(node, 'Pg');
          if (parent && !remap.has(parent)) return false;
          if (parent) attached = true;
          if (get(node, 'K')) queue.push(get(node, 'K'));
        }
      }
      return attached && originals.every(p => remap.has(p.ref) ||
        (!get(p.node, 'StructParents') && !get(p.node, 'Annots')));
    }
    const tagged = complete || retainsStructure();
    let names;
    function resolveDest(value) {
      let dest = src.lookup(value);
      if (dest instanceof PDFName) dest = lookup(lookup(root, 'Dests'), text(dest));
      else if (typeof dest?.decodeText === 'function') {
        names ??= nameTree(root, src);
        dest = names.get(text(dest));
      }
      if (dest instanceof PDFDict) dest = lookup(dest, 'D');
      return dest instanceof PDFArray && remap.has(dest.get(0)) ? dest : null;
    }
    function copy(value) {
      if (value instanceof PDFRef) {
        if (remap.has(value)) return remap.get(value);
        if (images.has(value)) return images.get(value);
        const object = src.lookup(value);
        if (!object || [N('Page'), N('Pages'), N('Catalog')].includes(kind(object))) return PDFNull;
        const ref = dst.nextRef();
        remap.set(value, ref);
        if (object instanceof PDFStream && get(object.dict, 'Subtype') === N('Image')) images.set(value, ref);
        pending.push([ref, object]);
        return ref;
      }
      if (value instanceof PDFArray) return dst.obj(items(value).map(copy));
      if (value instanceof PDFStream) {
        const stream = value.clone(dst);
        for (const [key, entry] of value.dict.entries()) stream.dict.set(key, copy(entry));
        return stream;
      }
      if (!(value instanceof PDFDict)) return value?.clone() ?? PDFNull;
      const result = dst.obj({});
      for (const [key, entry] of value.entries()) {
        if (!complete && key === N('Kids') && fields.has(value)) {
          result.set(key, dst.obj(items(src.lookup(entry)).filter(v => fields.has(src.lookup(v))).map(copy)));
        } else result.set(key, copy(entry));
      }
      return result;
    }
    function transfer(dict, dest, keys) {
      for (const key of keys) {
        const value = get(dict, key);
        if (value) dest.set(N(key), copy(value));
      }
    }

    // Only copy an internal link if the target is part of this output. Resolve
    // named destinations on subsets, whose original name trees are not imported.
    function annotationRefs(page) {
      const kept = [];
      for (const ref of items(lookup(page, 'Annots'))) {
        const annot = src.lookup(ref);
        if (!(annot instanceof PDFDict)) continue;
        const action = lookup(annot, 'A');
        const goTo = get(action, 'S') === N('GoTo');
        const dest = goTo ? get(action, 'D') : get(annot, 'Dest');
        if (dest && get(annot, 'Subtype') === N('Link')) {
          const resolved = resolveDest(dest);
          if (!resolved) continue;
          if (!complete && !(src.lookup(dest) instanceof PDFArray)) {
            const local = annot.clone(src);
            local.delete(N('A'));
            local.set(N('Dest'), resolved);
            const outRef = dst.register(copy(local));
            if (ref instanceof PDFRef) remap.set(ref, outRef);
            kept.push(outRef);
            continue;
          }
        }
        kept.push(ref instanceof PDFRef ? copy(ref) : dst.register(copy(annot)));
      }
      return dst.obj(kept);
    }
    for (let i = 0; i < chosen.length; i++) {
      const sourcePage = chosen[i].node, target = pages[i].node;
      for (const [key, value] of sourcePage.entries()) {
        if (key === N('Parent') || key === N('Annots') || key === N('B')) continue;
        if (!tagged && key === N('StructParents')) continue;
        target.set(key, copy(value));
      }
      for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
        if (get(target, key)) continue;
        const inherited = sourcePage.getInheritableAttribute(N(key));
        if (inherited) target.set(N(key), copy(inherited));
      }
      if (get(sourcePage, 'Annots')) target.set(N('Annots'), annotationRefs(sourcePage));
      if (i && i % 100 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }

    if (tagged && !complete) transfer(root, output.catalog, ['StructTreeRoot', 'MarkInfo', 'Lang']);
    if (complete) {
      transfer(root, output.catalog, ['Outlines', 'Dests', 'PageLabels', 'Lang', 'Metadata',
        'ViewerPreferences', 'PageLayout', 'PageMode', 'OutputIntents', 'StructTreeRoot',
        'MarkInfo', 'AcroForm', 'Version', 'Extensions']);
      const namesDict = lookup(root, 'Names');
      if (namesDict) {
        const destNames = dst.obj({});
        transfer(namesDict, destNames, ['Dests', 'EmbeddedFiles']);
        output.catalog.set(N('Names'), destNames);
      }
      if (!title && src.trailerInfo.Info) dst.trailerInfo.Info = copy(src.trailerInfo.Info);
    }
    const oc = lookup(root, 'OCProperties');
    const form = lookup(root, 'AcroForm');
    const layers = oc && copy(oc);
    let partial;
    if (!complete && fields.size && form) {
      partial = dst.obj({});
      transfer(form, partial, ['DA', 'DR', 'Q', 'NeedAppearances']);
      const roots = items(lookup(form, 'Fields')).filter(v => fields.has(src.lookup(v)));
      partial.set(N('Fields'), dst.obj(roots.map(copy)));
    }
    // Do not recurse through long linked lists of outlines or annotations.
    for (let i = 0; i < pending.length; i++) {
      const [ref, value] = pending[i];
      dst.assign(ref, copy(value));
      if (i && i % 2000 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (layers) {
      const existing = lookup(output.catalog, 'OCProperties');
      if (!existing) output.catalog.set(N('OCProperties'), layers);
      else {
        const combined = lookup(existing, 'OCGs');
        const defaults = lookup(existing, 'D'), imported = lookup(layers, 'D');
        if (!combined || !defaults || !imported) throw new Error('PDF 레이어 설정이 올바르지 않습니다.');
        const isOff = get(defaults, 'BaseState') === N('OFF');
        const importOff = get(imported, 'BaseState') === N('OFF');
        for (const group of items(lookup(layers, 'OCGs'))) {
          combined.push(group);
          const off = importOff ? !items(lookup(imported, 'ON')).includes(group)
            : items(lookup(imported, 'OFF')).includes(group);
          if (isOff !== off) {
            const key = off ? 'OFF' : 'ON';
            if (!lookup(defaults, key)) defaults.set(N(key), dst.obj([]));
            lookup(defaults, key).push(group);
          }
          lookup(defaults, 'Order')?.push(group);
        }
      }
    }
    if (partial) {
      const existing = lookup(output.catalog, 'AcroForm');
      if (!existing) output.catalog.set(N('AcroForm'), dst.register(partial));
      else for (const field of items(lookup(partial, 'Fields'))) lookup(existing, 'Fields').push(field);
    }
    for (const page of pages) {
      for (const ref of items(lookup(page.node, 'Annots'))) {
        const annot = dst.lookup(ref);
        if (annot instanceof PDFDict) {
          if (annot.has(N('P'))) annot.set(N('P'), page.ref);
          if (!tagged) annot.delete(N('StructParent'));
        }
      }
    }
    return pages;
  }

  async function prepare(output, list, getSource, title = false) {
    const groups = new Map(), result = new Map();
    list.forEach((p, pos) => {
      if (p.blank) return;
      if (!groups.has(p.src)) groups.set(p.src, []);
      groups.get(p.src).push({ idx: p.idx, pos });
    });
    for (const [id, entries] of groups) {
      const source = await getSource(id);
      const batches = [], counts = new Map(), images = new Map();
      for (const entry of entries) {
        const occurrence = counts.get(entry.idx) || 0;
        counts.set(entry.idx, occurrence + 1);
        (batches[occurrence] ??= []).push(entry);
      }
      for (const batch of batches) {
        const pages = await copyPages(output, source, batch.map(x => x.idx),
          { whole: batch.length === list.length, single: groups.size === 1 && batches.length === 1,
            images, title });
        batch.forEach((x, i) => result.set(x.pos, pages[i]));
      }
    }
    return result;
  }

  function visibleBox(page) {
    const m = page.getMediaBox(), c = page.getCropBox();
    const x = Math.max(m.x, c.x), y = Math.max(m.y, c.y);
    const width = Math.min(m.x + m.width, c.x + c.width) - x;
    const height = Math.min(m.y + m.height, c.y + c.height) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : m;
  }

  // Wrap the original streams in place. This keeps marked content, annotation
  // references and the page's structure parent intact, including on empty pages.
  function resize(page, geometry, rotation = 0) {
    const { fullWidth, fullHeight, width, height, left = 0, bottom = 0 } = geometry;
    const box = visibleBox(page);
    const angle = ((page.getRotation().angle + rotation) % 360 + 360) % 360;
    const w = angle % 180 ? box.height : box.width;
    const h = angle % 180 ? box.width : box.height;
    const scale = Math.min(fullWidth / w, fullHeight / h);
    const tx = (fullWidth - w * scale) / 2 - left;
    const ty = (fullHeight - h * scale) / 2 - bottom;
    const [a,b,c,d] = ({0:[1,0,0,1],90:[0,-1,1,0],180:[-1,0,0,-1],270:[0,1,-1,0]})[angle];
    const e = tx + scale * ((a < 0 || c < 0 ? w : 0) - a * box.x - c * box.y);
    const f = ty + scale * ((b < 0 || d < 0 ? h : 0) - b * box.x - d * box.y);
    const point = (x, y) => [scale * (a*x + c*y) + e, scale * (b*x + d*y) + f];
    const node = page.node, ctx = page.doc.context;
    const streams = lookup(node, 'Contents');
    if (streams) {
      const nums = array => array.map(v => lib.PDFNumber.of(v).toString()).join(' ');
      const cm = nums([a*scale, b*scale, c*scale, d*scale, e, f]);
      const clip = nums([box.x, box.y, box.width, box.height]);
      const before = ctx.register(ctx.stream('q\n' + cm + ' cm\n' + clip + ' re W n\n'));
      const after = ctx.register(ctx.stream('\nQ\n'));
      const body = streams instanceof PDFArray ? items(streams) : [get(node, 'Contents')];
      node.set(N('Contents'), ctx.obj([before, ...body, after]));
    }
    node.set(N('MediaBox'), ctx.obj([0, 0, width, height]));
    node.set(N('CropBox'), ctx.obj([0, 0, width, height]));
    node.delete(N('UserUnit'));
    node.set(N('Rotate'), ctx.obj(0));
    const read = arr => items(arr).map(v => ctx.lookup(v)?.asNumber?.());
    function transform(arr, rect = false) {
      const data = read(arr);
      if (data.length < 2 || data.length % 2 || !data.every(Number.isFinite)) return arr;
      const xy = [];
      for (let i = 0; i < data.length; i += 2) xy.push(...point(data[i], data[i + 1]));
      if (!rect || xy.length !== 4) return ctx.obj(xy);
      return ctx.obj([Math.min(xy[0],xy[2]), Math.min(xy[1],xy[3]),
        Math.max(xy[0],xy[2]), Math.max(xy[1],xy[3])]);
    }
    for (const key of ['BleedBox', 'TrimBox', 'ArtBox']) {
      if (lookup(node, key)) node.set(N(key), transform(lookup(node, key), true));
    }
    function rotateAppearance(value) {
      const object = ctx.lookup(value);
      if (object instanceof PDFStream) {
        const stream = object.clone(ctx);
        const old = read(lookup(stream.dict, 'Matrix'));
        const [u,v,s,t,x,y] = old.length === 6 ? old : [1,0,0,1,0,0];
        stream.dict.set(N('Matrix'), ctx.obj([a*u+c*v,b*u+d*v,a*s+c*t,b*s+d*t,a*x+c*y,b*x+d*y]));
        return ctx.register(stream);
      }
      if (!(object instanceof PDFDict)) return value;
      const states = ctx.obj({});
      for (const [key, item] of object.entries()) {
        const next = ctx.lookup(item);
        states.set(key, next instanceof PDFStream ? rotateAppearance(item) : item);
      }
      return states;
    }
    for (const ref of items(lookup(node, 'Annots'))) {
      const annotation = ctx.lookup(ref);
      if (!(annotation instanceof PDFDict)) continue;
      for (const key of ['Rect', 'QuadPoints', 'Vertices', 'L', 'CL']) {
        const value = lookup(annotation, key);
        if (value) annotation.set(N(key), transform(value, key === 'Rect'));
      }
      const ink = lookup(annotation, 'InkList');
      if (ink) annotation.set(N('InkList'), ctx.obj(items(ink).map(v => transform(ctx.lookup(v)))));
      const ap = lookup(annotation, 'AP');
      if (angle && ap instanceof PDFDict) {
        const rotated = ctx.obj({});
        for (const [key, item] of ap.entries()) rotated.set(key, rotateAppearance(item));
        annotation.set(N('AP'), rotated);
      }
      const border = lookup(annotation, 'BS');
      const pen = lookup(border, 'W')?.asNumber?.();
      if (Number.isFinite(pen)) {
        const style = border.clone(ctx);
        style.set(N('W'), ctx.obj(pen * scale));
        annotation.set(N('BS'), style);
      }
    }
    return page;
  }

  // A region needs graphics only. Passing the original leaf to embedPage
  // would also import annotation targets (including pages outside the crop).
  function regionSource(page) {
    const node = PDFPageLeaf.fromMapWithContext(new Map(), page.doc.context);
    node.set(N('Type'), N('Page'));
    for (const key of ['MediaBox', 'Resources', 'Contents']) {
      const value = page.node.getInheritableAttribute(N(key));
      if (value) node.set(N(key), value);
    }
    return PDFPage.of(node, page.ref, page.doc);
  }

  return { copyPages, prepare, resize, visibleBox, regionSource };
}
