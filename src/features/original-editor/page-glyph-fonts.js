export async function readPageGlyphFonts(doc,page,parts,api){
  const pdf=api.pdf, name=pdf.PDFName.of, fonts=page.node.Resources()?.lookupMaybe(name('Font'),pdf.PDFDict);
  if(!fonts)return new Map();
  const entries=[];
  for(const [key,ref] of fonts.entries()){
    const dict=doc.context.lookup(ref);
    if(!(dict instanceof pdf.PDFDict))continue;
    const type=String(dict.get(name('Subtype'))), cid=type==='/Type0';
    if(cid ? String(dict.get(name('Encoding')))!=='/Identity-H' : !['/Type3','/Type1','/MMType1','/TrueType'].includes(type))continue;
    const available=new Set();
    if(type==='/Type3'){
      const glyphs=dict.lookupMaybe(name('CharProcs'),pdf.PDFDict);
      const encoding=doc.context.lookup(dict.get(name('Encoding')));
      const differences=encoding instanceof pdf.PDFDict && encoding.lookupMaybe(name('Differences'),pdf.PDFArray);
      let code=-1;
      for(const item of differences ? differences.asArray() : []){
        if(item instanceof pdf.PDFNumber){code=item.asNumber();continue;}
        if(code>=0 && code<=255 && item instanceof pdf.PDFName && String(item)!=='/.notdef' && glyphs?.has(item))available.add(code);
        code++;
      }
    }
    entries.push({key,cid,available});
  }
  if(!entries.length)return new Map();
  const original=page.node.get(name('Contents')), content=page.node.Contents();
  const refs=content instanceof pdf.PDFArray?content.asArray().slice():original?[original]:[];
  const probe=entries.map(({key,available})=>{
    const sample=Array.from(available,c=>c.toString(16).padStart(2,'0')).join('') || '2020';
    return 'BT 3 Tr '+key+' 10 Tf 1 0 0 1 0 0 Tm <'+sample+'> Tj ET';
  }).join('\n');
  const tail=doc.context.register(doc.context.flateStream('q\n'+probe+'\nQ'));
  let bytes;
  try{
    page.node.set(name('Contents'),doc.context.obj([...refs,tail]));
    bytes=await doc.save({useObjectStreams:false});
  }finally{
    if(original)page.node.set(name('Contents'),original);else page.node.delete(name('Contents'));
    doc.context.delete(tail);
  }
  const indices=await api.withDocument(bytes,(F,M,file)=>{
    const pg=F.FPDF_LoadPage(file,0);
    try{
      const start=F.FPDFPage_CountObjects(pg)-entries.length, handles=new Map(), found=new Map();
      for(let i=0;i<entries.length;i++){
        const obj=F.FPDFPage_GetObject(pg,start+i);
        if(!obj || F.FPDFPageObj_GetType(obj)!==1 || F.FPDFTextObj_GetTextRenderMode(obj)!==3)return found;
        handles.set(F.FPDFTextObj_GetFont(obj),i);
      }
      for(const part of parts){
        if(part.i>=start)continue;
        const index=handles.get(F.FPDFTextObj_GetFont(F.FPDFPage_GetObject(pg,part.i)));
        if(index!==undefined)found.set(part.i,index);
      }
      return found;
    }finally{F.FPDF_ClosePage(pg);}
  });
  if(!indices.size)return new Map();
  const loading=api.openPdf(bytes), result=new Map();
  try{
    const sheet=await (await loading.promise).getPage(1),ops=await sheet.getOperatorList({annotationMode:0});
    const maps=new Map(),recent=[];let font, stack=[];
    for(let i=0;i<ops.fnArray.length;i++){
      const op=ops.fnArray[i],args=ops.argsArray[i];
      if(op===api.ops.save||op===api.ops.paintFormXObjectBegin){stack.push(font);continue;}
      if(op===api.ops.restore||op===api.ops.paintFormXObjectEnd){font=stack.pop();continue;}
      if(op===api.ops.setFont){font=args[0];continue;}
      if(op!==api.ops.showText||!font)continue;
      recent.push([font,args[0]]);
      if(recent.length<=entries.length)continue;
      const [source,glyphs]=recent.shift();
      if(!maps.has(source))maps.set(source,new Map());
      const chars=maps.get(source);
      for(const glyph of glyphs){
        if(!glyph || typeof glyph!=='object' || !Number.isInteger(glyph.originalCharCode) ||
            !Number.isFinite(glyph.width) || Array.from(glyph.unicode||'').length!==1)continue;
        const ch=glyph.unicode, prior=chars.get(ch);
        if(!chars.has(ch))chars.set(ch,glyph);
        else if(prior && prior.originalCharCode!==glyph.originalCharCode)chars.set(ch,null);
      }
    }
    if(recent.length!==entries.length)return result;
    for(const [object,i] of indices){
      const entry=entries[i],chars=maps.get(recent[i][0]),width=entry.cid?4:2;
      if(!chars)continue;
      for(const glyph of recent[i][1]){
        if(glyph && entry.available.has(glyph.originalCharCode) && Number.isFinite(glyph.width) &&
           Array.from(glyph.unicode||'').length===1 && !chars.has(glyph.unicode))chars.set(glyph.unicode,glyph);
      }
      const lookup=ch=>chars.get(ch);
      result.set(object,{
        name:String(entry.key),key:entry.key,
        covers:text=>Array.from(text).every(ch=>{const g=lookup(ch);return g && g.originalCharCode>=0 && g.originalCharCode<16**width;}),
        widthOfTextAtSize:(text,size)=>Array.from(text).reduce((sum,ch)=>sum+lookup(ch).width,0)*size/1000,
        encodeText:text=>pdf.PDFHexString.of(Array.from(text,ch=>lookup(ch).originalCharCode.toString(16).padStart(width,'0')).join(''))
      });
    }
    return result;
  }finally{await loading.destroy();}
}
