export function copyMarkupAnnotations(pdf, destination, page, source, index, matrix) {
  const annotations = source.getPage(index).node.Annots()?.asArray() || [];
  if (!annotations.length) throw new Error('복사한 주석이 없습니다.');
  const first = page.node.Annots()?.size() || 0, name = pdf.PDFName.of;
  const copier = pdf.PDFObjectCopier.for(source.context, destination.context);
  const [a,b,c,d,e,f] = matrix;
  const appearances = new Set();
  const rotateAppearance = value => {
    if (!value || appearances.has(value)) return;
    appearances.add(value);
    if (value instanceof pdf.PDFDict) {
      for (const [key] of value.entries()) rotateAppearance(value.lookup(key));
    } else if (value.dict) {
      const old = value.dict.lookup(name('Matrix'))?.asArray().map(n => n.asNumber()) || [1,0,0,1,0,0];
      const [u,v,w,z,x,y] = old;
      value.dict.set(name('Matrix'),destination.context.obj([a*u+c*v,b*u+d*v,a*w+c*z,b*w+d*z,a*x+c*y,b*x+d*y]));
    }
  };
  const point = (x,y) => [a*x+c*y+e, b*x+d*y+f];
  const coords = array => {
    const values = array.asArray().map(n => n.asNumber()), result = [];
    for (let i = 0; i < values.length; i += 2) result.push(...point(values[i],values[i+1]));
    return result;
  };
  const detached = new Set(['P','Popup','IRT','Parent','NM','StructParent']);
  for (const ref of annotations) {
    const original = source.context.lookup(ref), copy = destination.context.obj({});
    for (const [key,value] of original.entries()) {
      const field = key.decodeText();
      if (detached.has(field)) continue;
      if (['Rect','L','Vertices','QuadPoints','CL'].includes(field)) {
        let points = coords(original.lookup(key));
        if (field === 'Rect') {
          const [l,b,r,t] = points;
          points = [Math.min(l,r), Math.min(b,t), Math.max(l,r), Math.max(b,t)];
        }
        copy.set(key,destination.context.obj(points));
      } else if (field === 'InkList') {
        const ink = original.lookup(key);
        copy.set(key,destination.context.obj(ink.asArray().map((_,i) => coords(ink.lookup(i)))));
      } else copy.set(key,copier.copy(value));
    }
    if (b || c || a < 0 || d < 0) rotateAppearance(copy.lookup(name('AP')));
    copy.set(name('P'),page.ref);
    page.node.addAnnot(destination.context.register(copy));
  }
  return first;
}
