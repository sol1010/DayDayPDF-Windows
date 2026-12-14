const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {PDFDocument}=require('pdf-lib');
const path=require('node:path');
const origin='http://127.0.0.1:9873';
const html=fs.readFileSync('windows/PdfEditor.Preview/WebApp/view.html','utf8')
 .replace('mountEditorControllers();',()=>`window.qa={
 ready:()=>editorStore.activeDocument?.fitDone,
 async paste(type){
   const page=editorStore.pages[0],wrap=document.querySelector('#pg0');
   const selection={fx:170.35/442,fy:454.13/640,fw:54.73/442,fh:46.82/640};
   const obj={type:'img',...selection};
   page.texts=[];
   if(type==='png'){
     const {fx,fy,fw,fh}=selection;
     obj.data=(await renderPageRegion(page,fx,fy,fw,fh,16)).toDataURL();
   }else{
     const clip=await freezeRegion(page,selection),id=++srcSeq;
     sources.set(id,{bytes:clip.bytes,doc:clip.doc,loading:clip.loading,visibleSize:[clip.width,clip.height]});
     Object.assign(obj,{data:clip.preview,clipSrc:id,clipIdx:0,clipBox:[0,0,clip.width,clip.height],clipRotation:0,clipOpaque:true,clipFragment:true});
   }
   page.texts=[obj]; positionMarks(wrap,page);
   return await displayPainter.usesNative(page);
 },
 zoom(z){
   setZoom(z);
   document.querySelector('#pg0 .obj').scrollIntoView({block:'center',inline:'center'});
   pageRenderer.finishZoom();
 },
 bounds(){
   const w=document.querySelector('#pg0'), b=w.getBoundingClientRect();
   return {left:b.left,top:b.top,w:b.width,h:b.height};
 }
};mountEditorControllers();`);
(async()=>{
 const doc=await PDFDocument.create(),p=doc.addPage([442,640]);
 p.drawLine({start:{x:184.88,y:0},end:{x:184.88,y:640},thickness:.75});
 p.drawLine({start:{x:0,y:640-471.67},end:{x:442,y:640-471.67},thickness:.75});
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
 for(const dpr of [1.25,1.5]){
 const ctx=await browser.newContext({viewport:{width:1298,height:900},deviceScaleFactor:dpr,bypassCSP:true});
 await ctx.addInitScript(()=>{localStorage.setItem('pdfEditor.tutorialSeen','1');localStorage.setItem('pdfEditor.startupMode','blank');
 const handlers=[];Object.defineProperty(window.chrome,'webview',{value:{addEventListener(t,h){if(t==='message')handlers.push(h)},removeEventListener(){},postMessage(m){if(m.type==='view-ready')queueMicrotask(()=>handlers.forEach(h=>h({data:{cmd:'dismiss-boot-splash'}})))}}});});
 const page=await ctx.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.warn(e.message)});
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
 await page.goto(origin+'/grid');
 await page.locator('#appBootSplash').waitFor({state:'hidden'});
 await page.locator('#fileInput').setInputFiles({name:'grid.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
 await page.waitForFunction(()=>window.qa?.ready()&&document.querySelector('#pg0')?.dataset.rendered);
 for(const type of ['region','png']){
 assert.ok(await page.evaluate(t=>qa.paste(t),type),'PDFium test assets missing');
 console.log('type',type,'dpr',dpr);
 const results=[];
 for(const z of [1.75,3.47,4.23,6.31,7.21,8.67,10.32,5.28,3.47,1.75]){
   await page.evaluate(z=>qa.zoom(z),z);
   await page.waitForFunction(t=>{const w=document.querySelector('#pg0');return w.dataset.rendered&&!w._task&&(t==='png'||w.querySelector('foreignObject canvas')?.width>2)},type);
   await page.waitForTimeout(140);
   const b=await page.evaluate(()=>qa.bounds());
   const cx=b.left+184.88*b.w/442,cy=b.top+471.67*b.h/640;
   const clip={x:Math.floor(cx-25*z),y:Math.floor(cy-27*z),width:Math.ceil(37*z),height:Math.ceil(38*z)};
   const png=await page.screenshot({clip});
   const result=await page.evaluate(async({data,x,y,d,z})=>{
     const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();
     const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
     const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(img,0,0);
     function center(horizontal,pos){
       const target=horizontal?y:x, radius=Math.max(4,Math.round(z*3.9*d));
       const start=Math.floor(target)-radius, n=radius*2+1;
       const pixels=horizontal?g.getImageData(Math.round(x+pos*z*d),start,1,n):g.getImageData(start,Math.round(y+pos*z*d),n,1);
       let sum=0,mass=0;
       for(let k=0;k<n;k++){const ink=1-pixels.data[k*4]/255;sum+=(start+k+.5)*ink;mass+=ink;}
       if(mass<.1)throw Error('missing line');
       return sum/mass-target;
     }
     const vx=center(false,-22),ix=center(false,-11),hy=center(true,-20),iy=center(true,-8);
     return [ix-vx,iy-hy];
   },{data:png.toString('base64'),x:(cx-clip.x)*dpr,y:(cy-clip.y)*dpr,d:dpr,z});
   const error=Math.max(...result.map(Math.abs));
   assert.ok(error<.3, type+' '+dpr+'x at '+z+': '+result.join(', '));
   results.push(error);
 }
 console.log('PASS max line offset in device pixels', Math.max(...results));
 }
 assert.deepEqual(errors,[]);await ctx.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
