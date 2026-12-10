const white = c => c===0 || c===9 || c===10 || c===12 || c===13 || c===32;
const delimiter = c => white(c) || '()<>[]{}/%'.includes(String.fromCharCode(c));
const insertArray = new TextEncoder().encode('] TJ [');

export function pdfContentTokens(bytes) {
  let at=0;
  const token=(a,b)=>String.fromCharCode(...bytes.subarray(a,Math.min(b,a+256)));
  return function next(){
    while(at<bytes.length){
      if(white(bytes[at])){at++;continue;}
      if(bytes[at]!==37)break;
      while(at<bytes.length && bytes[at]!==10 && bytes[at]!==13)at++;
    }
    if(at>=bytes.length)return null;
    const start=at, c=bytes[at++]; let kind='word';
    if(c===40){
      let depth=1;
      while(at<bytes.length && depth){
        const b=bytes[at++];
        if(b===92){at++;continue;}
        if(b===40)depth++;else if(b===41)depth--;
      }
      if(depth)return null;
      kind='literal';
    }else if(c===60 && bytes[at]!==60){
      while(at<bytes.length && bytes[at]!==62)at++;
      if(at===bytes.length)return null;
      at++;kind='hex';
    }else if(c===60 || c===62){
      if(bytes[at]===c)at++;
    }else if(c===47 || !delimiter(c)){
      while(at<bytes.length && !delimiter(bytes[at]))at++;
    }
    return {start,end:at,kind,word:kind==='word'?token(start,at):''};
  };
}

function columnStream(bytes, simpleSpaceFont) {
  const edits=[], stack=[];
  let font='', operands=[], array=null, dictDepth=0;
  const next=pdfContentTokens(bytes);
  function spaces(string,inArray){
    const isHex=string.kind==='hex';
    if(!isHex && string.kind!=='literal')return;
    const start=string.start+1,end=string.end-1;
    if(end-start<7 || !simpleSpaceFont(font))return;
    const raw=bytes.subarray(start,end);
    if(!isHex && (raw.includes(40) || raw.includes(41) || raw.includes(92)))return;
    const close=isHex?'>':')',open=isHex?'<':'(';
    const separator=new TextEncoder().encode(close+(inArray?'] TJ [':' Tj ')+open);
    let run=0,first=0,seen=false,high=-1,nibbleAt=0;
    for(let p=start;p<end;p++){
      let code=bytes[p],offset=p;
      if(isHex){
        if(white(code))continue;
        const digit=parseInt(String.fromCharCode(code),16);
        if(!Number.isFinite(digit))return;
        if(high<0){high=digit;nibbleAt=p;continue;}
        code=high*16+digit;offset=nibbleAt;high=-1;
      }
      if(code===32){if(!run)first=offset;run++;continue;}
      if(seen && run>=5)edits.push([first,separator],[offset,separator]);
      seen=true;run=0;
    }
  }
  for(let t;(t=next());){
    const w=t.word;
    if(w==='<<'){dictDepth++;continue;}
    if(w==='>>'){dictDepth--;if(dictDepth<0)return null;continue;}
    if(dictDepth)continue;
    if(w==='BI')break;
    if(w==='['){if(array)return null;array=[];continue;}
    if(w===']'){if(!array)return null;operands.push(array);array=null;continue;}
    if(array){array.push(t);continue;}
    if(t.kind!=='word' || w.startsWith('/') || /^[+\-.\d]/.test(w)){operands.push(t);continue;}
    if(w==='Tf')font=operands.at(-2)?.word||'';
    if(w==='q')stack.push(font);
    if(w==='Q')font=stack.pop()||'';
    if(w==='Tj' && operands.length===1)spaces(operands[0],false);
    if(w==='TJ' && operands.length===1 && Array.isArray(operands[0])){
      const items=operands[0];
      let textSeen=false;
      for(let i=0;i<items.length;i++){
        const item=items[i];
        if(item.kind!=='word'){spaces(item,true);textSeen ||= item.end-item.start>2;}
        else if(textSeen && Number(item.word)<=-1000 && i+1<items.length){
          edits.push([item.start,insertArray]);textSeen=false;
        }
      }
    }
    operands=[];
  }
  if(!edits.length || array || dictDepth)return null;
  const out=new Uint8Array(bytes.length+edits.reduce((n,[,s])=>n+s.length,0));
  let from=0,to=0;
  for(const [end,add] of edits){
    out.set(bytes.subarray(from,end),to);to+=end-from;out.set(add,to);to+=add.length;from=end;
  }
  out.set(bytes.subarray(from),to);return out;
}

export function splitPageTextColumns(doc,page,pdf){
  const name=pdf.PDFName.of, contents=page.node.Contents();
  if(!contents)return false;
  const refs=contents instanceof pdf.PDFArray ? contents.asArray().slice() : [page.node.get(name('Contents'))];
  const fonts=page.node.Resources()?.lookupMaybe(name('Font'),pdf.PDFDict), checked=new Map();
  function simpleSpaceFont(key){
    if(!checked.has(key)){
      const font=key && fonts?.lookupMaybe(name(key.slice(1)),pdf.PDFDict);
      const encoding=font && font.get(name('Encoding'));
      checked.set(key,!!font && ['/Type1','/TrueType'].includes(String(font.get(name('Subtype')))) &&
        ['/WinAnsiEncoding','/MacRomanEncoding','/StandardEncoding'].includes(String(encoding)));
    }
    return checked.get(key);
  }
  let changed=false;
  for(let i=0;i<refs.length;i++){
    const stream=doc.context.lookup(refs[i]);
    if(!(stream instanceof pdf.PDFRawStream))continue;
    const decoded=pdf.decodePDFRawStream(stream).decode();
    const split=columnStream(decoded,simpleSpaceFont);
    if(!split)continue;
    refs[i]=doc.context.register(doc.context.flateStream(split));changed=true;
  }
  if(changed)page.node.set(name('Contents'),doc.context.obj(refs));
  return changed;
}
