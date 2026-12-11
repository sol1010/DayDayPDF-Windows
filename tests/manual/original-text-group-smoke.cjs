const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const libPDF = require('pdf-lib'), { PDFDocument, degrees } = libPDF;
const fontkit = require('@pdf-lib/fontkit');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname,'../..'), web = path.join(root,'windows/PdfEditor.Preview/WebApp');
const html = fs.readFileSync(path.join(web,'view.html'),'utf8').replace('mountEditorControllers();',
  'window.groupCheck={cover:(data)=>addObjAndSelect(0,{type:"img",data,fx:.08,fy:.25,fw:.68,fh:.3}),selection:()=>origSels.map(o=>[o.type,o.isA]),save:()=>buildPdf(editorStore.pages.map(clonePage)),ready:()=>editorStore.activeDocument?.fitDone,strings:async k=>(await (await sources.get(editorStore.pages[k].src).doc.getPage(editorStore.pages[k].idx+1)).getTextContent()).items.map(i=>i.str).join("")}; mountEditorControllers();');
const mime = {'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.css':'text/css','.ttf':'font/ttf'};
const server = http.createServer((req,res)=>{
  const name = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if (name === '/') {res.setHeader('Content-Type','text/html;charset=utf-8'); return res.end(html);}
  const file = [web,root].map(base=>[base,path.resolve(base,'.'+name)])
    .find(([base,p])=>p.startsWith(path.join(base,'assets')+path.sep) && fs.existsSync(p) && fs.statSync(p).isFile())?.[1];
  if (!file) {res.writeHead(404); return res.end();}
  res.setHeader('Content-Type',mime[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

async function run() {
  const doc = await PDFDocument.create(), sheet = doc.addPage([400,320]);
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(path.join(root,'assets/windows-vendor/fonts/SpoqaHanSansRegular.ttf')),{subset:false});
  function row(text,x,y,angle=0) {
    for (const char of text) {
      sheet.drawText(char,{x,y,size:12,font,rotate:degrees(angle)});
      const w=font.widthOfTextAtSize(char,12);
      x+=w*Math.cos(angle*Math.PI/180); y+=w*Math.sin(angle*Math.PI/180);
    }
  }
  row('검사결과',40,240); row('합격',89,240);
  sheet.drawRectangle({x:88.5,y:225,width:70,height:35,borderWidth:.5});
  row('첫째줄',40,175); row('둘째줄',40,153);
  row('세로글',230,140,90);
  doc.addPage([400,320]).drawText('다른쪽',{x:40,y:100,size:12,font});
  const metricFont=await doc.embedFont(libPDF.StandardFonts.Helvetica);
 const metricRef=sheet.node.newFontDictionary('Metric',metricFont.ref);
 sheet.pushOperators(libPDF.beginText(),libPDF.setFontAndSize(metricRef,14),libPDF.setCharacterSpacing(1.5),libPDF.setTextMatrix(1,0,0,1,45,65),libPDF.showText(metricFont.encodeText('HHHH')),libPDF.endText());
  const initial=Buffer.from(await doc.save());
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    const context=await browser.newContext({viewport:{width:1200,height:820},bypassCSP:true});
    await context.addInitScript(()=>{
      localStorage.setItem('pdfEditor.tutorialSeen','1'); localStorage.setItem('pdfEditor.startupMode','blank');
      const handlers=[]; Object.defineProperty(window.chrome,'webview',{value:{
        addEventListener(t,h){if(t==='message') handlers.push(h);},removeEventListener(){},postMessage(m){
          if(m.type==='view-ready') queueMicrotask(()=>handlers.forEach(h=>h({data:{cmd:'dismiss-boot-splash'}})));
        }}});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>console.error(e.message));
    async function open(bytes,name) {
      await page.goto('http://127.0.0.1:'+server.address().port+'/');
      await page.locator('#appBootSplash').waitFor({state:'hidden'});
      await page.locator('#fileInput').setInputFiles({name,mimeType:'application/pdf',buffer:bytes});
      await page.waitForFunction(()=>groupCheck.ready()&&document.querySelector('#pg0')?.dataset.rendered);
      await page.locator('#btnOrig').click();
      await page.locator('#pg0 .origGhost').first().waitFor({state:'attached'});
    }
    async function point(x,y) {
      const r=await page.locator('#pg0').boundingBox();
      return [r.x+x*r.width/400,r.y+(320-y)*r.height/320];
    }
    async function dbl(x,y) {await page.mouse.dblclick(...await point(x,y));}
    const field=page.locator('#pg0 .inlineLineEditor textarea');
    async function expectValue(s) {await field.waitFor(); assert.equal((await field.inputValue()).trimEnd(),s);}
    async function apply(value) {
      await field.fill(value);
      await field.press('Control+Enter');
      await page.waitForFunction(()=>!document.querySelector('.inlineLineEditor') || !document.querySelector('.inlineLineStatus').hidden);
      assert.equal(await page.locator('.inlineLineStatus:not([hidden])').allTextContents().then(a=>a.join('')),'');
    }
    async function content(k) {return (await page.evaluate(k=>groupCheck.strings(k),k)).replace(/\s/g,'');}


    const numeric=await PDFDocument.create(), numberPage=numeric.addPage([400,320]), ctx=numeric.context;
    const alphabet='0123456789, ()/', widths=Array.from(alphabet,ch=>ch===' '?300:600), procs={}, mapping=[];
    for(const [i,ch] of Array.from(alphabet).entries()){
      const name='number'+i, width=widths[i];
      const path=ch===' '?'':(70+i*12)+' 0 85 700 re f';
      procs[name]=ctx.register(ctx.flateStream(width+' 0 0 0 600 700 d1 '+path));
      mapping.push('<'+(65+i).toString(16)+'> <'+ch.codePointAt(0).toString(16).padStart(4,'0')+'>');
    }
    const cmap='begincmap 1 begincodespacerange <00> <ff> endcodespacerange '+mapping.length+' beginbfchar '+mapping.join(' ')+' endbfchar endcmap';
    const type3=ctx.register(ctx.obj({Type:'Font',Subtype:'Type3',FontBBox:[0,0,600,700],FontMatrix:[.001,0,0,.001,0,0],CharProcs:procs,
      Encoding:{Type:'Encoding',Differences:[65,...Object.keys(procs)]},FirstChar:65,LastChar:64+alphabet.length,Widths:widths,Resources:{},ToUnicode:ctx.register(ctx.flateStream(cmap))}));
    const resource=numberPage.node.newFontDictionary('Digits',type3);
    const nums='(25, 32, 40, 50, 65, 80, 100, 125, 150, 200, 250)';
    const hex=str=>libPDF.PDFHexString.of(Array.from(str,ch=>(65+alphabet.indexOf(ch)).toString(16)).join(''));
    for(const y of [220,140])numberPage.pushOperators(libPDF.beginText(),libPDF.setFontAndSize(resource,10),libPDF.setTextMatrix(1,0,0,1,18,y),libPDF.showText(hex(nums)),libPDF.endText());
    for(const [i,ch] of Array.from('175').entries())numberPage.pushOperators(libPDF.beginText(),libPDF.setFontAndSize(resource,10),libPDF.setTextMatrix(1,0,0,1,18+6*i,80),libPDF.showText(hex(ch)),libPDF.endText());
    const originalNumbers=Buffer.from(await numeric.save());
    await open(originalNumbers,'numeric-font.pdf');await page.keyboard.press('Control+e');
    await dbl(19,84);await expectValue('175');await field.press('Escape');
    await dbl(19,224);await expectValue(nums);
    const revised=nums.replace('100, 125','190, 125');
    await field.fill(revised);await page.locator('.inlinePdfPreview canvas').waitFor();
    assert.equal(await field.evaluate(e=>getComputedStyle(e).webkitTextFillColor),'rgba(0, 0, 0, 0)');
    await apply(revised);
    const editedNumbers=Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
    const difference=await page.evaluate(async([initial,edited])=>{
      const lib=await import('/assets/pdfjs/6.2.108/legacy/build/pdf.min.mjs');
      async function pixels(bytes){
        const load=lib.getDocument({data:new Uint8Array(bytes)});
        try{
          const pg=await (await load.promise).getPage(1),vp=pg.getViewport({scale:3}),cv=document.createElement('canvas');
          cv.width=vp.width;cv.height=vp.height;const ctx=cv.getContext('2d');
          await pg.render({canvasContext:ctx,viewport:vp}).promise;
          return ctx.getImageData(0,0,cv.width,cv.height).data;
        }finally{await load.destroy();}
      }
      const a=await pixels(initial),b=await pixels(edited);let left=1200,right=0,top=960,bottom=0;
      for(let i=0;i<a.length;i+=4)if(a[i]!==b[i]){
        const x=i/4%1200,y=Math.floor(i/4/1200);left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
      return [left,right,top,bottom];
    },[Array.from(originalNumbers),Array.from(editedNumbers)]);
    assert.ok(difference[1]>=difference[0] && difference[1]-difference[0]<18 && difference[2]>=278 && difference[3]<301,JSON.stringify(difference));
    await open(editedNumbers,'numeric-reopened.pdf');
    await dbl(19,224);await expectValue(revised);await field.press('Escape');
    await dbl(19,144);await expectValue(nums);await field.press('Escape');
    await dbl(19,224);await field.fill(revised+'한');await field.press('Control+Enter');
    const warning=page.locator('.inlineLineStatus:not([hidden])');await warning.waitFor();
    assert.equal(await warning.evaluate(e=>e.parentElement===document.body && getComputedStyle(e).position==='fixed'),true);
    assert.equal(await field.inputValue(),revised+'한');await field.press('Escape');
    assert.equal(await page.locator('.inlineLineStatus').count(),0);
    console.log('PASS unnamed Type3 font with custom numeric codes, independent row, save/reopen, unsupported input retained');

    const table=await PDFDocument.create(), grid=table.addPage([400,320]);
    table.registerFontkit(fontkit);
    const cellFont=await table.embedFont(fs.readFileSync(path.join(root,'assets/windows-vendor/fonts/SpoqaHanSansRegular.ttf')),{subset:false});
    const cells=['총 물량','기 검사 물량','금회 검사 물량','검사 물량 누계'];
    const cellsX=[], parts=table.context.obj([]);let cellX=18;
    for(const label of cells){
      cellsX.push(cellX);
      if(parts.size())parts.push(libPDF.PDFNumber.of(-3100));
      parts.push(cellFont.encodeText(label));
      cellX+=cellFont.widthOfTextAtSize(label,10)+31;
    }
    function showRow(fontKey,y,op){
      grid.pushOperators(libPDF.beginText(),libPDF.setFontAndSize(fontKey,10),libPDF.setTextMatrix(1,0,0,1,18,y),op,libPDF.endText());
    }
    showRow(grid.node.newFontDictionary('Header',cellFont.ref),220,libPDF.PDFOperator.of('TJ',[parts]));
    const latin=await table.embedFont(libPDF.StandardFonts.Helvetica),latinKey=grid.node.newFontDictionary('Latin',latin.ref);
    const padded='ONE          NEXT CELL';
    showRow(latinKey,165,libPDF.PDFOperator.of('Tj',[libPDF.PDFString.of(padded)]));
    showRow(latinKey,112,libPDF.showText(latin.encodeText(padded)));
    table.addPage([400,320]).drawText('untouched',{x:22,y:200,size:12,font:latin});
    await open(Buffer.from(await table.save()),'columns.pdf');await page.keyboard.press('Control+e');
    for(let i=0;i<cells.length;i++){
      await dbl(cellsX[i]+3,224);await expectValue(cells[i]);await field.press('Escape');
    }
    await page.mouse.click(...await point(cellsX[1]-15,224));
    assert.equal(await page.locator('#pg0 .origBox').count(),0);
    const rightX=18+latin.widthOfTextAtSize('ONE          ',10)+2;
    await dbl(rightX,168);await expectValue('NEXT CELL');await field.press('Escape');
    await dbl(20,168);await expectValue('ONE');await field.press('Escape');
    await dbl(rightX,115);await expectValue('NEXT CELL');await field.press('Escape');
    await dbl(cellsX[1]+3,224);await apply('기 검사 물량5');
    const savedTable=Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
    await open(savedTable,'columns-saved.pdf');
    for(let i=0;i<cells.length;i++){
      await dbl(cellsX[i]+3,224);await expectValue(cells[i]+(i===1?'5':''));await field.press('Escape');
    }
    assert.equal(await content(1),'untouched');
    console.log('PASS separately edited distant cells in a single PDF text run, spacing, save and reopen');

    const inkDoc=await PDFDocument.create(), inkPage=inkDoc.addPage([400,320]);
    inkDoc.registerFontkit(fontkit);
    const ko=await inkDoc.embedFont(fs.readFileSync(path.join(root,'assets/windows-vendor/fonts/SpoqaHanSansRegular.ttf')),{subset:false});
    const label='지진분리장치 (5EA)';
    const black=libPDF.rgb(0,0,0), white=libPDF.rgb(1,1,1);
    inkPage.drawRectangle({x:110,y:228,width:32,height:33,color:libPDF.rgb(.85,.93,1)});
    inkPage.drawLine({start:{x:85,y:228},end:{x:155,y:260},thickness:1,color:libPDF.rgb(.75,.25,.5)});
    inkPage.drawText(label,{x:70,y:235,size:16,font:ko,color:black});
    inkPage.drawRectangle({x:50,y:133,width:245,height:40,color:libPDF.rgb(1,1,0)});
    const abc=await inkDoc.embedFont(libPDF.StandardFonts.Helvetica);
    inkPage.drawText('ABC',{x:70,y:145,size:20,font:abc,color:libPDF.rgb(0,0,1)});
    inkPage.drawText('DEF',{x:70+abc.widthOfTextAtSize('ABC',20),y:145,size:20,font:abc,color:libPDF.rgb(1,0,0)});
    inkPage.drawRectangle({x:50,y:45,width:245,height:40,color:black});
    inkPage.drawText('WHITE',{x:70,y:55,size:20,font:abc,color:white});
    await open(Buffer.from(await inkDoc.save()),'edit-colors.pdf');
    await page.keyboard.press('Control+e');
    const fieldState=()=>field.evaluate(el=>({
      ink:getComputedStyle(el).color,paper:getComputedStyle(el).backgroundColor,
      caret:el.selectionStart,end:el.selectionEnd
    }));
    for(const theme of ['dark','light']){
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await dbl(102,241);await expectValue(label);
      const state=await fieldState();
      assert.deepEqual([state.ink,state.paper],['rgb(0, 0, 0)','rgba(0, 0, 0, 0)'],theme+' '+JSON.stringify(state));
      assert.ok(state.caret>0 && state.caret<label.length && state.end===state.caret,JSON.stringify(state));
      const rect=await field.boundingBox(), clip={x:Math.ceil(rect.x+3),y:Math.ceil(rect.y+3),width:Math.floor(rect.width-6),height:Math.floor(rect.height-6)};
      const during=await page.screenshot({clip,caret:'hide'});
      await field.evaluate(el=>el.style.opacity='0');
      const originalPixels=await page.screenshot({clip,caret:'hide'});
      await field.evaluate(el=>el.style.opacity='');
      assert.deepEqual(during,originalPixels,'opening editor changed page pixels inside the outline');
      await page.keyboard.insertText('X');
      assert.equal(await field.inputValue(),label.slice(0,state.caret)+'X'+label.slice(state.caret));
      await page.locator('#pg0 .inlineTextBackdrop canvas').waitFor();
      await field.press('Control+a');assert.equal(await field.evaluate(el=>el.selectionEnd-el.selectionStart),label.length+1);
      await field.press('Escape');
    }
    await dbl(87,61);await expectValue('WHITE');
    const whiteState=await fieldState();
    assert.deepEqual([whiteState.ink,whiteState.paper],['rgb(255, 255, 255)','rgba(0, 0, 0, 0)']);
    await apply('WHITE TEXT');
    await dbl(83,151);
    const coloredLine=page.locator('.inlineRichText');await coloredLine.waitFor();
    assert.deepEqual(await coloredLine.locator('span').evaluateAll(ns=>ns.map(n=>getComputedStyle(n).color)),['rgb(0, 0, 255)','rgb(255, 0, 0)']);
    assert.equal(await coloredLine.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    assert.equal(await coloredLine.evaluate(el=>getSelection().isCollapsed && el.contains(getSelection().anchorNode)),true);
    await coloredLine.press('End');await page.keyboard.insertText('G');
    const patch=page.locator('#pg0 .inlineTextBackdrop canvas');await patch.waitFor();
    const draftPixels=await patch.evaluate(cv=>{
      const {data}=cv.getContext('2d').getImageData(0,0,cv.width,cv.height);
      const colors=new Set();
      for(let i=0;i<data.length;i+=4)colors.add(data[i]+','+data[i+1]+','+data[i+2]);
      return colors.has('255,255,0') && !colors.has('0,0,255') && !colors.has('255,0,0');
    });
    assert.equal(draftPixels,true,'backdrop must preserve paper and remove old ink');
    const cached=await patch.elementHandle();await page.keyboard.insertText('H');
    assert.equal(await patch.evaluate((current,previous)=>current===previous,cached),true);
    assert.equal(await coloredLine.locator('span').last().evaluate(node=>getComputedStyle(node).webkitTextFillColor),'rgb(255, 0, 0)');
    await cached.dispose();
    await coloredLine.press('Control+Enter');
    await coloredLine.waitFor({state:'detached'});
    const inkBytes=Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
    await open(inkBytes,'edit-colors-reopened.pdf');
    assert.ok((await content(0)).includes('WHITETEXT'));
    const inks=await page.evaluate(async bytes=>{
      const lib=await import('/assets/pdfjs/6.2.108/legacy/build/pdf.min.mjs');
      const doc=await lib.getDocument({data:new Uint8Array(bytes)}).promise;
      try{
        const sheet=await doc.getPage(1),viewport=sheet.getViewport({scale:2});
        const cv=document.createElement('canvas');cv.width=viewport.width;cv.height=viewport.height;
        const ctx=cv.getContext('2d');await sheet.render({canvasContext:ctx,viewport}).promise;
        function contains(x,y,w,h,r,g,b){
          const {data}=ctx.getImageData(2*x,2*(320-y-h),2*w,2*h);
          for(let i=0;i<data.length;i+=4)if(data[i]===r && data[i+1]===g && data[i+2]===b)return true;
          return false;
        }
        return [contains(71,145,35,18,0,0,255),contains(150,145,26,19,255,0,0),
          contains(138,55,65,18,255,255,255),contains(53,46,12,12,0,0,0)];
      }finally{await doc.loadingTask.destroy();}
    },Array.from(inkBytes));
    assert.deepEqual(inks,[true,true,true,true]);
    console.log('PASS dark/light inline PDF colors, clicked caret, mixed ink, white-on-black and saved ink pixels');
    const layers = await PDFDocument.create(), firstLayer = layers.addPage([400,320]);
    const red = libPDF.rgb(1,0,0), blue = libPDF.rgb(0,0,1), green = libPDF.rgb(0,1,0);
    firstLayer.drawRectangle({x:50,y:60,width:150,height:130,color:red});
    firstLayer.drawText('marker',{x:45,y:270,size:16});
    const layeredDoc = await PDFDocument.load(await layers.save()), top = layeredDoc.getPage(0);
    top.drawRectangle({x:140,y:90,width:130,height:110,color:blue});
    top.drawRectangle({x:105,y:135,width:100,height:100,color:green});
    await open(Buffer.from(await layeredDoc.save()),'object-order.pdf');
    async function colorsAtOverlaps(expected) {
      await page.waitForFunction(colors => {
        const wrap=document.querySelector('#pg0'), canvas=wrap?.querySelector('canvas');
        if (!canvas?.width) return false;
        const ctx=canvas.getContext('2d');
        return [115,160].every((y,i)=>{
          const pixel=ctx.getImageData(Math.floor(175*canvas.width/400),Math.floor((320-y)*canvas.height/320),1,1).data;
          return pixel[colors[i]]>230 && pixel[(colors[i]+1)%3]<25 && pixel[(colors[i]+2)%3]<25;
        });
      }, expected);
    }
    async function order(command, x, y, selectionCount=1) {
      await page.mouse.click(...await point(x,y),{button:'right'});
      assert.equal(await page.locator('#pg0 .origBox').count(),selectionCount);
      await page.locator('#objMenu [data-cmd="'+command+'"]').click();
      await page.waitForFunction(()=>!document.querySelector('#pg0 .origBox') || /실패/.test(document.querySelector('#toast')?.innerText || ''));
      assert.doesNotMatch(await page.locator('#toast').innerText(),/실패/);
    }
    await colorsAtOverlaps([2,1]);
    await page.mouse.click(...await point(75,85));
    await page.locator('#pg0 .origBox').waitFor();
    await order('front',75,85);
    await colorsAtOverlaps([0,0]);
    const frontSave=Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
    await open(frontSave,'object-front-saved.pdf');
    await colorsAtOverlaps([0,0]);
    await page.mouse.click(...await point(75,85));
    await page.locator('#pg0 .origBox').waitFor();
    await order('back',75,85);
    await colorsAtOverlaps([2,1]);
    await page.keyboard.press('Control+z');await colorsAtOverlaps([0,0]);
    await page.keyboard.press('Control+y');await colorsAtOverlaps([2,1]);
    await page.mouse.click(...await point(75,85));await page.locator('#pg0 .origBox').waitFor();
    await page.keyboard.down('Control');
    try{await page.mouse.click(...await point(245,115));}finally{await page.keyboard.up('Control');}
    await page.waitForFunction(()=>document.querySelectorAll('#pg0 .origBox').length===2);
    await order('front',245,115,2);await colorsAtOverlaps([2,2]);
    const groupedSave=Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
    await open(groupedSave,'object-multiple-saved.pdf');await colorsAtOverlaps([2,2]);
    assert.ok((await content(0)).includes('marker'));
    console.log('PASS original object menu in both directions, multi-selection, undo/redo and saved pixels across content streams');

    const textLayers=await PDFDocument.create(), textSheet=textLayers.addPage([400,320]);
    textSheet.drawText('LEFT',{x:45,y:210,size:20,color:red});
    textSheet.drawRectangle({x:15,y:15,width:15,height:15,color:green});
    textSheet.drawText('RIGHT',{x:170,y:160,size:20,color:blue});
    await open(Buffer.from(await textLayers.save()),'text-order.pdf');
    await page.keyboard.press('Control+e');
    await page.waitForFunction(()=>document.querySelectorAll('#pg0 .origGhost').length===2);
    const textSlots = () => page.locator('#pg0 .origGhost').evaluateAll(nodes=>nodes.map(node=>[Number(node.dataset.i),parseFloat(node.style.left)]).sort((a,b)=>a[0]-b[0]));
    const initialSlots=await textSlots();assert.deepEqual(initialSlots.map(s=>s[0]),[0,2]);
    await page.mouse.click(...await point(55,217));await page.locator('#pg0 .origBox').waitFor();
    await order('front',55,217);
    await page.waitForFunction(()=>parseFloat(document.querySelector('#pg0 .origGhost[data-i="0"]')?.style.left)>35);
    const moved=await textSlots();
    assert.deepEqual(moved,[[0,initialSlots[1][1]],[2,initialSlots[0][1]]]);
    console.log('PASS Ctrl+E text reorder preserves the intervening shape slot');
    await open(initial,'groups.pdf');
    await dbl(45,245); await expectValue('검사결과');
    await field.fill('취소'); assert.equal(await page.evaluate(()=>pdfEditorHostApi.getDocumentState().dirty),true);
    await field.press('Escape'); assert.equal(await page.evaluate(()=>pdfEditorHostApi.getDocumentState().dirty),false);
    assert.match(await content(0),/검사결과/);
    await dbl(45,245); await expectValue('검사결과');
    await apply('검토결과'); assert.match(await content(0),/검토결과/);
    await page.locator('#btnUndo').click();
    await page.waitForFunction(async()=>(await groupCheck.strings(0)).replace(/\s/g,'').includes('검사결과'));
    await page.locator('#btnRedo').click();
    await page.waitForFunction(async()=>(await groupCheck.strings(0)).replace(/\s/g,'').includes('검토결과'));
    await dbl(226,146); await expectValue('세로글'); await apply('세로축');
    await page.mouse.dblclick(...await point(53,70));await field.waitFor();assert.equal((await field.inputValue()).trim(),'HHHH');
  const geometry=()=>field.evaluate(e=>({font:getComputedStyle(e).fontSize,tracking:getComputedStyle(e).letterSpacing,width:e.clientWidth,x:e.getBoundingClientRect().left}));
  const originalGeometry=await geometry();await field.fill('HHHHHHHH');const extended=await geometry();
  assert.equal(originalGeometry.font,extended.font);assert.equal(originalGeometry.tracking,extended.tracking);assert.ok(extended.width>originalGeometry.width*1.8);assert.equal(originalGeometry.x,extended.x);await apply('HHHHHHHH');
    await page.mouse.move(...await point(34,192));await page.mouse.down();
    await page.mouse.move(...await point(82,148),{steps:7});await page.mouse.up();
    await page.waitForFunction(()=>document.querySelectorAll('#pg0 .lineSelection').length===2);
    await page.mouse.click(...await point(45,178),{button:'right'});
    await page.locator('#objMenu [data-cmd=editParagraph]').click();
    await expectValue('첫째줄\n둘째줄');
    await field.press('End'); await field.press('Enter');
    assert.match(await field.inputValue(), /\n/);
    await apply('첫째줄\n수정한줄\n추가');
    const saved=Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
    const measurements=await page.evaluate(async pair=>{
    const lib=await import('/assets/windows-vendor/pdfium/2.15.0/index.browser.js'),wasm=await(await fetch('/assets/windows-vendor/pdfium/2.15.0/pdfium.wasm')).arrayBuffer();
    const F=await lib.init({wasmBinary:new Uint8Array(wasm)}),M=F.pdfium, reports=[];F.PDFiumExt_Init();
    for(const arr of pair){
      const buf=M.wasmExports.malloc(arr.length),ptr=M.wasmExports.malloc(16);M.HEAPU8.set(arr,buf);
      const doc=F.FPDF_LoadMemDocument(buf,arr.length,0),page=F.FPDF_LoadPage(doc,0),tp=F.FPDFText_LoadPage(page);
      try{const chars=[];for(let n=0;n<F.FPDFText_CountChars(tp);n++)if(F.FPDFText_GetUnicode(tp,n)===72){
        F.FPDFText_GetCharOrigin(tp,n,ptr,ptr+8);const [x,y]=new Float64Array(M.HEAPU8.buffer,ptr,2);chars.push({x,y,size:F.FPDFText_GetFontSize(tp,n)});}
        reports.push(chars);
      }finally{F.FPDFText_ClosePage(tp);F.FPDF_ClosePage(page);F.FPDF_CloseDocument(doc);M.wasmExports.free(ptr);M.wasmExports.free(buf);}
    }
    return reports;
  },[Array.from(initial),Array.from(saved)]);const [beforeChars,afterChars]=measurements;
  assert.equal(beforeChars.length,4);assert.equal(afterChars.length,8);for(let i=0;i<4;i++){assert.equal(beforeChars[i].y,afterChars[i].y);assert.equal(beforeChars[i].size,afterChars[i].size);assert.ok(Math.abs(beforeChars[i].x-afterChars[i].x)<.025);}
  const step=beforeChars[1].x-beforeChars[0].x;for(let i=1;i<8;i++){assert.ok(Math.abs(afterChars[i].x-afterChars[i-1].x-step)<.01,JSON.stringify(measurements));assert.equal(afterChars[i].size,14);}
  console.log('PASS inline growth and saved 14pt type with 1.5pt character spacing');
    await open(saved,'saved-groups.pdf');
    const text=await content(0);
    for(const s of ['검토결과','합격','첫째줄','수정한줄','추가','세로축']) assert.ok(text.includes(s),text);
    assert.ok(!/검사결과|둘째줄|세로글/.test(text),text);
    assert.equal(await content(1),'다른쪽');
    console.log('Passed Korean line and paragraph edits, cell boundary, rotation, cancel, undo/redo, save/reopen, adjacent page');
    const styles = await PDFDocument.create(), stylePage=styles.addPage([400,320]);
    styles.registerFontkit(fontkit);
    const embedded = [];
    for (const style of ['Regular','Bold']) {
      const bytes=fs.readFileSync(path.join(root,'assets/windows-vendor/fonts/SpoqaHanSans'+style+'.ttf'));
      const f=await styles.embedFont(bytes,{subset:false});await f.embed();embedded.push(f);
      const name=libPDF.PDFName.of, descendant=styles.context.lookup(f.ref).lookup(name('DescendantFonts')).lookup(0);
      const descriptor=descendant.lookup(name('FontDescriptor'));
      descriptor.delete(name('FontWeight'));descriptor.set(name('StemV'),libPDF.PDFNumber.of(1000));
    }
    const [normal,heavy]=embedded;
    stylePage.drawText('본문 확인',{x:45,y:240,size:14,font:normal});
    stylePage.drawText('제목 확인',{x:45,y:200,size:14,font:heavy});
    stylePage.drawText('보통',{x:45,y:150,size:14,font:normal});
    stylePage.drawText('굵게',{x:45+normal.widthOfTextAtSize('보통',14),y:150,size:14,font:heavy});
    await open(Buffer.from(await styles.save()),'font-weight.pdf');
    await page.keyboard.press('Control+e');
    await dbl(50,245);await expectValue('본문 확인');
    assert.equal(await field.evaluate(e=>getComputedStyle(e).fontWeight),'400');
    await apply('본문 확인ㅇㅇ');
    await dbl(50,205);await expectValue('제목 확인');assert.equal(await field.evaluate(e=>getComputedStyle(e).fontWeight),'700');
    await field.press('Escape');
    await dbl(50,155);
    const rich=page.locator('.inlineRichText');await rich.waitFor();
    assert.deepEqual(await rich.locator('span').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).fontWeight)),['400','700']);
    await rich.press('End');await page.keyboard.insertText('ㅇ');await rich.press('Control+Enter');
    await rich.waitFor({state:'detached'});
    const styledSave=Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
    await open(styledSave,'font-weight-saved.pdf');
    assert.ok((await content(0)).includes('본문확인ㅇㅇ'));assert.ok((await content(0)).includes('보통굵게ㅇ'));
    await dbl(50,155);await rich.waitFor();
    const last=rich.locator('span').last();assert.equal(await last.evaluate(e=>getComputedStyle(e).fontWeight),'700');
    await rich.press('Escape');console.log('PASS embedded Korean regular/bold, mixed line and appended Jamo after save/reopen');

    const covered = await PDFDocument.create(), under = covered.addPage([400,320]);
    under.drawText('COVERED TEXT', {x:45,y:200,size:16});
    under.drawRectangle({x:34,y:170,width:270,height:60,color:libPDF.rgb(.8,.8,.8)});
    const data = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width=12; canvas.height=8;
      const g=canvas.getContext('2d'); g.fillStyle='#789'; g.fillRect(0,0,12,8); return canvas.toDataURL();
    });
    under.drawImage(await covered.embedPng(data), {x:37,y:175,width:200,height:50});
    const annotation = covered.context.obj({Type:'Annot',Subtype:'Square',Rect:[40,180,250,230],C:[0,0,1]});
    under.node.addAnnot(covered.context.register(annotation));
    await open(Buffer.from(await covered.save()),'covered.pdf');
    await page.evaluate(data=>groupCheck.cover(data),data);
    await page.keyboard.press('Control+e');
    await page.waitForFunction(()=>document.body.classList.contains('origTextOnly') && document.querySelectorAll('#pg0 .origGhost').length===1);
    const cover = page.locator('#pg0 .obj').first(), before = await cover.boundingBox();
    assert.equal(await cover.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
    await page.mouse.move(...await point(260,185)); await page.mouse.down();
    await page.mouse.move(...await point(275,180),{steps:4}); await page.mouse.up();
    assert.equal(await page.locator('#pg0 .obj.sel,#pg0 .origBox').count(),0);
    await page.mouse.click(...await point(52,206));
    await page.waitForFunction(()=>groupCheck.selection().length>0);
    assert.ok((await page.evaluate(()=>groupCheck.selection())).every(([type,ann])=>type===1 && !ann));
    await dbl(52,206); await expectValue('COVERED TEXT'); await apply('EDITED TEXT');
    assert.ok((await content(0)).includes('EDITEDTEXT'));
    assert.deepEqual(await cover.boundingBox(),before);
    await page.keyboard.press('e');
    await page.waitForFunction(()=>document.body.classList.contains('origMode') && !document.body.classList.contains('origTextOnly'));
    assert.equal(await cover.evaluate(e=>getComputedStyle(e).pointerEvents),'auto');
    await page.keyboard.press('Control+e'); await page.keyboard.press('Control+e');
    assert.equal(await page.locator('body.origMode').count(),0);
    const bytes = Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
    await open(bytes,'covered-edited.pdf');
    assert.ok((await content(0)).includes('EDITEDTEXT'));
    console.log('PASS Ctrl+E edits underlying text through PDF path, image, annotation and overlay; save/reopen and E mode');

    const scan=await PDFDocument.create(),sc=scan.addPage([400,320]);
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=1200;c.height=960;const p=c.getContext('2d');p.fillStyle='white';p.fillRect(0,0,c.width,c.height);p.scale(3,3);p.font='16px Arial';p.fillStyle='black';p.fillText('alpha',45,145);p.fillText('beta',90,145);return c.toDataURL('image/png').split(',')[1];});
  sc.drawImage(await scan.embedPng(Buffer.from(png,'base64')),{x:0,y:0,width:400,height:320});
  const face=await scan.embedFont(libPDF.StandardFonts.Helvetica),fref=sc.node.newFontDictionary('Ocr',face.ref);
  for(const [text,x] of [['alpha',45],['beta',90]])sc.pushOperators(libPDF.beginText(),libPDF.setTextRenderingMode(3),libPDF.setFontAndSize(fref,16),libPDF.setTextMatrix(1,0,0,1,x,175),libPDF.showText(face.encodeText(text)),libPDF.endText());
  await open(Buffer.from(await scan.save()),'scanned.pdf');
  await page.keyboard.press('Control+e');
  await page.waitForFunction(()=>document.body.classList.contains('origTextOnly') && document.querySelectorAll('#pg0 .origGhost').length===1);
  await page.mouse.click(...await point(61,181));await page.locator('#pg0 .lineSelection').waitFor();await page.mouse.dblclick(...await point(61,181));await field.waitFor();assert.equal((await field.inputValue()).trim(),'alpha beta');
  await apply('new OCR line extended');
  const out=Buffer.from(await page.evaluate(async()=>Array.from(await groupCheck.save())));
  const cropped=await page.evaluate(async b=>{
    const lib=await import('/assets/pdfjs/6.2.108/legacy/build/pdf.min.mjs');const doc=await lib.getDocument({data:new Uint8Array(b)}).promise;
    try{const sheet=await doc.getPage(1),v=sheet.getViewport({scale:2}),can=document.createElement('canvas');can.width=v.width;can.height=v.height;
      const ctx=can.getContext('2d');await sheet.render({canvasContext:ctx,viewport:v}).promise;
      const data=ctx.getImageData(135*2,125*2,65*2,28*2).data;let ink=0;for(let i=0;i<data.length;i+=4)if(data[i]<100)ink++;
      return {ink,text:(await sheet.getTextContent()).items.map(i=>i.str).join('').replace(/\s/g,'')};
    }finally{await doc.loadingTask.destroy();}
  },Array.from(out));assert.ok(cropped.ink>30,JSON.stringify(cropped));assert.equal(cropped.text,'newOCRlineextended');console.log('PASS scanned word objects edited as one visible expanding line');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
