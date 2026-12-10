export function wrapPageShadings(pdf, doc, page) {
  const {PDFArray, PDFName, PDFRawStream, decodePDFRawStream} = pdf;
  const name = PDFName.of, ctx = doc.context, contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  const parts = streams.map(ref => {
    const stream = ctx.lookup(ref);
    if (!(stream instanceof PDFRawStream)) throw new Error('그라데이션의 PDF 스트림을 읽지 못했습니다.');
    return decodePDFRawStream(stream).decode();
  });
  const bytes = new Uint8Array(parts.reduce((n,part) => n+part.length+1,0));
  let at = 0;
  for (const part of parts) { bytes.set(part,at); at += part.length; bytes[at++] = 10; }
  const space = n => [0,9,10,12,13,32].includes(n);
  const delimiter = n => space(n) || [37,40,41,47,60,62,91,93,123,125].includes(n);
  const tokens = [], stack = [], edits = [];
  let matrix = [1,0,0,1,0,0], depth = 0;
  const resources = ctx.obj({});
  for (const field of ['Shading','ColorSpace','ExtGState','Pattern']) {
    const value = page.node.Resources()?.get(name(field));
    if (value) resources.set(name(field),value);
  }
  const media = page.getMediaBox();
  const corners = [[0,0],[1,0],[0,1],[1,1]].map(([x,y]) => [media.x+x*media.width,media.y+y*media.height]);
  for (at=0;at<bytes.length;) {
    const start = at, ch = bytes[at++];
    if (space(ch)) continue;
    if (ch === 37) { while (at<bytes.length && ![10,13].includes(bytes[at])) at++; continue; }
    if (ch === 40) {
      let nesting = 1;
      while (at<bytes.length && nesting) {
        const c=bytes[at++]; if (c===92) at++; else if (c===40) nesting++; else if (c===41) nesting--;
      }
      tokens.length=0; continue;
    }
    if (ch === 60 && bytes[at] !== 60) {
      while (at<bytes.length && bytes[at++] !== 62) {}
      tokens.length=0; continue;
    }
    if (ch === 91 || ch === 93 || (ch === 60 && bytes[at] === 60) || (ch === 62 && bytes[at] === 62)) {
      depth += ch===91 || ch===60 ? 1 : -1;
      if (ch===60 || ch===62) at++;
      tokens.length=0; continue;
    }
    while (at<bytes.length && !delimiter(bytes[at])) at++;
    if (depth || at-start>1024) continue;
    const word=String.fromCharCode(...bytes.subarray(start,at));
    if (word==='BI') return false;
    if (ch===47 || /^[+.\-\d]/.test(word)) {
      tokens.push({word,start}); if (tokens.length>6) tokens.shift(); continue;
    }
    const [a,b,c,d,e,f]=matrix;
    if (word==='q') stack.push(matrix);
    else if (word==='Q') matrix=stack.pop() || [1,0,0,1,0,0];
    else if (word==='cm' && tokens.length===6) {
      const [g,h,i,j,k,l]=tokens.map(t=>Number(t.word));
      matrix=[a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f];
    } else if (word==='sh' && tokens.length===1 && tokens[0].word.startsWith('/')) {
      const det=a*d-b*c;
      if (!det) throw new Error('그라데이션의 좌표를 복원할 수 없습니다.');
      const points=corners.map(([x,y])=>[(d*(x-e)-c*(y-f))/det,(a*(y-f)-b*(x-e))/det]);
      const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
      const bbox=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
      const form=ctx.flateStream(tokens[0].word+' sh',{Type:'XObject',Subtype:'Form',BBox:bbox,Resources:resources});
      const key=page.node.newXObject('Gradient',ctx.register(form));
      edits.push({start:tokens[0].start,end:at,bytes:new TextEncoder().encode(key.toString()+' Do')});
    }
    tokens.length=0;
  }
  if (!edits.length) throw new Error('그라데이션의 원본 그리기 명령을 찾지 못했습니다.');
  const output=new Uint8Array(bytes.length+edits.reduce((s,e)=>s+e.bytes.length-e.end+e.start,0));
  let from=0,to=0;
  for (const edit of edits) {
    output.set(bytes.subarray(from,edit.start),to); to+=edit.start-from;
    output.set(edit.bytes,to); to+=edit.bytes.length; from=edit.end;
  }
  output.set(bytes.subarray(from),to);
  page.node.set(name('Contents'),ctx.register(ctx.flateStream(output)));
  return true;
}
