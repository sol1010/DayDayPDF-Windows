const pageIndexes = new WeakMap();
const project = (p, a) => p[0]*a[0]+p[1]*a[1];
function extent(b, a) {
  const x0=b[0]*a[0], x1=b[2]*a[0], y0=b[1]*a[1], y1=b[3]*a[1];
  return [Math.min(x0,x1)+Math.min(y0,y1),Math.max(x0,x1)+Math.max(y0,y1)];
}
function unionBox(a,b) {
  return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
}
function intersectsRule(a,b,[c,d]) {
  const dx=b[0]-a[0],dy=b[1]-a[1],sx=d[0]-c[0],sy=d[1]-c[1],den=dx*sy-dy*sx;
  if(Math.abs(den)<.001)return false;
  const x=c[0]-a[0],y=c[1]-a[1],t=(x*sy-y*sx)/den,u=(x*dy-y*dx)/den;
  return t>0 && t<1 && u>=0 && u<=1;
}
function readRules(F,M,pg,objects,ptr,bounds) {
  const rows=new Map(),large=[];
  function add(a,b) {
    if (Math.hypot(a[0]-b[0],a[1]-b[1])<3) return;
    const lo=Math.floor(Math.min(a[1],b[1])/64),hi=Math.floor(Math.max(a[1],b[1])/64);
    if (hi-lo>100) {large.push([a,b]);return;}
    for(let y=lo;y<=hi;y++){if(!rows.has(y))rows.set(y,[]);rows.get(y).push([a,b]);}
  }
  for(const e of objects) {
    if(e.type!==2||e.b[0]>bounds[2]||e.b[2]<bounds[0]||e.b[1]>bounds[3]||e.b[3]<bounds[1])continue;
    const obj=F.FPDFPage_GetObject(pg,e.i);
    if(!F.FPDFPageObj_GetMatrix(obj,ptr))continue;
    const [a,b,c,d,x,y]=new Float32Array(M.HEAPU8.buffer,ptr,6);
    let last,first;
    for(let n=0,count=F.FPDFPath_CountSegments(obj);n<count;n++) {
      const seg=F.FPDFPath_GetPathSegment(obj,n);
      if(!seg || !F.FPDFPathSegment_GetPoint(seg,ptr,ptr+4))continue;
      const [u,v]=new Float32Array(M.HEAPU8.buffer,ptr,2),p=[a*u+c*v+x,b*u+d*v+y];
      const type=F.FPDFPathSegment_GetType(seg);
      if(type===2)first=p;
      else if(type===0 && last)add(last,p);
      if(first && F.FPDFPathSegment_GetClose(seg))add(p,first);
      last=p;
    }
  }
  return (a,b)=>{
    const lo=Math.floor(Math.min(a[1],b[1])/64),hi=Math.floor(Math.max(a[1],b[1])/64);
    for(let y=lo;y<=hi;y++)if(rows.get(y)?.some(rule=>intersectsRule(a,b,rule)))return true;
    return large.some(rule=>intersectsRule(a,b,rule));
  };
}
function hasWideTextGap(F,M,pg,candidates,ptr) {
  if(!candidates.size)return false;
  const tp=F.FPDFText_LoadPage(pg);
  if(!tp)return false;
  try{
    for(let i=0,count=F.FPDFText_CountChars(tp);i<count;i++){
      const run=candidates.get(F.FPDFText_GetTextObject(tp,i));
      if(!run)continue;
      const code=F.FPDFText_GetUnicode(tp,i);
      if(code<=32 || code===160 || !F.FPDFText_GetCharOrigin(tp,i,ptr,ptr+8))continue;
      const xy=new Float64Array(M.HEAPU8.buffer,ptr,2), at=project(xy,run.axis);
      if(run.last!==undefined && at-run.last>1.5*run.em)return true;
      run.last=at;
    }
    return false;
  }finally{F.FPDFText_ClosePage(tp);}
}
export function indexTextBlocks(F,M,pg,objects,checkSpacing=false) {
  const candidates=new Map();
  const byId=new Map(), bins=new Map(),ptr=M.wasmExports.malloc(24);
  try {
    for(const entry of objects) {
      if(entry.type!==1) continue;
      const obj=F.FPDFPage_GetObject(pg,entry.i);
      if(!F.FPDFPageObj_GetMatrix(obj,ptr))continue;
      const m=Array.from(new Float32Array(M.HEAPU8.buffer,ptr,6));
      const sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
      if(!(sx>0 && sy>0) || !F.FPDFTextObj_GetFontSize(obj,ptr))continue;
      const size=new Float32Array(M.HEAPU8.buffer,ptr,1)[0]*sy;
      if(!(size>0 && Number.isFinite(size)))continue;
      const key=String(!!entry.invisible)+':'+((Math.round(Math.atan2(m[1],m[0])*180/Math.PI)+360)%360);
      let bin=bins.get(key);
      if(!bin){bin={axis:[m[0]/sx,m[1]/sx],parts:[]};bins.set(key,bin);}
      const axis=bin.axis,normal=[-axis[1],axis[0]],origin=m.slice(4),b=entry.b;
      const [left,right]=extent(b,axis);
      if(checkSpacing && right-left>2*sx/sy*size)candidates.set(obj,{axis,em:size*sx/sy});
      bin.parts.push({i:entry.i,entry,b,origin,matrix:m,size,base:project(origin,normal),left,right,
        center:[(b[0]+b[2])/2,(b[1]+b[3])/2]});
    }
    let bounds=null;
    for(const bin of bins.values())if(bin.parts.length>1)for(const p of bin.parts)bounds=bounds?unionBox(bounds,p.b):p.b;
    const barrier=bounds?readRules(F,M,pg,objects,ptr,bounds):()=>false;
    for(const {parts,axis} of bins.values()) {
      let row=[];
      function finish(){
        let line;
        for(const p of row.sort((a,b)=>a.left-b.left)){
          const prev=line?.parts.at(-1),em=prev?Math.min(prev.size,p.size):p.size;
          const gap=prev?p.left-prev.right:0;
          if(!prev || gap>1.25*em || gap<-.45*em || Math.max(p.size,prev.size)>1.45*em || barrier(prev.center,p.center)){
            line={i:p.i,type:1,b:[...p.b],parts:[],axis,base:p.base,invisible:!!p.entry.invisible};
          }
          line.parts.push(p);line.b=unionBox(line.b,p.b);byId.set(p.i,line);
        }
        row=[];
      }
      for(const p of parts.sort((a,b)=>b.base-a.base || a.left-b.left)){
        if(row.length && Math.abs(row[0].base-p.base)>.25*Math.min(row[0].size,p.size))finish();
        row.push(p);
      }
      finish();
    }
    pageIndexes.set(objects,{byId,barrier});
    return hasWideTextGap(F,M,pg,candidates,ptr);
  } finally { M.wasmExports.free(ptr); }
}
export function textBlock(objects, hit) {
  if (hit && !hit.isA) return pageIndexes.get(objects)?.byId.get(hit.i);
}
export function displayBlocks(objects, textOnly = false) {
  return objects.flatMap(hit => {
    const line = textBlock(objects, hit);
    if (line) return hit.i === line.i ? [line] : [];
    return textOnly ? [] : [hit];
  });
}
export function hitBlock(objects, inside, textOnly = false) {
  for(let i=objects.length-1;i>=0;i--){const hit=objects[i],b=textBlock(objects,hit);if(b?.invisible && inside(b.b))return hit;}
  for (let i = objects.length - 1; i >= 0; i--) {
    const hit = objects[i], line = textBlock(objects, hit);
    if ((!textOnly || line) && inside(line?.b || hit.b)) return hit;
  }
  return null;
}
export function expandHits(objects,hits) {
  const seen=new Set(),expanded=[];
  for(const hit of hits){
    for(const part of textBlock(objects,hit)?.parts.map(p=>p.entry)||[hit]){
      const key=part.isA?'a'+part.a:part.i;
      if(!seen.has(key)){seen.add(key);expanded.push(part);}
    }
  }
  return expanded;
}
export function selectedLines(objects,hits){
  const lines=[...new Set(hits.map(h=>textBlock(objects,h)))];
  if(!lines.length || lines.some(l=>!l || project(l.axis,lines[0].axis)<.999 || l.invisible!==lines[0].invisible))return [];
  lines.sort((a,b)=>b.base-a.base);
  for(let i=1;i<lines.length;i++){
    const a=lines[i-1].parts[0],b=lines[i].parts[0];
    if(Math.abs(a.base-b.base)<.35*Math.min(a.size,b.size) || pageIndexes.get(objects).barrier(a.center,b.center))return [];
  }
  return lines;
}
export function readBlockContent(F,M,pg,lines,readFace) {
  const tp=F.FPDFText_LoadPage(pg),ptr=M.wasmExports.malloc(24),decoder=new TextDecoder('utf-16le');
  if(!tp){M.wasmExports.free(ptr);throw Error('텍스트를 읽을 수 없습니다.');}
  try{
    const lookup=new Map(), faces=new Map();
    const result=lines.map(line=>{
      const parts=line.parts.map(p=>{
        const obj=F.FPDFPage_GetObject(pg,p.i),len=F.FPDFTextObj_GetText(obj,tp,0,0);
        let str='';
        if(len>2){const tmp=M.wasmExports.malloc(len);try{F.FPDFTextObj_GetText(obj,tp,tmp,len);str=decoder.decode(M.HEAPU8.subarray(tmp,tmp+len)).replace(/\0+$/,'').replace(/[\r\n]+$/,'');}finally{M.wasmExports.free(tmp);}}
        const font=F.FPDFTextObj_GetFont(obj);
        if (!faces.has(font)) faces.set(font, readFace(F,M,font));
        const face=faces.get(font), family=face.family, bold=face.weight>=600;
        const color=F.FPDFPageObj_GetFillColor(obj,ptr,ptr+4,ptr+8,ptr+12)?Array.from(new Uint32Array(M.HEAPU8.buffer,ptr,4),v=>v/255):[0,0,0,1];
        const part={...p,text:str,face,family,bold,color,chars:[]};lookup.set(obj,part);return part;
      });
      return {...line,parts};
    });
    for(let i=0,count=F.FPDFText_CountChars(tp);i<count;i++){
      const p=lookup.get(F.FPDFText_GetTextObject(tp,i));
      if(!p || !F.FPDFText_GetCharOrigin(tp,i,ptr,ptr+8))continue;
      const unicode=F.FPDFText_GetUnicode(tp,i);if(!unicode || unicode>0x10ffff || unicode<32)continue;
      const [x,y]=new Float64Array(M.HEAPU8.buffer,ptr,2);
      let right;
      if(F.FPDFText_GetLooseCharBox(tp,i,ptr))right=new Float32Array(M.HEAPU8.buffer,ptr,4)[2];
      p.chars.push({ch:String.fromCodePoint(unicode),x,y,right});
    }
    for(const line of result){
      let text='',prev;
      for(const p of line.parts){
        const last=prev?.chars.at(-1),first=p.chars[0],horizontal=line.axis[0]>.9999;
        const gap=horizontal && Number.isFinite(last?.right) && first
          ? first.x-last.right : prev ? p.left-prev.right : 0;
        if(prev && gap>.21*Math.min(prev.size,p.size) && !/\s$/.test(text) && !/^\s/.test(p.text))text+=' ';
        p.start=text.length;text+=p.text;p.end=text.length;prev=p;
      }
      line.text=text;
    }
    return result;
  }finally{F.FPDFText_ClosePage(tp);M.wasmExports.free(ptr);}
}

function commonEdges(before,after){
  let left=0,right=0;
  while(left<before.length && left<after.length && before[left]===after[left])left++;
  while(right<before.length-left && right<after.length-left && before.at(-right-1)===after.at(-right-1))right++;
  if(left && /[\uD800-\uDBFF]/.test(before[left-1]))left--;
  if(right && /[\uDC00-\uDFFF]/.test(before[before.length-right]))right--;
  return [left,right];
}
function fontScale(p){return Math.hypot(...p.matrix.slice(0,2))/Math.hypot(...p.matrix.slice(2,4));}
function median(values){const v=values.slice().sort((a,b)=>a-b);return v.length?v[(v.length-1)>>1]:0;}
function measureTracking(line,part,width) {
  const samples=[],axis=line.axis,scale=fontScale(part);
  let last=null;
  for(const p of line.parts){
    if(p.family!==part.family || p.bold!==part.bold || Math.abs(p.size-part.size)>.01 || Math.abs(scale-fontScale(p))>.01){last=null;continue;}
    if(last && p.start!==last.part.end)last=null;
    for(const char of p.chars){
      if(last){
        const advance=((char.x-last.x)*axis[0]+(char.y-last.y)*axis[1])/scale;
        const extra=advance-width(last.ch);
        if(Math.abs(extra)<part.size*.75)samples.push(extra);
      }
      last={...char,part:p};
    }
  }
  return median(samples);
}
function textLeading(lines){
  const gaps=lines.slice(1).map((line,i)=>lines[i].base-line.base).filter(v=>v>.01);
  return median(gaps)||lines[0].parts[0].size*1.2;
}
export async function writeInlineLines(lines,value,options){
  const {source,index,pdf,withDocument,removeText,saveCopy,fetchFont,resolveFont,makeFontkit,maskFor,searchOnly}=options;
  const rows=value.replace(/\r\n?/g,'\n').split('\n'),leading=textLeading(lines);
  const out=await pdf.PDFDocument.create(),[page]=await out.copyPages(source,[index]);out.addPage(page);
  const fonts=new Map(), metadata=[], draws=[], removals=new Set(), patches=[];
  async function fontFor(part,text) {
    const face=part.face;
    const local=options.installedFace(face);
    const embedded=options.sourceCovers(face,text);
    const standard=/^[\u0020-\u007e]*$/.test(text) && [face.base,face.family].find(name=>Object.values(pdf.StandardFonts).includes(name));
    const family=face.family.replace(/^[A-Z]{6}\+/,'');
    const matched=[face.base,family].map(name=>options.catalogFace(name,text)).find(f=>f.match==='exact');
    const key=matched?.key || resolveFont(family,text);
    if(!embedded && !local && !standard && !part.entry.invisible){
      const original=(await options.pageGlyphs(out,page)).get(part.i);
      if(original?.covers(text)){
        const entry=page.node.Resources().lookup(pdf.PDFName.of('Font'),pdf.PDFDict).get(original.key);
        return {...original,ref:entry instanceof pdf.PDFRef?entry:out.context.register(entry)};
      }
    }
    const kind=embedded?'embedded':local?'local':standard?'standard':'catalog';
    let variants=fonts.get(face);
    if(!variants){variants=new Map();fonts.set(face,variants);}
    const cached=variants.get(kind);
    if(cached){
      if(cached.sfnt && !options.sourceCovers(cached,text))
        throw Error('원본 글꼴에 입력한 글자가 없습니다: '+family);
      return cached.font;
    }
    let font, sfnt;
    if(kind==='standard'){
      font=await out.embedFont(standard);
    }else{
      let rec;
      if(embedded){
        const openTypeCff=new DataView(face.bytes.buffer,face.bytes.byteOffset).getUint32(0)===0x4f54544f;
        rec={bytes:face.bytes,openTypeCff,embedSubset:!openTypeCff && !(face.rights & 256)};
      }else if(local)rec=await options.fetchInstalledFace(local);
      else{
        if(!matched && !part.entry.invisible)throw Error(family?'입력한 문자에 '+family+' 글꼴이 필요합니다.':'문서 글꼴로 입력한 문자를 표시할 수 없습니다.');
        rec=await fetchFont(key,part.bold,text);
      }
      if(!rec?.bytes)throw Error('편집용 글꼴을 불러오지 못했습니다.');
      const kit=makeFontkit(face.weight);
      sfnt=kit.create(rec.bytes);
      if(kind==='catalog' && !part.entry.invisible){
        const axis=sfnt.variationAxes?.wght;
        const sameWeight=axis ? axis.min<=face.weight && face.weight<=axis.max : sfnt['OS/2']?.usWeightClass===face.weight;
        if(!sameWeight || !!sfnt.italicAngle!==face.italic)
          throw Error('원본과 같은 스타일의 글꼴이 필요합니다: '+family);
      }
      if(!options.sourceCovers({sfnt},text))
        throw Error('원본 글꼴에 입력한 글자가 없습니다: '+family);
      out.registerFontkit(kit);
      font=await out.embedFont(rec.bytes,{subset:rec.embedSubset,customName:rec.customName});
      if(embedded || local)metadata.push([font,rec]);
    }
    variants.set(kind,{font,sfnt});
    return font;
  }
  for(let row=0;row<Math.max(rows.length,lines.length);row++){
    const existing=lines[row],line=existing||lines.at(-1),next=rows[row]||'';
    if(existing && line.text===next)continue;
    if(!next){
      if(existing)for(const part of line.parts){
        if(line.invisible && !searchOnly){
          const patch=await maskFor(part);
          if(!patch){const error=Error('이 영역에서 스캔 배경과 글자를 분리하기 어렵습니다.');error.searchFallback=true;throw error;}
          patches.push(patch);
        }
        removals.add(part.i);
      }
      continue;
    }
    const fresh=!existing,previous=fresh?'':line.text,[prefix,suffix]=commonEdges(previous,next);
    const boundary=i=>i===0?0:i===previous.length?next.length:i<=prefix?i:i>=previous.length-suffix?next.length-(previous.length-i):next.length-suffix;
    const parts=fresh?[line.parts[0]]:line.parts;
    const rowKey=new Map();let dx=0;
    for(let j=0;j<parts.length;j++){
      const p=parts[j],end=parts[j+1]?.start??previous.length;
      const old=fresh?'':previous.slice(p.start,end),text=fresh?next:next.slice(boundary(p.start),boundary(end));
      if(!fresh && old===text && Math.abs(dx)<.001)continue;
      const append=!fresh && !line.invisible && j===parts.length-1 && Math.abs(dx)<.001 && old && text.startsWith(old) && p.chars.at(-1)?.ch===Array.from(old).at(-1);
      if(!fresh && !append)removals.add(p.i);
      const font=await fontFor(p,text+old);
      const width=s=>{try{return font.widthOfTextAtSize(s,p.size);}catch{return NaN;}};
      const shape=[font.name,p.family,p.size,fontScale(p)].join(':');
      if(!rowKey.has(shape))rowKey.set(shape,measureTracking(line,p,width));
      const tracking=rowKey.get(shape),scale=fontScale(p);
      let x=p.origin[0]+line.axis[0]*dx,y=p.origin[1]+line.axis[1]*dx;
      if(fresh){const drop=(row-lines.length+1)*leading;x+=line.axis[1]*drop;y-=line.axis[0]*drop;}
      let outputText=text;
      if(append){
        const last=p.chars.at(-1), advances=[];
        for(let n=0;n<p.chars.length-1;n++)if(p.chars[n].ch===last.ch){
          const before=p.chars[n],after=p.chars[n+1];
          const advance=(after.x-before.x)*line.axis[0]+(after.y-before.y)*line.axis[1];
          if(advance>0)advances.push(advance);
        }
        const advance=advances.length?median(advances):(width(last.ch)+tracking)*scale;
        x=last.x+line.axis[0]*advance;y=last.y+line.axis[1]*advance;outputText=text.slice(old.length);
      }
      let color=p.color;
      if(!fresh && line.invisible && !searchOnly) {
        const patch=await maskFor(p);
        if(!patch){const error=Error('이 영역은 스캔 배경과 글자를 분리하기 어렵습니다.');error.searchFallback=true;throw error;}
        patches.push(patch);color=[...patch.color.map(c=>c/255),1];
      }
      if(line.invisible && !searchOnly && !color[3])color=[0,0,0,1];
      if(outputText.trim())draws.push({p,x,y,font,text:outputText,tracking,color,hidden:line.invisible && searchOnly,top:line.invisible,at:fresh?Math.max(...line.parts.map(v=>v.i)):p.i});
      const advance=s=>(width(s)+Array.from(s).length*tracking)*scale;
      dx+=advance(text)-advance(old);
    }
  }
  for(const patch of patches){
    page.pushOperators(pdf.pushGraphicsState(),pdf.concatTransformationMatrix(...patch.matrix));
    if(patch.paper)page.drawRectangle({x:0,y:0,width:1,height:1,color:pdf.rgb(...patch.paper.map(v=>v/255)),borderWidth:0});
    else page.drawImage(await out.embedPng(patch.png),{x:0,y:0,width:1,height:1});
    page.pushOperators(pdf.popGraphicsState());
  }
  for(const draw of draws){
    const {p,font,color:[r,g,b,alpha]}=draw,[a,bb,c,d]=p.matrix,sy=Math.hypot(c,d);
    const name=page.node.newFontDictionary('LineEdit',font.ref);
    page.pushOperators(pdf.pushGraphicsState());
    if(alpha<1 && !draw.hidden){
      const gs=page.node.newExtGState('LineAlpha',out.context.register(out.context.obj({Type:'ExtGState',ca:alpha})));
      page.pushOperators(pdf.setGraphicsState(gs));
    }
    page.pushOperators(pdf.beginText(),pdf.setFillingRgbColor(r,g,b),pdf.setTextRenderingMode(draw.hidden?3:0),
      pdf.setFontAndSize(name,p.size),pdf.setCharacterSpacing(draw.tracking),
      pdf.setTextMatrix(a/sy,bb/sy,c/sy,d/sy,draw.x,draw.y),pdf.showText(font.encodeText(draw.text)),pdf.endText(),pdf.popGraphicsState());
  }
  if (patches.length) {
    page.node.delete(pdf.PDFName.of('anfyPDFOCRVisualEdits'));
    page.node.delete(pdf.PDFName.of('DaydayPDFOCRVisualEdits'));
  }
  for (const [font,record] of metadata) await options.retainMetadata(out,font,record);
  const prepared=await out.save({useObjectStreams:false});
  return withDocument(prepared,(F,M,doc)=>{
    const pg=F.FPDF_LoadPage(doc,0);if(!pg)throw Error('편집 페이지를 열 수 없습니다.');
    const detached=[];
    try{
      const total=F.FPDFPage_CountObjects(pg);
      for(let n=draws.length-1;n>=0;n--){
        const draw=draws[n];if(draw.top)continue;
        const obj=F.FPDFPage_GetObject(pg,total-draws.length+n);
        if(!obj||F.FPDFPageObj_GetType(obj)!==1||!F.FPDFPage_RemoveObject(pg,obj))throw Error('편집 글자의 순서를 확인하지 못했습니다.');
        detached.unshift({obj,...draw});
      }
      const anchors=new Set([...removals,...detached.map(v=>v.at)]);
      for(const at of [...anchors].sort((a,b)=>b-a)){
        const removed=removals.has(at);if(removed)removeText(F,pg,at);
        for(let j=detached.length-1;j>=0;j--)if(detached[j].at===at){
          if(!F.FPDFPage_InsertObjectAtIndex(pg,detached[j].obj,at+(removed?0:1)))throw Error('편집 위치를 복원하지 못했습니다.');
          detached.splice(j,1);
        }
      }
      if(!F.FPDFPage_GenerateContent(pg))throw Error('텍스트 변경을 반영하지 못했습니다.');
    }finally{for(const item of detached)F.FPDFPageObj_Destroy(item.obj);F.FPDF_ClosePage(pg);}
    return saveCopy(F,M,doc);
  });
}

function inlineInk(part) {
  if (part.entry.invisible) return '#161616';
  const [r,g,b,a] = part.color;
  return 'rgba('+[r,g,b].map(v=>Math.round(v*255)).concat(a).join(',')+')';
}

function focusInlineText(input, point) {
  input.focus({preventScroll:true});
  const caret = point && document.caretPositionFromPoint?.(point.x, point.y);
  if (input instanceof HTMLTextAreaElement) {
    const offset = caret?.offsetNode === input ? caret.offset : input.value.length;
    input.setSelectionRange(offset,offset);
  } else {
    const selection = window.getSelection();
    if (caret && input.contains(caret.offsetNode)) selection.collapse(caret.offsetNode,caret.offset);
    else selection.collapse(input,input.childNodes.length);
  }
}

export function createInlineTextEditor(api){
  let session=null,opening=0;
  async function screenFont(part,text,faces) {
    const face=part.face, local=api.installedFace(face);
    const key=api.resolveFont(face.family,text);
    const fallback=local?JSON.stringify(local.name):api.cssFont(key,face.base||face.family);
    let family=fallback;
    if(api.sourceCovers(face,text)){
      const chars=new Set(text);
      try{
        const name='anfyInline'+crypto.randomUUID().replaceAll('-','');
        const original=await new FontFace(name,face.bytes,{weight:String(face.weight),
          style:face.italic?'italic':'normal',unicodeRange:Array.from(chars,ch=>'U+'+ch.codePointAt(0).toString(16)).join(',') || 'U+0-10FFFF'}).load();
        document.fonts.add(original);faces.push({original,face,chars});family=JSON.stringify(name)+','+fallback;
      }catch{}
    }
    if(!local && family===fallback)await api.ensureFont(key,part.bold,{characters:text});
    return family;
  }
  document.addEventListener('click',event=>{
    if(!session || !event.target.closest)return;
    const action=event.target.closest('.dtab,.tabListItem,#btnOrig,#btnReaderMode');
    if(!action || event.target.closest('.x,.close'))return;
    const target=event.target;
    event.preventDefault();event.stopImmediatePropagation();
    session.finish().then(ok=>{if(ok)target.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:event.ctrlKey,shiftKey:event.shiftKey,altKey:event.altKey,metaKey:event.metaKey}));});
  },true);
  async function scanPatch(page,p){
    const doc=api.source(page).doc,sheet=await doc.getPage(page.idx+1);
    const view=sheet.getViewport({scale:3,rotation:0});
    const ends=[view.convertToViewportPoint(p.b[0],p.b[1]),view.convertToViewportPoint(p.b[2],p.b[3])];
    const left=Math.floor(Math.min(...ends.map(a=>a[0])))-12,top=Math.floor(Math.min(...ends.map(a=>a[1])))-12;
    const right=Math.max(...ends.map(a=>a[0])),bottom=Math.max(...ends.map(a=>a[1]));
    const canvas=document.createElement('canvas'),width=Math.ceil(right-left)+12,height=Math.ceil(bottom-top)+12;
    if(width<1||height<1||width*height>1600000)return null;
    canvas.width=width;canvas.height=height;
    try{
      await sheet.render({canvasContext:canvas.getContext('2d',{willReadFrequently:true}),viewport:view,transform:[1,0,0,1,-left,-top],background:'#fff'}).promise;
      const box={x0:Math.min(...ends.map(a=>a[0]))-left,y0:Math.min(...ends.map(a=>a[1]))-top,x1:right-left,y1:bottom-top};
      return await api.scanAppearance(canvas,box,{convertToPdfPoint:(x,y)=>view.convertToPdfPoint(x+left,y+top)});
    }finally{canvas.width=canvas.height=0;}
  }
  async function edit(k,anchor,explicit=null,point=null){
    if(!anchor||!api.editable())return;
    if(session && !await session.finish())return;
    const serial=++opening,ctx=api.context(k),page=ctx.page,src=page.src,idx=page.idx;
    const valid=()=>api.editable()&&api.valid(ctx)&&page.src===src&&page.idx===idx&&serial===opening;
    const objects=await api.objects(page);
    const blocks=selectedLines(objects,explicit?.length?explicit:[anchor]);
    if(!valid())return;
    if(!blocks.length){api.toast('같은 칸에서 같은 방향의 글줄을 선택하세요.');return;}
    const lines=await api.withDocument(api.source(page).bytes,(F,M,doc)=>{
      const pg=F.FPDF_LoadPage(doc,idx);if(!pg)throw Error('페이지를 열 수 없습니다.');
      try{return readBlockContent(F,M,pg,blocks,api.readFace);}finally{F.FPDF_ClosePage(pg);}
    });
    const {view,rT}=await api.view(page),wrap=document.getElementById('pg'+k);
    if(!valid()||!wrap)return;
    const original=lines.map(l=>l.text).join('\n'),first=lines[0].parts[0];
    const screenFaces=[];
    const releaseFaces=()=>{for(const item of screenFaces)document.fonts.delete(item.original);};
    const parts=lines.flatMap(line=>line.parts), samples=new Map(), fonts=new Map();
    for(const part of parts){
      if(!samples.has(part.face))samples.set(part.face,{part,chars:new Set()});
      for(const ch of part.text)samples.get(part.face).chars.add(ch);
    }
    try{
      for(const [face,{part,chars}] of samples)
        fonts.set(face,await screenFont(part,[...chars].join(''),screenFaces));
    }catch(error){releaseFaces();throw error;}
    const fontCSS=fonts.get(first.face);
    const firstInk=inlineInk(first);
    const mixed=parts.some(p=>inlineInk(p)!==firstInk || p.family!==first.family || Math.abs(p.size-first.size)>.01 ||
      p.face.weight!==first.face.weight || p.face.italic!==first.face.italic);
    if(!valid()||session||!wrap.isConnected){releaseFaces();return;}
    const holder=document.createElement('div'),input=document.createElement(mixed?'div':'textarea'),note=document.createElement('div');
    holder.className='origEdit inlineLineEditor';holder.setAttribute('role','group');
    input.spellcheck=false;input.setAttribute('aria-label',api.label(lines.length>1));
    if(mixed){
      input.className='inlineRichText';input.contentEditable='plaintext-only';input.setAttribute('role','textbox');input.setAttribute('aria-multiline','true');
      lines.forEach((line,row)=>{
        if(row)input.append('\n');
        line.parts.forEach((part,j)=>{
          const span=document.createElement('span');
          span.style.color=inlineInk(part);
          span.style.fontFamily=fonts.get(part.face);span.style.fontWeight=String(part.face.weight);
          span.style.fontSize=part.size+'px';span.style.fontStyle=part.face.italic?'italic':'normal';
          span.textContent=line.text.slice(part.start,line.parts[j+1]?.start??line.text.length);
          input.append(span);
        });
      });
    }else{input.wrap='off';input.value=original;}
    const valueOf=()=>mixed?input.innerText:input.value;
    const setReadOnly=on=>{input.readOnly=on;if(mixed)input.contentEditable=on?'false':'plaintext-only';};
    const measure=document.createElement('canvas').getContext('2d');
    input.style.fontFamily=fontCSS;input.style.fontWeight=String(first.face.weight);
    input.style.fontStyle=first.face.italic?'italic':'normal';input.style.fontSynthesis='none';
    input.style.fontSize=first.size+'px';
    measure.font=input.style.fontStyle+' '+input.style.fontWeight+' '+first.size+'px '+fontCSS;
    const tracking=measureTracking(lines[0],first,ch=>measure.measureText(ch).width);
    input.style.letterSpacing=tracking+'px';
    const leading=textLeading(lines),metrics=measure.measureText('Hg한');
    const ascent=metrics.fontBoundingBoxAscent||first.size*.85,descent=metrics.fontBoundingBoxDescent||first.size*.2;
    const baseline=(leading-ascent-descent)/2+ascent,sy=Math.hypot(first.matrix[2],first.matrix[3]);
    input.style.lineHeight=leading+'px';
    const [a,b,c,d]=first.matrix.map(v=>v/sy),[x,y]=first.origin;
    const xy=(px,py)=>{const [fx,fy]=api.frac(page,view,rT,px,py);return [fx*wrap.clientWidth,fy*wrap.clientHeight];};
    function place(){
      const o=xy(x+c*baseline,y+d*baseline),u=xy(x+c*baseline+a,y+d*baseline+b),v=xy(x+c*baseline-c,y+d*baseline-d);
      holder.style.transform='matrix('+[u[0]-o[0],u[1]-o[1],v[0]-o[0],v[1]-o[1],o[0],o[1]].join(',')+')';
    }
    const widthOf=s=>measure.measureText(s).width+tracking*Array.from(s).length;
    const minWidth=Math.max(...lines.map(l=>(l.parts.at(-1).right-project(l.parts[0].origin,l.axis))/fontScale(first)));
    function size(){
      const rows=valueOf().split('\n');
      if(mixed){input.style.minWidth=minWidth+'px';input.style.width='max-content';return;}
      input.style.width=Math.ceil(Math.max(minWidth,...rows.map(widthOf),first.size*.5)+2)+'px';
      input.style.height=Math.ceil(Math.max(rows.length,lines.length)*leading+1)+'px';
    }
    input.style.color=firstInk;
    note.hidden=true;note.className='inlineLineStatus';note.setAttribute('role','alert');
    holder.append(input);api.clear();wrap.classList.add('inlineLineActive');wrap.append(holder);document.body.append(note);
    let task=null,closed=false,searchOnly=false,dirty=false;
    const masks=new Map(), box=api.rect(page,view,rT,lines.map(line=>line.b).reduce(unionBox));
    let sourceDocument, cleanPage, backdrop, backdropTask, backdropWidth=0, glyphs;
    const pdfPreview=parts.some(p=>!p.entry.invisible && !api.sourceCovers(p.face,p.text) &&
      !api.installedFace(p.face) && ![p.face.base,p.family].some(n=>Object.values(api.pdf.StandardFonts).includes(n) || api.catalogFace(n,p.text).match==='exact'));
    let draftLayer, draftTimer, painting=false, revision=0;
    function build(value,onlySearch=false){
      sourceDocument??=api.readSource(src);
      return sourceDocument.then(source=>writeInlineLines(lines,value,{...api,source,index:idx,searchOnly:onlySearch,
        pageGlyphs:(out,sheet)=>glyphs??=api.readPageGlyphFonts(out,sheet,parts,api).catch(error=>{console.warn(error);return new Map();}),
        maskFor:part=>{
          if(!masks.has(part))masks.set(part,scanPatch(page,part));
          return masks.get(part);
        }
      }));
    }
    function showTyping(){
      if(backdrop)backdrop.hidden=!dirty;
      holder.classList.toggle('inlineTyping',!!backdrop && dirty && !draftLayer);
    }
    function queuePdfPreview(){
      if(!pdfPreview)return;
      revision++;clearTimeout(draftTimer);draftLayer?.remove();draftLayer=null;showTyping();
      if(dirty && !closed && !painting)draftTimer=setTimeout(paintPdfPreview,100);
    }
    async function paintPdfPreview(){
      const ticket=revision;
      if(!dirty || closed || !valid())return;
      painting=true;
      try{
        const bytes=await build(valueOf().normalize('NFC'));
        if(closed || !valid() || ticket!==revision)return;
        const rect=wrap.getBoundingClientRect(),field=input.getBoundingClientRect();
        const l=Math.max(0,Math.min(box.l,(field.left-rect.left)/rect.width)-2/rect.width);
        const t=Math.max(0,Math.min(box.t,(field.top-rect.top)/rect.height)-2/rect.height);
        const w=Math.min(1,Math.max(box.l+box.w,(field.right-rect.left)/rect.width)+2/rect.width)-l;
        const h=Math.min(1,Math.max(box.t+box.h,(field.bottom-rect.top)/rect.height)+2/rect.height)-t;
        if(!(w>0&&h>0))return;
        const canvas=await api.paintBackdrop(bytes,page,{l,t,w,h},wrap.clientWidth);
        if(closed || !valid() || ticket!==revision){canvas.width=canvas.height=0;return;}
        const layer=document.createElement('div');layer.className='inlineTextBackdrop inlinePdfPreview';layer.setAttribute('aria-hidden','true');
        Object.assign(layer.style,{left:100*l+'%',top:100*t+'%',width:100*w+'%',height:100*h+'%'});
        layer.append(canvas);(backdrop||wrap._tiles?.layer||wrap._tileFallback?.layer||wrap.querySelector(':scope > canvas')).after(layer);
        draftLayer=layer;showTyping();
      }catch{}finally{
        painting=false;
        if(!closed && dirty && ticket!==revision)draftTimer=setTimeout(paintPdfPreview,100);
      }
    }
    async function prepareBackdrop(){
      if(!dirty || !valid() || closed || backdropTask || backdropWidth===wrap.clientWidth)return;
      const width=wrap.clientWidth, dx=2/width, dy=2/wrap.clientHeight;
      const l=Math.max(0,box.l-dx), t=Math.max(0,box.t-dy);
      const w=Math.min(1,box.l+box.w+dx)-l, h=Math.min(1,box.t+box.h+dy)-t;
      if(!(w>0 && h>0))return;
      backdropTask=true;
      try{
        cleanPage??=build('');
        const bytes=await cleanPage;
        if(closed || !valid())return;
        const canvas=await api.paintBackdrop(bytes,page,{l,t,w,h},width);
        if(closed || !valid()){canvas.width=canvas.height=0;return;}
        const layer=document.createElement('div');
        layer.className='inlineTextBackdrop';layer.setAttribute('aria-hidden','true');
        Object.assign(layer.style,{left:100*l+'%',top:100*t+'%',width:100*w+'%',height:100*h+'%'});
        layer.append(canvas);
        const base=wrap._tiles?.layer || wrap._tileFallback?.layer || wrap.querySelector(':scope > canvas');
        base.after(layer);
        backdrop?.remove();backdrop=layer;backdropWidth=width;
        showTyping();
      }catch(error){
        cleanPage=null;
        if(!closed && dirty){note.textContent=error.message;note.hidden=false;}
      }finally{
        backdropTask=false;
        if(!closed && dirty && width!==wrap.clientWidth)prepareBackdrop();
      }
    }
    const observer=new ResizeObserver(()=>{place();prepareBackdrop();queuePdfPreview();});observer.observe(wrap);
    const changes=new MutationObserver(()=>{if(!wrap.isConnected || !api.valid(ctx) || !api.editable())close();});
    changes.observe(wrap.parentElement.parentElement,{childList:true,subtree:true});
    function close(){
      if(closed)return;closed=true;clearTimeout(draftTimer);draftLayer?.remove();backdrop?.remove();releaseFaces();observer.disconnect();changes.disconnect();holder.remove();note.remove();
      wrap.classList.remove('inlineLineActive');
      if(session?.holder===holder)session=null;
      if(dirty)api.draft(false);
    }
    async function commit(){
      if(closed||!valid()){close();return false;}
      const value=valueOf().normalize('NFC');
      if(value===original.normalize('NFC')){close();return true;}
      setReadOnly(true);note.hidden=true;
      try{
        const result=await build(value,searchOnly);
        if(!valid()||closed)return false;
        const snap=api.snap();
        if(!await api.swap(page,result,()=>!closed&&valid()))return false;
        page.idx=0;api.push(snap);close();api.clear();delete wrap.dataset.origGhosts;api.render(wrap);api.thumb(k);api.decorate();return true;
      }catch(error){
        if(!closed){
          note.textContent=error.message;note.hidden=false;
          if(error.searchFallback){
            const button=document.createElement('button');button.type='button';button.textContent='검색 글자만 수정';
            button.onmousedown=e=>e.preventDefault();button.onclick=()=>{searchOnly=true;finish();};note.append(' ',button);
          }
          setReadOnly(false);input.focus({preventScroll:true});
        }
        return false;
      }
    }
    function finish(){
      if(!task)task=commit().finally(()=>{task=null;});
      return task;
    }
    session={holder,finish};
    for(const name of ['mousedown','pointerdown','click','dblclick','contextmenu'])holder.addEventListener(name,e=>e.stopPropagation());
    input.addEventListener('input',()=>{
      note.hidden=true;searchOnly=false;
      const value=valueOf();
      for(const {original:font,face,chars} of screenFaces){
        const added=[...new Set(value)].filter(ch=>!chars.has(ch) && ch!=='\n' && api.sourceCovers(face,ch));
        if(added.length){
          for(const ch of added)chars.add(ch);
          font.unicodeRange=Array.from(chars,ch=>'U+'+ch.codePointAt(0).toString(16)).join(',');
        }
      }
      size();
      const changed=value.normalize('NFC')!==original.normalize('NFC');
      if(changed!==dirty){dirty=changed;api.draft(changed);}
      showTyping();prepareBackdrop();queuePdfPreview();
    });
    input.addEventListener('keydown',e=>{
      e.stopPropagation();
      if(e.isComposing||e.keyCode===229)return;
      if(e.key==='Escape'){e.preventDefault();close();}
      else if(e.key==='Enter' && (e.ctrlKey||e.metaKey||(!e.shiftKey&&lines.length===1))){e.preventDefault();finish();}
      else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();finish().then(ok=>{if(ok)api.save();});}
    });
    input.addEventListener('blur',e=>{if(!holder.contains(e.relatedTarget) && !note.contains(e.relatedTarget) && !closed && !input.readOnly)finish();});
    place();size();focusInlineText(input,point);
  }
  return {edit,settle:()=>session?.finish()??true};
}
