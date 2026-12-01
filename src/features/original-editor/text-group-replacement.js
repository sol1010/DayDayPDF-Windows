function changedSpans(line, value) {
  if (value.length === line.text.length && line.parts.length > 1) {
    const spans = [];
    let at = 0;
    for (const part of line.parts) {
      const start = line.text.indexOf(part.text,at);
      if (line.text.slice(at,start) !== value.slice(at,start) || /[\uD800-\uDBFF]$/.test(value.slice(0,start))) break;
      const replacement = value.slice(start,start+part.text.length);
      if (/[\uD800-\uDBFF]$/.test(replacement)) break;
      if (replacement !== part.text) spans.push({parts:[part],value:replacement});
      at = start+part.text.length;
    }
    if (at === line.text.length) return spans;
  }
  return [changedSpan(line,value)];
}

function changedSpan(line, value) {
  const parts = line.parts;
  if (parts.length === 1 || !value) return { parts, value };
  let from = 0, to = parts.length, left = 0, right = 0;
  while (from < to-1) {
    const end = line.text.indexOf(parts[from+1].text, left + parts[from].text.length);
    if (end < 0 || !value.startsWith(line.text.slice(0,end))) break;
    left = end; from++;
  }
  while (to > from+1) {
    const end = line.text.length-right-parts[to-1].text.length;
    const previous = line.text.lastIndexOf(parts[to-2].text,end-parts[to-2].text.length);
    if (previous < 0) break;
    const start = previous + parts[to-2].text.length;
    if (value.length-left < line.text.length-start || !value.endsWith(line.text.slice(start))) break;
    right = line.text.length-start; to--;
  }
  const replacement = value.slice(left,value.length-right);
  if (replacement.length > 1.6*(line.text.length-left-right)) return { parts, value };
  return { parts:parts.slice(from,to), value:replacement };
}

export function planTextReplacement(lines, value) {
  const values = value.replace(/\r\n?/g,'\n').split('\n');
  const removals = new Set(), draws = [];
  const fit = Math.min(1, lines.length / values.length);
  for (let index=0; index<Math.max(lines.length,values.length); index++) {
    const line = lines[index];
    if (fit === 1 && line && values[index] === line.text) continue;
    const basis = line || lines.at(-1);
    const spans = (fit === 1 && line && values[index] !== undefined)
      ? changedSpans(line,values[index]) : [{parts:basis.parts,value:values[index]}];
    for (const span of spans) {
      if (line) for (const part of span.parts) removals.add(part.i);
      if (!span.value?.trim()) continue;
      const first = span.parts[0], last = span.parts.at(-1);
      let [x,y] = first.origin;
      if (fit < 1) {
        const top = lines[0].parts[0], bottom = lines.at(-1).parts[0];
        const height = top.base-bottom.base+bottom.size;
        const shift = top.base-first.base-height*(index+.8)/values.length+.8*top.size;
        const [a,b] = first.matrix, scale = Math.hypot(a,b);
        x -= b/scale*shift; y += a/scale*shift;
      }
      const along = (first.origin[0]*first.matrix[0]+first.origin[1]*first.matrix[1])/Math.hypot(...first.matrix.slice(0,2));
      draws.push({ part:first, text:span.value, size:first.size*fit, x,y,
        width:Math.max(first.size*.25,last.right-Math.min(first.left,along)) });
    }
  }
  return { removals:[...removals].sort((a,b)=>b-a), draws };
}

export async function writeTextGroup({ lines, value, bytes, index, withDocument, saveCopy,
  removeText, fontName, pdf, resolveFont, fetchFont, makeFontkit }) {
  const { removals, draws } = planTextReplacement(lines,value);
  const objectCount = await withDocument(bytes, (F,M,doc) => {
    const page = F.FPDF_LoadPage(doc,index);
    if (!page) throw new Error('페이지를 열 수 없습니다.');
    const buf = M.wasmExports.malloc(16);
    try {
      for (const draw of draws) {
        const obj = F.FPDFPage_GetObject(page,draw.part.i), font = F.FPDFTextObj_GetFont(obj);
        draw.family = fontName(F,M,font);
        draw.bold = F.FPDFFont_GetWeight(font) >= 600 || /bold/i.test(draw.family);
        draw.color = F.FPDFPageObj_GetFillColor(obj,buf,buf+4,buf+8,buf+12)
          ? Array.from(new Uint32Array(M.HEAPU8.buffer,buf,4),c => c/255) : [0,0,0,1];
      }
      return F.FPDFPage_CountObjects(page);
    } finally { M.wasmExports.free(buf); F.FPDF_ClosePage(page); }
  });
  const source = await pdf.PDFDocument.load(bytes,{updateMetadata:false});
  const out = await pdf.PDFDocument.create(), [page] = await out.copyPages(source,[index]);
  out.addPage(page);
  const fonts = new Map();
  for (const draw of draws) {
    const family = draw.family.replace(/^[A-Z]{6}\+/,'');
    const builtin = Object.values(pdf.StandardFonts).includes(family) && /^[\x20-\x7e]+$/.test(draw.text);
    const key = builtin ? family : resolveFont(family,draw.text);
    const cacheKey = JSON.stringify([key,draw.bold,builtin]);
    let font = fonts.get(cacheKey);
    if (!font) {
      if (builtin) font = await out.embedFont(family);
      else {
        const record = await fetchFont(key,draw.bold,draw.text);
        if (!record?.bytes) throw new Error('PDF에 사용할 글꼴을 불러올 수 없습니다.');
        out.registerFontkit(makeFontkit(record.weight));
        font = await out.embedFont(record.bytes,{subset:record.embedSubset,customName:record.customName});
      }
      fonts.set(cacheKey,font);
    }
    const [a,b,c,d] = draw.part.matrix, sy = Math.hypot(c,d);
    const natural = font.widthOfTextAtSize(draw.text,draw.size)*Math.hypot(a,b)/sy;
    const fitX = Math.min(1,draw.width/Math.max(.01,natural));
    const [r,g,blue,opacity] = draw.color;
    page.pushOperators(pdf.pushGraphicsState(),pdf.concatTransformationMatrix(a/sy*fitX,b/sy*fitX,c/sy,d/sy,draw.x,draw.y));
    page.drawText(draw.text,{font,size:draw.size,x:0,y:0,color:pdf.rgb(r,g,blue),opacity});
    page.pushOperators(pdf.popGraphicsState());
  }
  const prepared = await out.save({useObjectStreams:false});
  return withDocument(prepared,(F,M,doc) => {
    const pg = F.FPDF_LoadPage(doc,0);
    if (!pg) throw new Error('페이지를 열 수 없습니다.');
    const added = [];
    try {
      if (F.FPDFPage_CountObjects(pg) !== objectCount+draws.length) throw new Error('원본 텍스트 위치를 확인할 수 없습니다.');
      for (let n=draws.length-1; n>=0; n--) {
        const obj = F.FPDFPage_GetObject(pg,objectCount+n);
        if (!obj || F.FPDFPageObj_GetType(obj) !== 1 || !F.FPDFPage_RemoveObject(pg,obj))
          throw new Error('수정한 글자를 찾을 수 없습니다.');
        added.unshift({at:draws[n].part.i,obj});
      }
      for (const i of removals) {
        removeText(F,pg,i);
        for (let n=added.length-1; n>=0; n--) {
          const item = added[n];
          if (item.at !== i) continue;
          if (!F.FPDFPage_InsertObjectAtIndex(pg,item.obj,i)) throw new Error('원본 위치에 글자를 넣을 수 없습니다.');
          added.splice(n,1);
        }
      }
      if (!F.FPDFPage_GenerateContent(pg)) throw new Error('텍스트 수정을 반영할 수 없습니다.');
    } finally {
      for (const item of added) F.FPDFPageObj_Destroy(item.obj);
      F.FPDF_ClosePage(pg);
    }
    return saveCopy(F,M,doc);
  });
}
