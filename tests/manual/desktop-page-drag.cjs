const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {PDFDocument}=require('pdf-lib');
const path=require('node:path');
const origin='http://127.0.0.1:9873';
const html=fs.readFileSync('windows/PdfEditor.Preview/WebApp/view.html','utf8')
 .replace('mountEditorControllers();',()=>`window.qa={
 ready:()=>editorStore.activeDocument?.fitDone,
 select(indexes){editorStore.selectedPages=new Set(indexes);refreshThumbSelection()},
 undo,redo,
 count:()=>editorStore.pages.length,
 async labels(){
   return Promise.all(editorStore.pages.map(async p=>{
     const page=await sources.get(p.src).doc.getPage(p.idx+1);
     return (await page.getTextContent()).items.map(i=>i.str).join('');
   }));
 },
 details:()=>editorStore.pages.map(p=>[p.rot,p.texts[0]?.text]),
 edit(){const p=editorStore.pages[1]; p.rot=90;p.texts.push({type:'text',text:'Edited',fx:.15,fy:.1,fw:.26,fh:.1,size:12,color:'#000000'})},
 start(k){
   const data=window.payload=new DataTransfer();
   const tile=document.querySelector('.thumb[data-k="'+k+'"]');
   window.signal=null;
   tile.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:data}));
   return {token:data.getData('text/plain'),signal:window.signal};
 },
 end(){
   window.dispatchEvent(new DragEvent('dragend',{dataTransfer:window.payload}));
 },
 drop({token,signal,index,ctrl=false,local=false}){
   const data=local?window.payload:new DataTransfer();
   if(!local){
     window.hostDispatch({cmd:'thumbnail-drag',id:signal.id});
     data.setData('text/plain',token);
   }
   const tile=document.querySelector('.thumb[data-k="'+index+'"]');
   tile.scrollIntoView({block:'center'});
   const r=tile.getBoundingClientRect();
   let actual;
   Object.defineProperty(data,'dropEffect',{set:v=>actual=v,get:()=>actual});
   const args={clientX:r.x+4,clientY:r.y+4,dataTransfer:data,ctrlKey:ctrl,bubbles:true,cancelable:true};
   const over=new DragEvent('dragover',args);
   tile.dispatchEvent(over);
   const line=!!document.querySelector('.thumbInsertion');
   const effect=over.defaultPrevented?actual:'none';
   tile.dispatchEvent(new DragEvent('drop',args));
   return [line,effect,!!document.querySelector('.thumbInsertion')];
 }
};mountEditorControllers();`);
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{

 const ctx=await browser.newContext({viewport:{width:1280,height:960},bypassCSP:true});
 await ctx.addInitScript(()=>{
   localStorage.setItem('pdfEditor.tutorialSeen','1');localStorage.setItem('pdfEditor.startupMode','blank');
   const handlers=[];
   window.hostDispatch=msg=>handlers.forEach(h=>h({data:msg}));
   Object.defineProperty(window.chrome,'webview',{value:{
     addEventListener(t,h){if(t==='message')handlers.push(h)},removeEventListener(){},
     postMessage(m){
       if(m.type==='view-ready')queueMicrotask(()=>hostDispatch({cmd:'dismiss-boot-splash'}));
       if(m.type==='thumbnail-drag-start')window.signal=m;
     }
   }});
 });
 const errors=[];
 async function open(label,count){
   const doc=await PDFDocument.create();
   for(let i=0;i<count;i++)doc.addPage([440+i*10,630]).drawText(label+i,{x:24,y:580,size:14});
   const page=await ctx.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>{errors.push(e.message);console.warn(e.message)});
 page.on('console',m=>{if(['error','warning'].includes(m.type())&&!/^(Failed to load resource|Canvas2D)/.test(m.text()))console.warn(m.text().slice(0,150))});
 await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/grid')return route.fulfill({contentType:'text/html',body:html});
    const key=decodeURIComponent(url.pathname).replace(/^\//,'');
    for(const root of ['windows/PdfEditor.Preview/WebApp/assets','assets']){
      const file=path.resolve(root,key.replace(/^assets\//,''));
      if(file.startsWith(path.resolve(root)+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())return route.fulfill({path:file});
    }
    return route.fulfill({status:404,body:''});
 });

   await page.goto(origin+'/grid?tab='+label.repeat(32));
   await page.locator('#appBootSplash').waitFor({state:'hidden'});
   await page.locator('#fileInput').setInputFiles({name:label+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
   await page.waitForFunction(()=>window.qa?.ready()&&document.querySelector('#pg0')?.dataset.rendered);
   return page;
 }
 const a=await open('a',4),b=await open('b',2);
 const labels=p=>p.evaluate(()=>qa.labels());
 const counts=async(x,y)=>Promise.all([[a,x],[b,y]].map(([p,n])=>p.waitForFunction(count=>qa.count()===count,n)));
 async function start(indices){
   const drag=await a.evaluate(i=>{qa.select(i);return qa.start(i[0])},indices);
   assert.ok(drag.signal,JSON.stringify(drag));
   assert.equal(drag.token,'anfyPDF:pages:'+drag.signal.id);
   return drag;
 }
 await a.evaluate(()=>qa.edit());
 const original=['a0','a1','a2','a3'];
 let drag=await start([3,1]);
 assert.deepEqual(await b.evaluate(v=>qa.drop(v),{...drag,index:1}),[true,'copy',false]);
 await a.evaluate(()=>qa.end());
 await counts(4,4);
 assert.deepEqual(await labels(a),original);
 assert.deepEqual(await labels(b),['b0','a1','a3','b1']);
 assert.deepEqual(await b.evaluate(()=>qa.details()[1]),[90,'Edited']);
 console.log('Non-contiguous copy with edits, order, insertion line OK');
 await b.evaluate(()=>qa.undo());
 await counts(4,2);
 assert.deepEqual(await labels(b),['b0','b1']);
 await b.evaluate(()=>qa.redo());
 await counts(4,4);
 console.log('Destination undo and redo OK');
 drag=await start([0]);
 await a.evaluate(()=>qa.end());
 await b.evaluate(id=>hostDispatch({cmd:'thumbnail-tab-drop',id}),drag.signal.id);
 await counts(4,5);
 assert.deepEqual(await labels(b),['b0','a1','a3','b1','a0']);
 drag=await start([3,2,0,1]);
 assert.deepEqual(await b.evaluate(v=>qa.drop(v),{...drag,index:0}),[true,'copy',false]);
 await a.evaluate(()=>qa.end());
 await counts(4,9);
 assert.deepEqual(await labels(b),[...original,'b0','a1','a3','b1','a0']);
 drag=await start([1]);
 assert.deepEqual(await b.evaluate(v=>qa.drop(v),{...drag,index:0,ctrl:true}),[true,'copy',false]);
 await a.evaluate(()=>qa.end());
 await counts(4,10);
 assert.deepEqual((await labels(b)).slice(0,2),['a1','a0']);
 assert.deepEqual(await labels(a),original);
 console.log('Append via tab, all pages, Ctrl copy, original intact OK');
 const c=await open('c',1);
 drag=await c.evaluate(()=>qa.start(0));
 assert.deepEqual(await b.evaluate(v=>qa.drop(v),{...drag,index:0}),[true,'copy',false]);
 await c.evaluate(()=>qa.end());
 await counts(4,11);
 assert.deepEqual(await labels(c),['c0']);
 assert.equal((await labels(b))[0],'c0');
 console.log('Single-page document OK');
 drag=await start([1]);
 assert.deepEqual(await a.evaluate(v=>qa.drop(v),{...drag,index:0,local:true}),[true,'move',false]);
 await a.evaluate(()=>qa.end());
 assert.deepEqual(await labels(a),['a1','a0','a2','a3']);
 assert.deepEqual(errors,[]);
 console.log('Local reorder OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
