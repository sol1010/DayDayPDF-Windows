const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const pdfLib = require('../../node_modules/pdf-lib');
const { PDFDocument } = pdfLib;
const repo = path.resolve(__dirname, '../..');
const output = path.resolve(repo, '../output/multi-page-print-qa');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const relative = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1);
  for (const root of [path.join(repo, 'windows/PdfEditor.Preview/WebApp'), repo]) {
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    if (relative === 'view.html') {
      const html = fs.readFileSync(file, 'utf8').replace('async function prepare({ first, last }, signal) {', 'async function prepare({ first, last }, signal) { window.testTimeline.push(["prepare",first,last]);').replace('mountEditorControllers();', 'window.__multiPrint={resizeAll(){editorStore.pages.forEach(p=>{p.resize=[400,650];p.rot=90;p.crop=[.1,.05,.8,.9];});rebuildAll();}};mountEditorControllers();');
      res.end(html);
    } else fs.createReadStream(file).pipe(res); return;
  }
  res.writeHead(404); res.end();
});
(async () => {
 fs.mkdirSync(output,{recursive:true});
 const pdf=await PDFDocument.create();let n=123456789;const pixels=new Uint8Array(512*512*3);
 for(let i=0;i<pixels.length;i++){n^=n<<13;n^=n>>>17;n^=n<<5;pixels[i]=n&255;}
 const image=pdf.context.register(pdf.context.flateStream(pixels,{Type:'XObject',Subtype:'Image',Width:512,Height:512,ColorSpace:'DeviceRGB',BitsPerComponent:8}));
 for(let i=0;i<30;i++){const p=pdf.addPage([2384,1684]),name=p.node.newXObject('SharedDrawing',image);p.pushOperators(pdfLib.pushGraphicsState(),pdfLib.concatTransformationMatrix(700,0,0,700,100,100),pdfLib.drawObject(name),pdfLib.popGraphicsState());p.drawText('DRAWING PAGE '+(i+1),{x:400,y:1000,size:32});}
 const field=pdf.getForm().createTextField('Inspection');
 field.setText('PRINT FIELD');field.addToPage(pdf.getPage(0),{x:100,y:400,width:220,height:30});
 const hidden=pdf.getForm().createTextField('Internal');
 hidden.setText('HIDDEN FIELD');hidden.addToPage(pdf.getPage(0),{x:100,y:300,width:220,height:30,hidden:true});
 const font=await pdf.embedFont(pdfLib.StandardFonts.Helvetica);
 const mark=pdf.context.formXObject([pdfLib.beginText(),pdfLib.setFontAndSize('F1',12),pdfLib.showText(font.encodeText('PRINT STAMP')),pdfLib.endText()],
   {BBox:[0,0,140,20],Resources:{Font:{F1:font.ref}}});
 pdf.getPage(29).node.addAnnot(pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Stamp',Rect:[150,150,290,170],F:4,AP:{N:pdf.context.register(mark)}})));
 const bytes=Buffer.from(await pdf.save());
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(60000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   localStorage.setItem('pdfEditor.startupMode','blank');localStorage.setItem('pdfEditor.tutorialSeen','1');
   const handlers=new Map(),buffers=new Map();window.testMessages=[];window.testOutputs=[];window.testTimeline=[];
   window.testDispatch=(name,event)=>(handlers.get(name)||[]).forEach(fn=>fn(event));
   const reply=data=>queueMicrotask(()=>testDispatch('message',{data}));
   Object.defineProperty(window.chrome,'webview',{value:{
    addEventListener(name,fn){if(!handlers.has(name))handlers.set(name,[]);handlers.get(name).push(fn);},removeEventListener(){},releaseBuffer(){},
    postMessage(message){testMessages.push(message);
     if(message.type==='view-ready')reply({cmd:'dismiss-boot-splash'});
     if(message.type==='output-resources')reply({cmd:'output-result',requestId:message.requestId,ok:true});
     if(message.type==='output-printers')reply({cmd:'output-result',requestId:message.requestId,ok:true,printers:window.qaPrinters||[{name:'QA PDF',isDefault:true,isPdf:true},{name:'QA physical sink',isPdf:false}]});
     if(message.type==='output-sheet')reply({cmd:'output-result',requestId:message.requestId,ok:true,sheet:{width:message.width,height:message.height,x:12,top:12,usableWidth:message.width-24,usableHeight:message.height-24}});
     if(message.type==='output-put'){
      if(message.size>512*1024*1024)throw Error('Native transfer limit exceeded');
      const buffer=new ArrayBuffer(message.size);buffers.set(message.requestId,{buffer,options:message});
      queueMicrotask(()=>testDispatch('sharedbufferreceived',{additionalData:{cmd:'output-buffer',requestId:message.requestId},getBuffer:()=>buffer}));
     }
     if(message.type==='output-put-done'){
      const item=buffers.get(message.requestId);buffers.delete(message.requestId);testOutputs.push({bytes:new Uint8Array(item.buffer),options:item.options});
      const ack=()=>{testTimeline.push(['ack',item.options.pageCount]);reply({cmd:'output-result',requestId:message.requestId,ok:true});};
      if(item.options.printer==='QA physical sink')setTimeout(ack,150);else ack();
     }
    }
   }});
  });
  await page.goto('http://127.0.0.1:'+server.address().port+'/view.html?tab=multi-page-print-qa');
  await page.waitForFunction(()=>testMessages.some(m=>m.type==='view-ready'));
  await page.locator('#appBootSplash').waitFor({state:'hidden'});
  await page.evaluate(bytes=>{const buffer=new Uint8Array(bytes).buffer;testDispatch('sharedbufferreceived',{additionalData:{cmd:'open-document',name:'30-page drawing.pdf',docPath:null,requestId:'open'},getBuffer:()=>buffer});},Array.from(bytes));
  await page.waitForFunction(()=>testMessages.some(m=>m.type==='document-ready'&&m.ok));
  const results=[];
  for(const [index,printer,copies] of [[0,'QA PDF','2'],[1,'QA physical sink','1']]){
   if(index===1)await page.evaluate(()=>__multiPrint.resizeAll());
   await page.keyboard.press('Control+p');await page.waitForFunction(()=>document.querySelector('#prPrinter option[value="QA PDF"]'));
   await page.locator('#prPrinter').selectOption(printer);await page.locator('#prCopies').fill(copies);
   await page.locator('#prPaper').selectOption('a3');await page.locator('#prOrient').selectOption('landscape');await page.locator('#prMode').selectOption('pdf');await page.locator('#prColor').selectOption('color');
   await page.locator('#prOk').click();
   await page.waitForFunction(index=>testMessages.filter(m=>m.type==='output-resources'&&m.action==='end').length>index,index);
   const parts=await page.evaluate(index=>testOutputs.slice(index).map(p=>({bytes:Array.from(p.bytes),options:p.options})),index);
   assert.deepEqual(parts.map(p=>p.options.pageCount), index===0?[30]:[1,8,8,8,5]);
   if(index===1){
    assert.equal(new Set(parts.map(p=>p.options.streamId)).size,1);
    assert.match(parts[0].options.streamId,/^[a-f0-9-]{36}$/i);
    assert.deepEqual(parts.map(p=>p.options.streamFirst),[1,2,10,18,26]);
    const timeline=await page.evaluate(()=>testTimeline);
    const prepared=timeline.findIndex(e=>e[0]==='prepare'&&e[1]===2);
    const ack=timeline.findIndex(e=>e[0]==='ack'&&e[1]===1);
    assert.ok(prepared>=0&&prepared<ack,JSON.stringify(timeline));
   }
   const result=parts[0];
   let data=new Uint8Array(result.bytes),doc=await PDFDocument.load(data);
   if(parts.length>1){
    doc=await PDFDocument.create();
    for(const part of parts){
     const batch=await PDFDocument.load(new Uint8Array(part.bytes));
     assert.equal(batch.getPageCount(),part.options.pageCount);
     assert.equal(part.options.printer,printer);
     for(const p of await doc.copyPages(batch,batch.getPageIndices()))doc.addPage(p);
    }
    data=await doc.save();
   }
   const images=doc.context.enumerateIndirectObjects().filter(([,v])=>v instanceof pdfLib.PDFRawStream&&v.dict.get(pdfLib.PDFName.of('Subtype'))===pdfLib.PDFName.of('Image')).length;
   assert.equal(doc.getPageCount(),index===0?60:30);assert.equal(images,parts.length);assert.ok(parts.every(p=>p.bytes.length<bytes.length*1.2));
   assert.equal(result.options.copies,1);assert.equal(result.options.printer,printer);
   const textPages=await page.evaluate(async bytes=>{
    const pdfjs=await import('/assets/pdfjs/6.2.108/legacy/build/pdf.min.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/assets/pdfjs/6.2.108/legacy/build/pdf.worker.min.mjs';
    const doc=await pdfjs.getDocument({data:new Uint8Array(bytes)}).promise;
    try {const indexes=doc.numPages===60?[1,30,31,60]:[1,30];return await Promise.all((doc.numPages===30?Array.from({length:30},(_,i)=>i+1):indexes).map(async n=>({page:n,text:(await (await doc.getPage(n)).getTextContent()).items.map(i=>i.str).join(' ')})));}finally{await doc.loadingTask.destroy();}
   },Array.from(data));
   for(const item of textPages)assert.ok(item.text.includes('DRAWING PAGE '+((item.page-1)%30+1)),JSON.stringify(item));
   if(index===0)for(const item of textPages.filter(p=>p.page===1||p.page===31))
     assert.ok(item.text.includes('PRINT FIELD'),'Printable form disappeared on page '+item.page);
   if(index===0){
     assert.ok(textPages.every(p=>!p.text.includes('HIDDEN FIELD')));
     assert.ok(textPages.filter(p=>p.page===30||p.page===60).every(p=>p.text.includes('PRINT STAMP')));
   }
   fs.writeFileSync(path.join(output,'print-'+index+'.pdf'),data);
   results.push({printer,originalBytes:bytes.length,printBytes:data.length,pages:doc.getPageCount(),batches:parts.map(p=>p.options.pageCount),images});
  }
  await page.keyboard.press('Control+p');
  await page.waitForFunction(()=>!document.querySelector('#prPrinter').disabled);
  await page.locator('#prPrinter').selectOption('QA physical sink');
  await page.locator('#prMode').selectOption('image');
  await page.locator('#prRange').selectOption('custom');
  await page.locator('#prCustom').fill('2-4');
  await page.locator('#prCopies').fill('2');
  await page.locator('#prDuplex').selectOption('long');
  await page.locator('#prPaper').selectOption('auto');
  const before = await page.evaluate(()=>testOutputs.length);
  await page.locator('#prOk').click();
  await page.waitForFunction(()=>testMessages.filter(m=>m.type==='output-resources'&&m.action==='end').length===3,null,{timeout:90000});
  const imageJob = await page.evaluate(n=>testOutputs.slice(n).map(p=>p.options),before);
  assert.deepEqual(imageJob.map(p=>[p.streamFirst,p.pageCount]),[[1,2],[3,1],[4,3]]);
  assert.equal(new Set(imageJob.map(p=>p.streamId)).size,1);
  assert.ok(imageJob.every(p=>p.copies===2&&p.duplex==='long'&&p.pagesPerCopy===3&&p.paper==='auto'));
  await page.evaluate(()=>{window.qaPrinters=[{name:'QA PDF',isDefault:true,isPdf:true}];});
  await page.keyboard.press('Control+p');
  await page.waitForFunction(()=>!document.querySelector('#prPrinter').disabled);
  assert.equal(await page.locator('#prPrinter').inputValue(),'');
  assert.ok(await page.locator('#prOk').isDisabled());
  await page.locator('#prCancel').click();
  await page.evaluate(()=>{window.qaPrinters.push({name:'QA PHYSICAL SINK',isPdf:false});});
  await page.keyboard.press('Control+p');
  await page.waitForFunction(()=>!document.querySelector('#prPrinter').disabled);
  assert.equal(await page.locator('#prPrinter').inputValue(),'QA PHYSICAL SINK');
  assert.ok(await page.locator('#prOk').isEnabled());
  await page.locator('#prCancel').click();
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
  await page.screenshot({path:path.join(output,'30-pages-pc.png')});
  console.log('PASS 30-page desktop print UI: 60 collated PDF pages, 30 resized physical-printer pages, one physical stream, overlapping preparation, and two duplex image-mode copies in one stream.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
