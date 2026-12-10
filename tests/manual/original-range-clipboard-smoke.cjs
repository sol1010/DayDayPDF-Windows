const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { PDFDocument } = require('pdf-lib');

const web = path.resolve(__dirname, '../../windows/PdfEditor.Preview/WebApp');
const root = path.resolve(__dirname, '../..');
const origin = 'http://127.0.0.1:9964';

function mockHost() {
  localStorage.setItem('pdfEditor.startupMode', 'blank');
  localStorage.setItem('pdfEditor.tutorialSeen', '1');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } });
  const host = new EventTarget();
  let record, saveBuffer;
  window.readClipboard = () => ({ meta:record.meta, bytes:Array.from(new Uint8Array(record.buffer)) });
  window.loadClipboard = data => { record = {meta:data.meta, buffer:Uint8Array.from(data.bytes).buffer}; };
  const send = (kind, props) => queueMicrotask(() => host.dispatchEvent(Object.assign(new Event(kind), props)));
  const reply = data => send('message', { data });
  const share = (cmd, requestId) => send('sharedbufferreceived', {
    additionalData: { cmd, requestId, meta: record.meta }, getBuffer: () => record.buffer,
  });
  host.releaseBuffer = () => {};
  host.postMessage = m => {
    if (m.type === 'view-ready') reply({ cmd: 'dismiss-boot-splash' });
    if (m.type === 'save-put') {
      saveBuffer = new ArrayBuffer(m.size);
      send('sharedbufferreceived',{additionalData:{cmd:'save-buffer',requestId:m.requestId},getBuffer:()=>saveBuffer});
    }
    if (m.type === 'save-put-done') {
      window.savedPdf = Array.from(new Uint8Array(saveBuffer));
      reply({cmd:'save-result',requestId:m.requestId,ok:true,name:'saved.pdf'});
    }
    if (m.type === 'clipboard-put') {
      record = { buffer: new ArrayBuffer(m.size), meta: m.meta };
      share('clipboard-put-buffer', m.requestId);
    }
    if (m.type === 'clipboard-put-done') {
      window.sheetSelection = m.office;
      window.copiedOperation = record.meta.operation;
      reply({ cmd: 'clipboard-put-committed', requestId: m.requestId });
    }
    if (m.type === 'clipboard-get') {
      if (m.metadataOnly) reply({ cmd: 'clipboard-state', requestId: m.requestId, meta: record.meta });
      else share('clipboard-data', m.requestId);
    }
  };
  Object.defineProperty(window.chrome, 'webview', { value: host });
}

async function checkDenseDrag(context) {
  const src = await PDFDocument.create(), sheet = src.addPage([400,400]);
  for (let row=0; row<40; row++) {
    for (let col=0; col<40; col++) {
      const x=80+col*5, y=100+row*4;
      sheet.drawLine({start:{x,y},end:{x:x+3,y},thickness:1});
    }
  }
  const dest = await PDFDocument.create();
  dest.addPage([400,400]).drawText('Original',{x:10,y:25,size:9});
  async function open(doc,name) {
    const win=await context.newPage();
    await win.goto(origin+'/view.html');
    await win.locator('#appBootSplash').waitFor({state:'hidden'});
    await win.locator('#fileInput').setInputFiles({name,mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
    await win.waitForSelector('#pg0[data-rendered] canvas');
    return win;
  }
  const source=await open(src,'grid.pdf'), target=await open(dest,'sheet.pdf');
  await source.keyboard.press('e');
  await source.waitForFunction(()=>document.querySelectorAll('#pg0 .origGhost').length===1600);
  const box=await source.locator('#pg0').boundingBox();
  const pt=(x,y)=>[box.x+x*box.width/400,box.y+(400-y)*box.height/400];
  await source.mouse.move(...pt(65,270)); await source.mouse.down();
  await source.mouse.move(...pt(290,85),{steps:5}); await source.mouse.up();
  await source.waitForFunction(()=>document.querySelectorAll('.origBox').length===1600);
  await source.evaluate(()=>{
    const encode=HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL=function(...args){
      HTMLCanvasElement.prototype.toDataURL=encode;
      throw new Error('Office image encoding failed');
    };
  });
  await source.keyboard.press('Control+x');
  await source.waitForFunction(()=>window.copiedOperation==='cut');
  assert.equal(await source.evaluate(()=>window.sheetSelection),null);
  assert.equal(await source.locator('.origGhost').count(),1600);
  await target.evaluate(data=>{
    window.loadClipboard(data);
    window.dispatchEvent(new ClipboardEvent('paste',{clipboardData:new DataTransfer(),cancelable:true}));
  },await source.evaluate(()=>window.readClipboard()));
  await target.waitForFunction(()=>document.querySelectorAll('.origBox').length===1600);
  const first=target.locator('.origBox').first();
  const start=await first.boundingBox(), x=start.x+start.width/2, y=start.y+start.height/2;
  async function drag() {
    await target.mouse.move(x,y); await target.mouse.down(); await target.mouse.move(x+13,y+12);
    assert.equal(await target.locator('.origSprite').count(),0);
    const at=await first.boundingBox();
    assert.ok(Math.abs(at.x-start.x-13)<1 && Math.abs(at.y-start.y-12)<1);
  }
  await drag();
  await target.keyboard.press('Escape'); await target.mouse.up();
  const reset=await first.boundingBox();
  assert.ok(Math.abs(reset.x-start.x)<1 && Math.abs(reset.y-start.y)<1);
  await drag(); await target.mouse.up();
  await target.waitForFunction(()=>document.querySelector('.origSelectionLayer')?.style.transform==='');
  const moved=await first.boundingBox();
  assert.ok(Math.abs(moved.x-start.x-13)<1 && Math.abs(moved.y-start.y-12)<1);
  await target.locator('#btnSaveAs').click();
  await target.waitForFunction(()=>window.savedPdf?.length);
  const saved=await PDFDocument.load(Buffer.from(await target.evaluate(()=>window.savedPdf)));
  const reopened=await open(saved,'moved.pdf');
  await reopened.keyboard.press('e');
  await reopened.waitForFunction(()=>document.querySelectorAll('.origGhost').length===1601);
  const savedBox=await reopened.locator('.origGhost[data-i="1"]').boundingBox();
  assert.ok(Math.abs(savedBox.x-moved.x)<1 && Math.abs(savedBox.y-moved.y)<1);
  await Promise.all([source.close(),target.close(),reopened.close()]);
}

async function run() {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([400, 320]);
  sheet.drawText('150', { x: 80, y: 200, size: 16 });
  sheet.drawText('16', { x: 180, y: 200, size: 16 });
  sheet.drawLine({ start: { x: 65, y: 190 }, end: { x: 225, y: 190 }, thickness: 1 });
  sheet.drawText('Outside', { x: 80, y: 80, size: 16 });

  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1200, height: 850 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await context.addInitScript(mockHost);
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const relative = decodeURIComponent(url.pathname).slice(1);
      for (const dir of [web, root]) {
        const file = path.resolve(dir, relative);
        if (file.startsWith(dir + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
          const mime = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };
          return route.fulfill({ path: file, contentType: mime[path.extname(file)] });
        }
      }
      return route.abort();
    });
    await page.goto(origin + '/view.html');
    await page.locator('#appBootSplash').waitFor({ state: 'hidden' });
    await page.locator('#fileInput').setInputFiles({ name: 'table.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
    await page.waitForSelector('#pg0[data-rendered] canvas');
    await page.keyboard.press('e');
    const wrap = page.locator('#pg0');
    await wrap.locator('.origGhost').first().waitFor({ state: 'attached' });
    const rect = await wrap.boundingBox();
    const point = (x, y) => [rect.x + x / 400 * rect.width, rect.y + (320 - y) / 320 * rect.height];
    await page.mouse.move(...point(40, 240));
    await page.mouse.down();
    await page.mouse.move(...point(245, 175), { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelectorAll('#pg0 .origBox').length === 3);
    assert.equal(await wrap.locator('.obj').count(), 0);
    const copyError = new Promise((_, reject) => page.once('pageerror', reject));
    await Promise.all([
      Promise.race([copyError, page.waitForFunction(() => window.copiedOperation === 'copy')]),
      page.keyboard.press('Control+c'),
    ]);
    const sheetSelection=await page.evaluate(()=>window.sheetSelection);
    assert.deepEqual(sheetSelection.rows,[['150','16']]);
    assert.equal(sheetSelection.pictures.length,1);
    assert.match(sheetSelection.preview,/^data:image\/png;base64,/);
    const hasTextInk=await page.evaluate(async png=>{
      const bytes=Uint8Array.from(atob(png.split(',')[1]),c=>c.charCodeAt(0));
      const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);image.close();
      return ctx.getImageData(0,0,canvas.width,Math.max(1,Math.floor(canvas.height/2))).data.some((v,i)=>i%4===3 && v>64);
    },sheetSelection.preview);
    assert.ok(hasTextInk,'image-only clients receive the selected text above the line');
    const rule=sheetSelection.pictures[0].rule;
    assert.ok(rule.horizontal && Math.abs(rule.w-160)<1 && Math.abs(rule.h-1)<.4);
    assert.ok(Math.abs(rule.x-65)<1 && Math.abs(rule.y+rule.h/2-130)<1);
    const packet = await page.evaluate(() => window.readClipboard());
    const recipient = await context.newPage();
    recipient.on('pageerror', e => errors.push(e.message));
    await recipient.goto(origin + '/view.html');
    await recipient.locator('#appBootSplash').waitFor({ state:'hidden' });
    const destination = await PDFDocument.create();
    destination.addPage([600,400]).drawText('Destination',{x:20,y:30,size:14,font:await destination.embedFont('Courier')});
    await recipient.locator('#fileInput').setInputFiles({
      name:'destination.pdf', mimeType:'application/pdf', buffer:Buffer.from(await destination.save()),
    });
    await recipient.waitForSelector('#pg0[data-rendered] canvas');
    await recipient.evaluate(data => {
      window.loadClipboard(data);
      window.dispatchEvent(new ClipboardEvent('paste',{clipboardData:new DataTransfer(),cancelable:true}));
    },packet);
    const destinationPage = recipient.locator('#pg0');
    const waitCount = (selector,count) => recipient.waitForFunction(([s,n]) =>
      document.querySelectorAll('#pg0 '+s).length === n,[selector,count],{timeout:15000});
    await waitCount('.origBox',3);
    await waitCount('.origGhost',4);
    assert.equal(await destinationPage.locator('.obj').count(),0);
    const labels = await destinationPage.locator('.origGhost').evaluateAll(nodes =>
      nodes.map(n => [n.style.left,n.style.top,n.style.width,n.style.height].map(parseFloat)));
    const line = labels.find(b => b[2]>24);
    assert.ok(line && line[2]<28, '160 pt line keeps its width on a 600 pt page');
    const docRect = await destinationPage.boundingBox();
    await recipient.mouse.click(docRect.x+docRect.width*.90,docRect.y+docRect.height*.85);
    await waitCount('.origBox',0);
    await recipient.mouse.click(docRect.x+docRect.width*(line[0]+line[2]/2)/100,
      docRect.y+docRect.height*(line[1]+line[3]/2)/100);
    await waitCount('.origBox',1);
    await recipient.keyboard.press('Delete');
    await waitCount('.origGhost',3);
    await recipient.keyboard.press('Control+z');
    await waitCount('.origGhost',4);
    const number = labels.find(box => box[2]<10 && Math.abs(box[1]-line[1])<8 &&
      box[0]>line[0] && box[0]<line[0]+8);
    assert.ok(number,'first copied number is individually accessible');
    await recipient.keyboard.press('Control+e');
    await recipient.mouse.dblclick(docRect.x+docRect.width*(number[0]+number[2]/2)/100,
      docRect.y+docRect.height*(number[1]+number[3]/2)/100);
    const field = recipient.locator('.inlineLineEditor textarea');
    await field.waitFor();
    assert.equal((await field.inputValue()).trim(),'150');
    await field.fill('160');
    await field.press('Control+Enter');
    await field.waitFor({state:'detached'});
    await recipient.locator('#btnSaveAs').click();
    await recipient.waitForFunction(() => window.savedPdf?.length);
    const saved = Buffer.from(await recipient.evaluate(() => window.savedPdf));
    const reopened = await context.newPage();
    reopened.on('pageerror', e => errors.push(e.message));
    await reopened.goto(origin + '/view.html');
    await reopened.locator('#appBootSplash').waitFor({state:'hidden'});
    await reopened.locator('#fileInput').setInputFiles({name:'saved.pdf',mimeType:'application/pdf',buffer:saved});
    await reopened.waitForSelector('#pg0[data-rendered] canvas');
    await reopened.keyboard.press('e');
    await reopened.waitForFunction(() => document.querySelectorAll('#pg0 .origGhost').length === 4);
    const reopenedText = await reopened.evaluate(async data => {
      const pdfjs = await import('/assets/pdfjs/6.2.108/legacy/build/pdf.min.mjs');
      const loading = pdfjs.getDocument({data:Uint8Array.from(data)});
      try {
        const doc = await loading.promise, sheet = await doc.getPage(1);
        return (await sheet.getTextContent()).items.map(t => t.str?.trim()).filter(Boolean);
      } finally { await loading.destroy(); }
    }, Array.from(saved));
    assert.deepEqual(reopenedText.sort(), ['160','16','Destination'].sort());
    assert.equal(await wrap.locator('.origGhost').count(),4);
    assert.deepEqual(errors, []);
    await checkDenseDrag(context);
    console.log('PASS: 1600 editable objects copied, dragged, canceled, moved and saved across PDF windows.');
    console.log('PASS: copied two texts and a line across independent PDF windows; deleted and restored only the line, edited one number, saved and reopened.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
