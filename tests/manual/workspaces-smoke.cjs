'use strict';
// Run after npm run build:windows-view. Uses a fresh headless browser profile.
// Only the WebView2 host bridge is mocked; HTML, editor and workers are served unmodified.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { chromium } = require(require.resolve('playwright', { paths: [
  __dirname, path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node'),
] }));
const repo = path.resolve(__dirname, '../..');
const webApp = path.join(repo, 'windows/PdfEditor.Preview/WebApp');
const output = path.resolve(repo, '../tmp/anfy-workspace/smoke');
const mime = { '.html':'text/html; charset=utf-8', '.mjs':'text/javascript', '.js':'text/javascript',
  '.wasm':'application/wasm', '.css':'text/css', '.json':'application/json', '.woff2':'font/woff2',
  '.ttf':'font/ttf', '.svg':'image/svg+xml', '.png':'image/png' };
const server = http.createServer((req,res) => {
  try {
    const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1);
    if (rel !== 'view.html' && !/^(assets|licenses)\//.test(rel)) throw Error('Unknown resource');
    for (const base of [webApp, repo]) {
      const file = path.resolve(base, rel);
      const allowed = rel === 'view.html' ? file === path.join(webApp,'view.html') :
        ['assets','licenses'].some(dir => file.startsWith(path.join(base,dir)+path.sep));
      if (!allowed || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
      res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
      fs.createReadStream(file).pipe(res);
      return;
    }
  } catch {}
  res.writeHead(404); res.end();
});

async function sampleDocument() {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const colors = [rgb(.08,.21,.3),rgb(.12,.44,.4),rgb(.24,.34,.61),rgb(.48,.28,.38)];
  for (let i=0; i<8; i++) {
    const page = pdf.addPage([595,842]), ink = colors[i%4];
    page.drawText('ANFY   /   WORKSPACE REVIEW',{x:44,y:783,size:10,font:bold,color:ink});
    page.drawText('0'+(i+1)+'   /   08',{x:484,y:783,size:10,font:regular,color:ink});
    page.drawLine({start:{x:44,y:760},end:{x:550,y:760},thickness:1,color:ink});
    page.drawText(['Studio notes','Page layout','Markup review','Print setup'][i%4],
      {x:44,y:700,size:30,font:bold,color:ink});
    page.drawText('Review drawing   /   Revision '+(i+1),{x:44,y:670,size:13,font:regular,color:ink});
    for(let j=0;j<7;j++) {
      page.drawRectangle({x:44+72*j,y:308,width:49,height:45+(i*61+j*41)%165,color:ink,opacity:.75});
      page.drawText('0'+(j+1),{x:59+72*j,y:283,size:10,font:regular,color:ink});
    }
    page.drawLine({start:{x:44,y:256},end:{x:550,y:256},thickness:1,color:ink});
  }
  const bytes = Buffer.from(await pdf.save());
  fs.writeFileSync(path.join(output,'workspace-review.pdf'),bytes);
  return bytes;
}
function mockHost() {
  localStorage.setItem('pdfEditor.startupMode','blank');
  localStorage.setItem('pdfEditor.tutorialSeen','1');
  const handlers = new Map();
  window.qaMessages=[];
  window.qaDispatch=(name,event)=>(handlers.get(name)||[]).forEach(fn=>fn(event));
  Object.defineProperty(window.chrome,'webview',{value:{
    addEventListener(name,fn){if(!handlers.has(name))handlers.set(name,[]);handlers.get(name).push(fn);},
    removeEventListener(name,fn){handlers.set(name,(handlers.get(name)||[]).filter(f=>f!==fn));},
    releaseBuffer(){},
    postMessage(message){
      window.qaMessages.push(message);
      if(message.type==='view-ready')
        queueMicrotask(()=>window.qaDispatch('message',{data:{cmd:'dismiss-boot-splash'}}));
    }
  }});
}

(async()=>{
  fs.mkdirSync(output,{recursive:true});
  assert.ok(fs.existsSync(path.join(webApp,'view.html')),'Run npm run build:windows-view first');
  const bytes = await sampleDocument();
  const errors=[], checkpoints=[];
  let browser,page,step='boot';
  const report={checkpoints,errors,combinations:[],passed:false};
  const record=message=>{checkpoints.push(message);console.log('PASS '+message);};
  const snap=tag=>page.screenshot({path:path.join(output,tag+'.png'),animations:'disabled'});
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const exe=process.env.BROWSER_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>fs.existsSync(file));
    browser=await chromium.launch({headless:true,executablePath:exe,ignoreDefaultArgs:['--hide-scrollbars'],args:['--disable-background-networking']});
    page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE ERROR '+e.message);});
    // The only open document is the generated in-memory fixture.
    page.on('dialog',d=>d.type()==='beforeunload'?d.accept():d.dismiss());
    await page.addInitScript(mockHost);
    const origin='http://127.0.0.1:'+server.address().port;
    await page.route(/^https?:\/\//,route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    const $=s=>page.locator(s), click=s=>$(s).click(), key=s=>page.keyboard.press(s);
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const wait=(fn,arg,timeout=8000)=>page.waitForFunction(fn,arg,{timeout});
    const visible=s=>$(s).waitFor({state:'visible'});
    const hidden=s=>$(s).waitFor({state:'hidden'});
    const prefs=()=>page.evaluate(()=>({
      design:document.documentElement.dataset.wsTheme, layout:document.documentElement.dataset.workspace,
      color:document.documentElement.dataset.theme, glass:document.documentElement.hasAttribute('data-glass')
    }));
    async function boot(reload=false) {
      if(reload)await page.reload();
      else await page.goto(origin+'/view.html?tab=workspace-smoke');
      await wait(()=>window.qaMessages.some(m=>m.type==='view-ready'),null,25000);
      await hidden('#appBootSplash');await visible('#wsSwitch');
    }
    async function open() {
      await page.evaluate(data=>{
        const buffer=new Uint8Array(data).buffer;
        window.qaDispatch('sharedbufferreceived',{additionalData:{cmd:'open-document',name:'Workspace review.pdf',docPath:null,requestId:'qa'},getBuffer:()=>buffer});
      },Array.from(bytes));
      await wait(()=>window.qaMessages.some(m=>m.type==='document-ready'&&m.ok),null,25000);
      await wait(()=>document.querySelector('#pg0 canvas')?.width>100 && document.querySelectorAll('.thumb').length===8);
      await hidden('#spinner');await settle();
    }
    async function choose(design,layout) {
      if(!(await $('#wsAppearance').isVisible()))await click('#wsSwitch');
      await visible('#wsAppearance');
      if(design)await click('#wsAppearance [data-design="'+design+'"]');
      await click('#wsAppearance [data-layout="'+layout+'"]');
      await settle();
      assert.equal(await $('#wsAppearance [data-layout="'+layout+'"]').getAttribute('aria-pressed'),'true');
      if(design)assert.equal(await $('#wsAppearance [data-design="'+design+'"]').getAttribute('aria-pressed'),'true');
      await key('Escape');await hidden('#wsAppearance');await settle();
      assert.equal((await prefs()).layout,layout);
    }
    await boot();
    assert.deepEqual(await prefs(),{design:'glass',layout:'studio',color:'dark',glass:true});
    await hidden('#workspaceInspector');
    record('Fresh profile defaults to Studio and dark Glass');
    await open();await visible('#workspaceInspector');
    step='quick color mode';
    await click('#wsSwitch');await visible('#wsAppearance');
    const colorButton=color=>'#wsAppearance [data-color-mode="'+color+'"]';
    const activeColor=()=>$('#wsAppearance [data-color-mode][aria-pressed=true]').getAttribute('data-color-mode');
    const menuSnap=tag=>$('#wsAppearance').screenshot({path:path.join(output,tag+'.png'),animations:'disabled'});
    assert.equal(await activeColor(),'dark');
    await menuSnap('color-dark');
    for (const color of ['light','white','black','dark','light']) {
      await click(colorButton(color));await settle();
      assert.equal(await activeColor(),color);
      assert.equal(await $('#setOverlay .themeOpt[aria-pressed=true]').getAttribute('data-theme'),color);
      assert.equal(await page.evaluate(()=>window.qaMessages.filter(m=>m.type==='themeChanged').at(-1).theme),color);
      assert.deepEqual(await prefs(),{design:'glass',layout:'studio',color,glass:true});
      assert.equal(await page.evaluate(()=>window.qaMessages.filter(m=>m.type==='themeChanged').at(-1).glassEffect),true);
      await visible('#wsAppearance');
      if(color!=='dark')await menuSnap('color-'+color);
    }
    await click('#wsAppearance > .wsBtn');await visible('#setOverlay.show');
    await click('#setOverlay .themeOpt[data-theme=black]');await settle();
    for (const design of ['fluent','material','glass']) {
      await click('#setOverlay [data-design='+design+']');await settle();
      assert.deepEqual(await prefs(),{design,layout:'studio',color:'black',glass:design==='glass'});
      assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(0, 0, 0)');
      const tones=await page.evaluate(()=>{
        const css=getComputedStyle(document.documentElement);
        return ['--ws-accent','--ws-panel','--ws-text','--ws-soft'].map(name=>css.getPropertyValue(name).trim());
      });
      for(const tone of tones)assert.match(tone,/^#([0-9a-f]{2})\1\1$/i);
    }
    await click('#setCancel');await hidden('#setOverlay');
    await boot(true);assert.deepEqual(await prefs(),{design:'glass',layout:'studio',color:'black',glass:true});
    await open();await click('#btnSettings');await visible('#setOverlay.show');
    record('Black keeps neutral app surfaces across all designs and restores Glass on reload');
    await click('#setOverlay .themeOpt[data-theme=white]');await settle();
    const whiteGlass={design:'glass',layout:'studio',color:'white',glass:true};
    assert.deepEqual(await prefs(),whiteGlass);
    await click('#setOverlay [data-design=fluent]');await settle();
    assert.deepEqual(await prefs(),{...whiteGlass,design:'fluent',glass:false});
    await click('#setOverlay [data-design=glass]');await settle();
    assert.deepEqual(await prefs(),whiteGlass);
    assert.equal(await $('#setOverlay .themeOpt[data-theme=white]').getAttribute('aria-pressed'),'true');
    await click('#setCancel');await hidden('#setOverlay');
    await boot(true);assert.deepEqual(await prefs(),whiteGlass);
    await open();await visible('#workspaceInspector');
    for(const design of ['fluent','material','glass']){
      await choose(design,'studio');
      const background=await page.evaluate(()=>{
        const body=document.body, main=getComputedStyle(document.getElementById('main'));
        return [getComputedStyle(body).backgroundColor,main.backgroundColor,main.backgroundImage,
          getComputedStyle(body,'::before').content,getComputedStyle(body,'::after').content];
      });
      const white='rgb(255, 255, 255)';
      assert.deepEqual(background,[white,design==='glass'?'rgba(0, 0, 0, 0)':white,'none','none','none']);
      await choose(design,'tasks');
      const task=await $('#wsTools').evaluate(tools=>{
        const style=getComputedStyle(tools);
        const ctx=document.createElement('canvas').getContext('2d');
        ctx.fillStyle=style.backgroundColor;ctx.fillRect(0,0,1,1);
        return {color:[...ctx.getImageData(0,0,1,1).data],blur:style.backdropFilter,
          ink:style.getPropertyValue('--ws-text'),expected:getComputedStyle(document.documentElement).getPropertyValue('--ws-text')};
      });
      assert.deepEqual(task.color.slice(0,3),[255,255,255]);
      assert.equal(task.ink,task.expected);
      if(design==='glass')assert.match(task.blur,/blur/);
      else assert.equal(task.color[3],255);
    }
    await choose('glass','studio');
    record('White removes colour pools and dots and keeps Task Hub white across all designs');
    await click('#btnSettings');await visible('#setOverlay.show');
    await click('#setOverlay .themeOpt[data-theme=dark]');await click('#setCancel');
    await click('#wsSwitch');assert.equal(await activeColor(),'dark');
    await key('Escape');await hidden('#wsAppearance');
    record('White and Glass stay independent in both menus, notify Windows and survive reload');
    const toggle='#workspaceInspector .wi-collapse';
    await click(toggle);await settle();
    assert.equal(await $(toggle).getAttribute('aria-expanded'),'false');
    assert.ok((await $('#workspaceInspector').boundingBox()).width<60);
    step='panel visibility';
    const panels=()=>page.evaluate(()=>window.qaMessages.filter(m=>m.type==='panel-menu').at(-1).items);
    const nativeToggle=async key=>{
      const before=(await panels()).find(item=>item.key===key);
      assert.ok(before,'Missing title bar command '+key);
      await page.evaluate(key=>window.qaDispatch('message',{data:{cmd:'toggle-panel',key}}),key);
      await settle();
      assert.equal((await panels()).find(item=>item.key===key)?.shown,!before.shown,key);
    };
    assert.deepEqual((await panels()).map(i=>[i.key,i.shortcut]),[
      ['thumbs','F4'],['topToolbar','F7'],['workspaceTools','F5'],['inspector','F6']]);
    await hidden('#wsPanelControls');
    await key('F4');await hidden('#sidebar');
    await key('F4');await visible('#sidebar');
    await nativeToggle('thumbs');await hidden('#sidebar');
    await nativeToggle('thumbs');await visible('#sidebar');
    const foldedFrame=await $('#wsViewport').boundingBox();
    await click('#workspaceInspector .wi-hide');await hidden('#workspaceInspector');await settle();
    assert.ok((await $('#wsViewport').boundingBox()).width>foldedFrame.width+40);
    await key('Shift+F6');await hidden('#workspaceInspector');
    await key('F6');await visible('#workspaceInspector');
    assert.equal(await $(toggle).getAttribute('aria-expanded'),'false');
    await click(toggle);await settle();
    assert.equal(await $(toggle).getAttribute('aria-expanded'),'true');
    const bottom=()=>$('#viewer').evaluate(v=>parseFloat(getComputedStyle(v).scrollPaddingBottom));
    const dockPadding=await bottom();
    await key('F5');await hidden('#wsTools');await settle();
    assert.ok(await bottom()<dockPadding);
    await nativeToggle('inspector');await hidden('#workspaceInspector');
    await key('F7');await hidden('#toolbar');
    assert.equal(await $('#toolbar #wsPanelControls,#statusbar #wsPanelControls').count(),0);
    await nativeToggle('inspector');await visible('#workspaceInspector');
    await nativeToggle('workspaceTools');await visible('#wsTools');
    await nativeToggle('topToolbar');await visible('#toolbar');
    assert.equal(await bottom(),dockPadding);
    assert.equal(await $(toggle).getAttribute('aria-expanded'),'true');
    record('Panels hide completely and restore their last folded state, including with the top toolbar hidden');
    await snap('01-studio');
    record('WebView2 document bridge opened an eight-page PDF');
    step='toolbar labels and keyboard hints';
    const hint=async (selector,shortcut)=>{
      const button=$(selector);
      await button.dispatchEvent('pointerover',{pointerType:'mouse',bubbles:true});
      await visible('#wsCommandHint');
      assert.ok(await $('#wsCommandHint strong').textContent());
      assert.equal(await $('#wsCommandHint kbd').textContent(),shortcut);
      assert.equal(await button.getAttribute('aria-describedby'),'wsCommandHint');
      await button.dispatchEvent('pointerout',{pointerType:'mouse',bubbles:true});
      await hidden('#wsCommandHint');
    };
    await page.setViewportSize({width:1909,height:900});await settle();
    const unlabelled=await $('#toolbar button:visible').evaluateAll(bs=>bs.filter(b=>!b.innerText.trim()).map(b=>b.id||b.className));
    assert.deepEqual(unlabelled,[]);
    assert.ok(await $('#btnUndo').isDisabled());
    await hint('#btnUndo','Ctrl+Z');await hint('#btnOpen','Ctrl+O');
    await hint('#btnSettings','Ctrl+,');
    await hint(toggle,'Shift+F6');
    await hint('#workspaceInspector .wi-hide','F6');
    await $('#workspaceInspector .wi-zoom input').focus();
    await key('Shift+F6');await visible('#workspaceInspector.wi-collapsed');
    await key('Shift+F6');await visible('#workspaceInspector .wi-zoom input');
    await key('Control+o');await wait(()=>window.qaMessages.some(m=>m.type==='request-open'));
    await page.setViewportSize({width:1440,height:900});await settle();
    record('Labels and live shortcuts on toolbar controls including disabled buttons');
    step='Studio floating dock';
    const dockCheck=async()=>{
      await settle();
      return page.evaluate(()=>{
        const box=id=>document.getElementById(id).getBoundingClientRect();
        const dock=box('wsTools'), view=box('viewer');
        const x=dock.left+dock.width/2,y=dock.top+dock.height/2;
        const stack=document.elementsFromPoint(x,y);
        return {
          gap:Math.max(view.top,view.left,box('statusbar').bottom-view.bottom,box('workspaceInspector').right-view.right),
          top:document.elementFromPoint(x,y)?.closest('#wsTools')?.id,
          behind:stack.some(e=>e.closest('#pg0')),
          clear:dock.top-box('pg0').bottom,
        };
      });
    };
    await click('#btnFitPage');await settle();
    const fitted=await dockCheck();
    assert.ok(fitted.gap<2 && fitted.clear>=0,JSON.stringify(fitted));
    await $('#viewer').evaluate(view=>{
      const dock=document.getElementById('wsTools').getBoundingClientRect();
      view.scrollTop+=document.getElementById('pg0').getBoundingClientRect().bottom-dock.bottom-15;
    });
    const overlay=await dockCheck();
    assert.ok(overlay.behind && overlay.top==='wsTools',JSON.stringify(overlay));
    await snap('01-studio-overlap');
    await $('#viewer').evaluate(view=>{view.scrollTop=view.scrollHeight;});
    await settle();
    const endClear=await page.evaluate(()=>document.getElementById('wsTools').getBoundingClientRect().top-
      document.getElementById('pg7').getBoundingClientRect().bottom);
    assert.ok(endClear>=0,'Last page must scroll clear of the dock');
    await $('#pageJump').fill('1');await key('Enter');await settle();
    await click('#btnFitPage');await settle();
    record('Studio dock floats over the PDF, stays clickable and leaves fitted and final pages accessible');
    step='Studio full-window canvas';
    await $('#zoomInput').fill('300');await key('Enter');await settle();
    await $('#viewer').evaluate(view=>{
      const p=document.getElementById('pg0').getBoundingClientRect();
      view.scrollLeft+=p.left+p.width/2-innerWidth/2;
      view.scrollTop+=p.top+p.height/2-innerHeight/2;
    });
    await settle();
    const hitTest=await page.evaluate(()=>{
      return ['toolbar','sidebar','workspaceInspector','wsTools','statusbar'].map(id=>{
        const panel=document.getElementById(id),r=panel.getBoundingClientRect();
        const stack=document.elementsFromPoint(r.left+r.width/2,r.top+r.height/2);
        return {id,front:panel.contains(stack[0]),behind:stack.some(e=>e.closest('#pg0'))};
      });
    });
    assert.ok(hitTest.every(test=>test.front&&test.behind),JSON.stringify(hitTest));
    const rails=await page.evaluate(()=>{
      const box=s=>document.querySelector(s).getBoundingClientRect();
      const v=box('.wsScrollTrack.vertical'),h=box('.wsScrollTrack.horizontal'),bar=box('#statusbar');
      return {top:v.top-box('#toolbar').bottom,bottom:bar.top-v.bottom,
        below:h.top-bar.bottom,left:h.left-bar.left,right:bar.right-h.right};
    });
    assert.ok(rails.top>=10&&rails.bottom>=10&&rails.below>=2&&rails.left>=20&&rails.right>=20,JSON.stringify(rails));
    record('Glass scroll arrows clear both ends of the floating controls');
    await click('#btnFitPage');await settle();
    const fits=await page.evaluate(()=>{
      const rect=id=>document.getElementById(id).getBoundingClientRect();
      const p=rect('pg0'),frame=rect('wsViewport');
      return p.left>=frame.left&&p.right<=frame.right&&p.top>=frame.top&&p.bottom<=rect('wsTools').top;
    });
    assert.ok(fits,'Fit page must keep the entire page between the controls');
    record('All five floating surfaces take input above real PDF content, and fit page clears all five');
    for(const design of ['glass','fluent','material']){
      for(const layout of ['studio','office','engineering','focus','touch','tasks']){
        step=design+' / '+layout;
        await choose(design,layout);
        assert.deepEqual(await prefs(),{design,layout,color:'dark',glass:design==='glass'});
        const thumbGap=()=>$('#sidebar').evaluate(sidebar=>
          sidebar.getBoundingClientRect().top-document.getElementById('main').getBoundingClientRect().top);
        const expandedGap=await thumbGap();
        await key('F7');await hidden('#toolbar');await settle();
        assert.equal(await thumbGap(),12,step+' thumbnail gap with top toolbar hidden');
        await key('F7');await visible('#toolbar');await settle();
        assert.equal(await thumbGap(),expandedGap,step+' restored thumbnail gap');
        const state=await page.evaluate(()=>{
          const rect=id=>document.getElementById(id).getBoundingClientRect();
          const view=rect('wsViewport'),panel=rect('workspaceInspector'),main=rect('main');
          const bar=document.getElementById('toolbar');
          const status=rect('statusbar');
          const progress=document.querySelector('.wsReadProgress').getBoundingClientRect();
          const statusFields=[...document.querySelectorAll(
            '#pgPrev,#pgNext,#pageJump,.pageNavCounter > span,#zoomInput,#zoomPct,#statusbar .vm.active'
          )].filter(e=>e.closest('#statusbar'));
          const statusDrift=Math.max(...statusFields.map(e=>{
            const r=e.getBoundingClientRect();
            return Math.abs(r.top+r.bottom-status.top-status.bottom)/2;
          }));
          const inset=document.documentElement.dataset.wsTheme==='material'?12:0;
          return {viewer:[view.width,view.height],dock:rect('wsTools').width,inspector:panel.width,
            statusHeight:status.height,statusDrift,
            statusGap:innerHeight-status.bottom,scrollEnd:innerHeight-rect('viewer').bottom,
            progressGap:progress.height?innerHeight-progress.bottom:null,
            gap:panel.width?Math.abs(panel.left-view.right):0,
            heightDelta:panel.width?Math.max(Math.abs(panel.top-main.top-inset),Math.abs(main.bottom-panel.bottom-inset)):0,
            overflow:bar.scrollWidth-bar.clientWidth,
            ribbon:Math.max(rect('wsTools').bottom-rect('wsTabs').top,0),
            toolOverflow:document.getElementById('wsTools').scrollWidth-document.getElementById('wsTools').clientWidth,
            tabs:rect('wsTabs').width,undoControls:document.querySelectorAll('#btnUndo').length,
            hasPage:!!document.querySelector('#pg0 canvas'),wide:document.documentElement.scrollWidth>innerWidth};
        });
        report.combinations.push({design,layout,...state});
        const noKeys=await $('#toolbar button:visible,#wsTools button:visible').evaluateAll(bs=>
          bs.filter(b=>!b.getAttribute('aria-keyshortcuts')).map(b=>b.id||b.className));
        assert.deepEqual(noKeys,[],design+' '+layout+' missing shortcuts: '+noKeys);
        assert.equal(state.undoControls,1);assert.equal(state.hasPage,true);
        assert.ok(state.viewer[0]>400&&state.viewer[1]>300&&!state.wide,JSON.stringify(state));
        assert.ok(state.inspector>=230,step+' must expose document properties');
        await visible('#workspaceInspector .wi-filename');
        assert.ok((await panels()).some(item=>item.key==='inspector'&&item.shown&&item.shortcut==='F6'),step);
        assert.ok(state.gap<2&&state.heightDelta<2,JSON.stringify(state));
        assert.ok(state.overflow<=2,JSON.stringify(state));
        const statusBase=layout==='touch'?54:42;
        assert.ok(state.statusHeight>=statusBase && state.statusHeight<=statusBase+2 && state.statusDrift<=.5,JSON.stringify(state));
        assert.equal(state.progressGap,layout==='focus'?0:null);
        if(layout==='focus'||design==='glass')assert.ok(state.statusGap>0);
        else {
          assert.equal(state.statusGap,0);
          assert.ok(Math.abs(state.scrollEnd-state.statusHeight)<1,'Scrollbar must end above the status bar');
        }
        assert.equal(state.dock>0,layout!=='focus');
        assert.equal(state.tabs>0,layout==='office');
        assert.equal(await $('.wsPageButton, .wsOrganize').count(),1,'Keep one page organizer command');
        if(design==='material'&&['engineering','touch'].includes(layout)){
          const panelState=()=>page.evaluate(()=>['wsTools','sidebar','workspaceInspector'].map(id=>{
            const el=document.getElementById(id),style=getComputedStyle(el);
            const edge=['Top','Right','Bottom','Left'].some(side=>
              parseFloat(style['border'+side+'Width']) && !style['border'+side+'Color'].endsWith(', 0)'));
            return {width:el.offsetWidth,shadow:style.boxShadow,outline:style.outlineStyle,background:style.backgroundColor,edge};
          }).filter(panel=>panel.width));
          const darkPanels=await panelState();
          await click('#wsSwitch');await click(colorButton('white'));await settle();
          const whitePanels=await panelState();
          assert.equal(whitePanels.length,3);
          assert.ok(whitePanels.every(p=>!p.edge && p.outline==='none' && p.background==='rgb(255, 255, 255)'),JSON.stringify(whitePanels));
          assert.ok(whitePanels.every(p=>p.shadow==='rgba(24, 32, 44, 0.12) 0px 1px 5px 0px'),JSON.stringify(whitePanels));
          assert.deepEqual(whitePanels.map(p=>p.width),darkPanels.map(p=>p.width));
          await click(colorButton('dark'));await key('Escape');await settle();
          assert.deepEqual(await panelState(),darkPanels);
          record('White Material separates '+layout+' panels without changing their widths');
        }
        if(layout==='tasks'){
          await visible('#toolbar #btnOpen');await visible('#toolbar #btnPrint');
          await visible('#wsTools .wsPageButton');await visible('#wsTools #btnDocumentTools');
          assert.equal(await $('#wsTools :is(#btnOpen,#btnPrint,[aria-label="파일 열기"],[aria-label="인쇄"])').count(),0);
        }
        if(layout==='office'){
          assert.ok(state.ribbon<=120 && state.toolOverflow<2,JSON.stringify(state));
          assert.equal(await $('#wsTabs [data-tab]:visible').count(),7);
          assert.equal(await $('#wsTools .wsOfficeGroup').count(),7);
          assert.equal(await $('#wsTools #btnOpen:visible').count(),1);
          assert.ok(await page.evaluate(()=>window.qaMessages.filter(m=>m.type==='office-chrome').at(-1)?.active));
          if(design==='glass'){
            const viewport=page.viewportSize();
            for(const width of [1024,1280,viewport.width]){
              await page.setViewportSize({...viewport,width});await settle();
              const common=()=>page.evaluate(()=>{
                const tools=document.getElementById('wsTools');
                const box=e=>{const {x,y,width,height}=e.getBoundingClientRect();return [x,y,width,height];};
                const group=g=>[g,...g.querySelectorAll('button')].filter(b=>b.offsetWidth).map(box);
                return {tabs:[...document.querySelectorAll('#wsTabs [data-tab]')].map(box),
                  file:group(tools.firstElementChild),tools:tools.querySelector('[data-office=hand]')?group(tools.children[1]):null,
                  labels:getComputedStyle(document.getElementById('btnOpen'),'::after').display,
                  overflow:tools.scrollWidth-tools.clientWidth};
              });
              const home=await common();
              assert.equal(home.overflow,0);
              for(const tab of ['edit','comment','pages','convert','view','help','home']){
                await click('#wsTabs [data-tab='+tab+']');await settle();
                const expectedTools=['convert','help'].includes(tab)?null:home.tools;
                assert.deepEqual(await common(),{...home,tools:expectedTools},width+'px Office '+tab);
              }
            }
            record('All Office tabs keep the same tab, file and tool positions across ribbon sizes');
          }
          await key('h');await visible('body.officePan');
          await key('h');await hidden('body.officePan');
          await key('Alt+g');await visible('#wsTools .wsExtract');
          assert.equal(await $('#wsTools #btnAppend:visible').count(),1);
          await key('Alt+s');await visible('#szOverlay.show');await click('#szCancel');
          await key('Control+F1');await hidden('#wsTools');await visible('#wsTabs');
          await click('#wsTabs [data-tab=home]');await visible('#wsTools #btnText');
        }
        if(layout==='engineering'){
          assert.equal(await page.evaluate(()=>window.qaMessages.filter(m=>m.type==='office-chrome').at(-1)?.active),false);
          await visible('#toolbar #btnOpen');await visible('#toolbar #btnSettings');
        }
        await key('Shift+F6');await visible('#workspaceInspector.wi-collapsed');
        assert.equal(await $(toggle).getAttribute('aria-expanded'),'false');
        assert.ok((await panels()).find(p=>p.key==='inspector').shown);
        await key('Shift+F6');await visible('#workspaceInspector .wi-filename');await settle();
        assert.equal(await $(toggle).getAttribute('aria-expanded'),'true');
        await key('F6');await hidden('#workspaceInspector');await settle();
        assert.ok((await $('#wsViewport').boundingBox()).width>=state.viewer[0]+state.inspector-1,step);
        await nativeToggle('inspector');await visible('#workspaceInspector');
        await key('F5');await settle();
        assert.equal(await $('#wsTools').isVisible(),layout==='focus');
        if(layout==='tasks'){
          await visible('#toolbar .wsPageButton');await visible('#toolbar #btnDocumentTools');
        }
        if(layout==='office') {
          assert.equal(await $('#wsTabs').isVisible(),false);
          assert.ok((await $('#wsViewport').boundingBox()).height>state.viewer[1]);
        }
        if(['engineering','tasks','touch'].includes(layout))
          assert.ok((await $('#wsViewport').boundingBox()).width>state.viewer[0]);
        await nativeToggle('workspaceTools');
        assert.equal(await $('#wsTools').isVisible(),layout!=='focus');
        if(design==='fluent'&&layout==='engineering'){
          await $('#zoomInput').fill('300');await key('Enter');await settle();
          await wait(()=>{
            const v=document.getElementById('viewer');
            if(v.scrollWidth<=v.clientWidth)return false;
            const gutter=v.offsetHeight-v.clientHeight;
            const y=document.getElementById('statusbar').getBoundingClientRect().top-gutter/2;
            return !gutter||[40,innerWidth/2,innerWidth-60].every(x=>document.elementFromPoint(x,y)===v);
          });
          await click('#btnFitPage');await settle();
          await wait(()=>Math.abs(document.getElementById('workspaceInspector').getBoundingClientRect().bottom-
            document.getElementById('statusbar').getBoundingClientRect().top)<1);
          record('Zoomed scrollbar clears both Fluent side panels and leaves no gap after fitting');
        }
      }
      record(design+' with all six workspaces');
    }
    step='Task Hub sizing';
    const displayMode=async mode=>{
      await $('input[name="toolbarDisplay"][value="'+mode+'"]').evaluate(input=>input.click());
      await settle();
    };
    const taskPanel=()=>$('#wsTools').evaluate(panel=>{
      const visible=selector=>[...panel.querySelectorAll(selector)].filter(el=>el.offsetWidth);
      const buttons=visible('button'),labels=visible('.lbl,.wsCaption');
      const bounds=panel.getBoundingClientRect();
      return {width:bounds.width,buttons:buttons.length,labels:labels.length,headers:visible('.wsTaskTitle').length,
        align:buttons.every(button=>{
          const icon=button.querySelector('svg,i').getBoundingClientRect(),r=button.getBoundingClientRect();
          return Math.abs(r.left+r.right-icon.left-icon.right)<2;
        }),
        clipped:labels.some(el=>el.scrollWidth>el.clientWidth+1),
        tail:bounds.bottom-buttons.at(-1).getBoundingClientRect().bottom};
    });
    const expanded=await taskPanel();
    assert.ok(expanded.labels===expanded.buttons && !expanded.clipped && expanded.tail<=10 && expanded.width<200,JSON.stringify(expanded));
    await displayMode('icons');
    await hint('#wsTools #btnRegion','Alt+C');
    const compact=await taskPanel();
    assert.ok(compact.buttons===expanded.buttons && compact.align && compact.labels===0 && compact.headers===0,JSON.stringify(compact));
    assert.ok(compact.width<60 && compact.tail>=0 && compact.tail<=10,JSON.stringify(compact));
    await click('#wsTools #btnShape');await visible('#shapeMenu');
    const panelRect=await $('#wsTools').boundingBox();
    assert.ok((await $('#shapeMenu').boundingBox()).x>=panelRect.x+panelRect.width);
    await key('Escape');await hidden('#shapeMenu');
    await displayMode('labels');
    await click('#wsTools .wsPageButton');await visible('#wsPageActions');
    await key('Escape');await visible('#wsTools .wsPageButton');
    await click('#wsTools .wsPng');await visible('#documentToolsOverlay.show');
    assert.equal(await $('#documentOutput').inputValue(),'png');
    await key('Escape');await hidden('#documentToolsOverlay');
    record('Task Hub keeps file controls at the top, opens pages and image export on the left, and restores commands with F5');
    record('Task Hub sizes to its labels or centered icons and opens shapes beside the buttons');
    step='settings';
    await click('#btnSettings');await visible('#setOverlay.show');
    await click('#setOverlay [data-design="material"]');
    await click('#setOverlay [data-layout="engineering"]');
    await snap('02-settings');
    await click('#setCancel');await hidden('#setOverlay');
    await click('#wsSwitch');await click(colorButton('light'));await key('Escape');
    const saved=await prefs();
    assert.deepEqual(saved,{design:'material',layout:'engineering',color:'light',glass:false});
    const toolbarStyle=id=>$('#toolbar #'+id).evaluate(b=>{
      const {backgroundColor,color,fontWeight}=getComputedStyle(b);
      return {backgroundColor,color,fontWeight};
    });
    await visible('#toolbar #btnDocumentTools');
    await $('#toolbar').screenshot({path:path.join(output,'material-toolbar.png'),animations:'disabled'});
    assert.deepEqual(await toolbarStyle('btnDocumentTools'),await toolbarStyle('btnOpen'));
    await boot(true);assert.deepEqual(await prefs(),saved);
    await click('#wsSwitch');assert.equal(await activeColor(),'light');
    await click(colorButton('dark'));await key('Escape');
    record('Settings and workspace selection survive reload');
    await open();await $('#workspaceInspector .wi-preset').first().waitFor({state:'visible'});
    await snap('03-engineering');
    assert.deepEqual(await toolbarStyle('btnDocumentTools'),await toolbarStyle('btnOpen'));
    record('Material conversion button has the standard toolbar style in light and dark modes');
    step='command palette';
    await key('Control+k');await visible('#wsCommandPalette[open] input');
    await $('#wsCommandPalette input').fill('fit page');
    await visible('#wsCommandResults [data-id="btnFitPage"]');
    await key('Enter');await hidden('#wsCommandPalette');
    await click('#toolbar [data-ws-command]');await visible('#wsCommandPalette');
    await $('#wsCommandPalette input').fill('페이지 정리');
    await visible('#wsCommandResults [data-id="wsPageButton"]');
    await snap('09-commands');
    await key('Escape');await hidden('#wsCommandPalette');
    await key('Control+k');await visible('#wsCommandPalette');
    await $('#wsCommandPalette input').fill('Shift+F6');
    await visible('#wsCommandResults [data-id="wsInspectorFold"]');
    await key('Enter');await visible('#workspaceInspector.wi-collapsed');
    await key('Shift+F6');await visible('#workspaceInspector .wi-filename');
    record('Command palette shortcut, English and Korean filtering, Enter and Esc');
    step='Studio text';
    await choose('fluent','studio');
    await click('#btnFitPage');await settle();
    const mark='#pg0 .textMark';
    await click('#wsTools #btnText');
    await visible('#pg0.textMode');
    await $('#pg0').click({position:{x:100,y:175}});
    await visible(mark+'[contenteditable="true"]');
    await page.keyboard.insertText('Studio review');
    await hidden('#textBar');
    await key('F6');await visible('#textBar');
    await key('F6');await hidden('#textBar');
    assert.ok(await $(mark).evaluate(el=>el===document.activeElement&&el.isContentEditable));
    await key('Escape');await settle();
    assert.match(await $(mark).innerText(),/Studio review/);
    await click('#btnUndo');await hidden(mark);
    await click('#btnRedo');await visible(mark);
    assert.match(await $(mark).innerText(),/Studio review/);
    await $(mark).dblclick();await visible(mark+'[contenteditable="true"]');
    await key('End');await page.keyboard.insertText(' 2');await key('Escape');
    const text=async()=> (await $(mark).innerText()).trim();
    assert.equal(await text(),'Studio review 2');
    await click('#btnUndo');await settle();assert.equal(await text(),'Studio review');
    await click('#btnRedo');await settle();assert.equal(await text(),'Studio review 2');
    record('Studio dock text insertion, subsequent editing, undo and redo');
    async function checkContextLabels(menu) {
      const rows=$(menu+' button:visible');
      assert.ok(await rows.count()>0);
      assert.equal(await rows.locator('.wsCaption:visible').count(),await rows.count());
      assert.ok((await rows.locator('.wsCaption').allTextContents()).every(text=>text.trim()));
      const copy=menu+' [data-cmd=copy] kbd';
      await visible(copy);
      assert.equal(await $(copy).innerText(),'Ctrl+C');
    }
    step='object context menu';
    await displayMode('icons');
    await $(mark).click({button:'right'});await visible('#objMenu');
    await checkContextLabels('#objMenu');
    await hint('#objMenu [data-cmd=copy]','Ctrl+C');
    assert.ok(await $('#objMenu [data-cmd=cropImg]').isDisabled());
    await click('#objMenu .wsContextClose');await hidden('#objMenu');
    await displayMode('labels');
    record('Object context menu shows keyboard hints and preserves unavailable actions');
    step='inspector edit';
    await click(mark);
    await visible('#wsQuickActions [data-action="copy"]');
    const size='#workspaceInspector [data-wi-source="tbSize"]';
    await visible(size);
    await hidden('#textBar');
    await click('#workspaceInspector [data-wi-source="tbFontButton"]');
    await visible('#fontPicker');
    assert.ok((await $('#fontPicker').boundingBox()).x>720,'Font picker must follow the docked control');
    await click('#fontPickerClose');
    await click('#workspaceInspector [data-wi-source="tbColor"]');
    await visible('#workspaceInspector #palettePop');
    await key('Shift+F6');await hidden('#palettePop');await visible('#textBar');
    await key('Shift+F6');await visible(size);await hidden('#textBar');
    await key('F6');await hidden('#workspaceInspector');await visible('#textBar');
    await key('F6');await visible(size);await hidden('#textBar');
    record('Text properties, font and color follow the expanded inspector, Shift+F6 and F6');
    const before=await $(mark).evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
    await $(size).fill('32');await key('Enter');await settle();
    const after=await $(mark).evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
    assert.ok(after>before,'Inspector size must update the PDF text object');
    assert.equal(await $('#tbSize').inputValue(),'32');
    await click('#workspaceInspector .wi-bold');await settle();
    const bold=()=>$(mark).evaluate(el=>parseFloat(getComputedStyle(el).fontWeight)>500);
    assert.ok(await bold());await snap('04-studio-edit');
    await key('Control+b');await settle();assert.equal(await bold(),false);
    await key('Control+b');await settle();assert.ok(await bold());
    await click('#btnUndo');await settle();assert.equal(await bold(),false);
    await click('#btnRedo');await settle();assert.ok(await bold());
    record('Inspector size, bold, selection retention and history');
    step='draw and review pens';
    await choose('glass','engineering');
    await $('#workspaceInspector .wi-preset > button').first().click();
    const inkMore='#workspaceInspector .wi-color[aria-controls="palettePop"]';
    const checkInkPanel=async()=>{
      await visible(inkMore);await hidden('#drawingBar');
      assert.equal(await $('#palettePop').count(),1);
    };
    await checkInkPanel();
    for(const layout of ['office','touch','engineering']){
      await choose('glass',layout);
      await checkInkPanel();
    }
    record('Closing the workspace menu with Escape preserves the active pen and inspector');
    const activePen=await $('#wsTools #btnDraw.active').evaluate(async button=>{
      await Promise.all(button.getAnimations().map(animation=>animation.finished));
      const style=getComputedStyle(button);
      const palette=document.createElement('span');
      palette.style.cssText='background:var(--ws-soft);color:var(--ws-accent)';
      button.append(palette);
      const expected=getComputedStyle(palette);
      const result=[style.boxShadow,style.backgroundColor===expected.backgroundColor,style.color===expected.color];
      palette.remove();
      return result;
    });
    assert.deepEqual(activePen,['none',true,true],'Engineering selection uses the theme colours without an inset stripe');
    const roll=async(control,deltaY,keys={})=>{
      await control.dispatchEvent('wheel',{deltaY,cancelable:true,bubbles:true,...keys});
      await settle();
    };
    const dockBrush=$('#workspaceInspector .wi-field select').first(),topBrush=$('[data-ink-brush]');
    assert.equal(await topBrush.inputValue(),'pen');
    await roll(dockBrush,-100);
    await roll(dockBrush,100,{ctrlKey:true});
    assert.equal(await topBrush.inputValue(),'pen');
    await roll(dockBrush,100);
    assert.equal(await topBrush.inputValue(),'pencil');
    const pencilColor=await $(inkMore).innerText();
    await roll($(inkMore),100);
    assert.notEqual(await $(inkMore).innerText(),pencilColor);
    await roll($(inkMore),-100);
    assert.equal(await $(inkMore).innerText(),pencilColor);
    await roll(dockBrush,-100);
    assert.equal(await topBrush.inputValue(),'pen');
    record('Closed brush and colour pickers step by wheel, respect modifiers and stop at the boundary');
    await click(inkMore);await visible('#workspaceInspector #palGrid');
    await click('#palGrid [data-c="#2196f3"]');await settle();
    assert.equal(await $('#inkColor').getAttribute('data-col'),'#2196f3');
    assert.equal(await $(inkMore).textContent(),'#2196F3');
    await click('#palCustom');await visible('#workspaceInspector #palSV');
    await $('#palSV').click({position:{x:83,y:37}});await settle();
    const customInk=await $('#inkColor').getAttribute('data-col');
    assert.notEqual(customInk,'#2196f3');
    assert.equal(await $(inkMore).textContent(),customInk.toUpperCase());
    assert.equal(await $('#palRecent .sw').first().getAttribute('data-c'),customInk);
    await click('#workspaceInspector .wi-swatches button:first-child');await settle();
    assert.equal(await $('#palHue').inputValue(),'0');
    await $('#palRecent .sw').first().click();await settle();
    assert.equal(await $(inkMore).textContent(),customInk.toUpperCase());
    await key('Escape');await hidden('#palettePop');await checkInkPanel();
    assert.equal(await $(inkMore).evaluate(el=>el===document.activeElement),true);
    const penWidth=$('#workspaceInspector .wi-field input[type=number]').first();
    await penWidth.dispatchEvent('wheel',{deltaY:-100,cancelable:true});
    assert.equal(Number(await penWidth.inputValue()),3);
    await click(inkMore);await visible('#palettePop');
    await key('Shift+F6');await visible('#drawingBar');await hidden('#palettePop');
    await roll(topBrush,100);
    assert.equal(await topBrush.inputValue(),'pencil');
    await roll(topBrush,-100);
    assert.equal(await topBrush.inputValue(),'pen');
    assert.equal(Number(await $('[data-ink-width]').inputValue()),3);
    assert.equal(await $('#inkColor').getAttribute('data-col'),customInk);
    await click('#inkColor');await visible('#palettePop');
    assert.equal(await $('#workspaceInspector #palettePop').count(),0);
    await click('#palGrid [data-c="#ff5722"]');
    await key('Shift+F6');await checkInkPanel();
    assert.equal(await $(inkMore).textContent(),'#FF5722');
    await click(inkMore);await visible('#palettePop');
    await key('F6');await hidden('#workspaceInspector');await visible('#drawingBar');await hidden('#palettePop');
    await key('F6');await checkInkPanel();
    await page.setViewportSize({width:1024,height:690});await visible('#drawingBar');await hidden('#workspaceInspector');
    await page.setViewportSize({width:1440,height:900});await checkInkPanel();
    record('Ink settings have one visible surface. Inline palette, custom colors, collapse, F6 and resizing preserve the brush');
    await click('#workspaceInspector .wi-swatches button:nth-child(2)');
    await click('#workspaceInspector .wi-section:nth-child(2) > button');
    await visible('#workspaceInspector .wi-remove');
    assert.equal(await $('#workspaceInspector .wi-preset').count(),5);
    await snap('05-drawing');
    // Synthetic events in this isolated page exercise the real drawing controller.
    await $('#pg0').evaluate(el=>{
      const box=el.getBoundingClientRect();
      for(let i=0;i<=28;i++){
        const type=i===0?'pointerdown':i===28?'pointerup':'pointermove';
        el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:7,pointerType:'pen',
          isPrimary:true,button:0,buttons:i===28?0:1,pressure:.65,clientX:box.left+88+i*5,clientY:box.top+125+Math.sin(i*.4)*7}));
      }
    });
    await visible('#pg0 .inkMark');await click('#workspaceInspector .wi-primary');await hidden(inkMore);await hidden('#drawingBar');
    assert.equal(await $('#workspaceInspector #palettePop').count(),0);
    await click('#btnUndo');await hidden('#pg0 .inkMark');
    await click('#btnRedo');await visible('#pg0 .inkMark');
    record('Engineering preset, stored pen, PDF stroke, undo and redo');
    step='thumbnail actions';
    await choose('fluent','studio');
    if(!(await $('#sidebar').isVisible()))await click('#toolbar .wsCompact');
    const firstThumb='#sidebar .thumb[data-k="0"]',secondThumb='#sidebar .thumb[data-k="1"]';
    await click(secondThumb);await settle();
    await wait(()=>document.getElementById('pageJump').value==='2');
    await visible(secondThumb+'.selected');await hidden('#wsQuickActions');
    const thumbnail=await $(secondThumb).evaluate(el=>({
      check:getComputedStyle(el,'::after').content,
      number:getComputedStyle(el.querySelector('.num')).backgroundColor,
      border:getComputedStyle(el).borderColor
    }));
    assert.doesNotMatch(thumbnail.check,/✓/);
    assert.equal(thumbnail.number,'rgba(0, 0, 0, 0)');
    assert.notEqual(thumbnail.border,'rgba(0, 0, 0, 0)');
    await snap('06-thumbnail-selection');
    await $(firstThumb).click({modifiers:['Control']});await settle();
    assert.equal(await $('#sidebar .thumb.selected').count(),2);
    await hidden('#wsQuickActions');
    await click(firstThumb);await settle();await hidden('#wsQuickActions');
    step='page context menu';
    await displayMode('icons');
    await $(firstThumb).click({button:'right'});await visible('#ctxMenu');
    assert.equal(await $('#ctxMenu .mi:visible').count(),12);
    await checkContextLabels('#ctxMenu');
    assert.equal(await $('#ctxMenu button svg:visible').count(),13);
    const iconToolbarMenuWidth=(await $('#ctxMenu').boundingBox()).width;
    await hint('#ctxMenu [data-cmd=rotR]','Ctrl+=');
    assert.ok(await $('#ctxMenu [data-cmd=paste]').isDisabled());
    await key('End');await key('Enter');await hidden('#ctxMenu');
    await displayMode('labels');
    await $(firstThumb).click({button:'right'});
    await visible('#ctxMenu [data-cmd="rotR"]');
    await checkContextLabels('#ctxMenu');
    assert.equal((await $('#ctxMenu').boundingBox()).width,iconToolbarMenuWidth);
    assert.equal(await $('#ctxMenu .wsCaption:visible').count(),13);
    assert.equal(await $('#ctxMenu [data-cmd=del] kbd').innerText(),'Delete');
    record('Page and object context menus retain labels and shortcut text with either toolbar setting');
    await click('#ctxMenu [data-cmd="rotR"]');
    await wait(()=>document.getElementById('pg0').offsetWidth>document.getElementById('pg0').offsetHeight);
    await click('#btnUndo');
    await wait(()=>document.getElementById('pg0').offsetWidth<document.getElementById('pg0').offsetHeight);
    record('Thumbnail clicks navigate and multi-select without a popup. Right-click rotation and undo still work');
    step='organizer';
    await click('#toolbar .wsPageButton');
    await settle();
    assert.deepEqual((await panels()).map(i=>i.key),['topToolbar']);
    await visible('#wsPageActions');await hidden('#workspaceInspector');await hidden('#viewer');
    await $(firstThumb).click({button:'right'});await visible('#ctxMenu');
    await key('Escape');await hidden('#ctxMenu');await visible('#wsPageActions');
    const control=i=>$('#wsPageActions button').nth(i);
    const selected=()=>page.evaluate(()=>[...document.querySelectorAll('#sidebar .thumb.selected')].map(el=>+el.dataset.k+1));
    await control(0).click();assert.equal((await selected()).length,8);
    await control(1).click();assert.deepEqual(await selected(),[]);
    await click('#sidebar .thumb[data-k="0"]');await key('Control+a');
    assert.equal((await selected()).length,8);
    await control(1).click();
    for(const n of [3,5,7])await click('#sidebar .thumb[data-k="'+(n-1)+'"]');
    assert.deepEqual(await selected(),[3,5,7]);
    assert.match(await $('#wsPageActions .wsCount').innerText(),/3/);
    await wait(()=>document.querySelectorAll('#sidebar .thumb[data-rendered] img[data-url]').length===8,null,15000);
    const sharpGrid=()=>wait(()=>[...document.querySelectorAll('#sidebar .thumb img')].every(img=>{
      const displayed=Math.min(img.clientWidth,img.clientHeight*img.naturalWidth/img.naturalHeight);
      return img.complete && img.naturalWidth>1 && img.naturalWidth>=2*displayed-1;
    }),null,15000);
    await sharpGrid();
    await page.setViewportSize({width:1909,height:1090});
    await sharpGrid();
    await page.setViewportSize({width:1440,height:900});await settle();
    assert.deepEqual(await selected(),[3,5,7]);
    record('Visible organizer thumbnails upgrade to at least twice the fitted width on entry and resize');
    await snap('07-page-organizer');
    await control(6).click();await visible('#exOverlay.show');
    assert.deepEqual(await $('#exOverlay .ws-out-index').allTextContents(),['3','5','7']);
    await snap('08-extract');
    await click('#exCancel');await hidden('#exOverlay');
    step='selected-page print layout';
    await page.evaluate(()=>{
      const host=chrome.webview,original=host.postMessage;
      host.postMessage=message=>{
        original(message);
        const respond=payload=>queueMicrotask(()=>window.qaDispatch('message',{data:{
          cmd:'output-result',requestId:message.requestId,ok:true,...payload
        }}));
        if(message.type==='output-printers')respond({printers:[{name:'Demo printer',isDefault:true,isPdf:false}]});
        if(message.type==='output-sheet')respond({sheet:{width:message.width,height:message.height,x:0,top:0,
          usableWidth:message.width,usableHeight:message.height}});
      };
    });
    await click('#wsPageActions .wsPrintPages');await visible('#prOverlay.show');
    const waitPreview=source=>wait(n=>document.getElementById('prPrinter').value==='Demo printer' &&
      document.getElementById('prPreviewSource').textContent===String(n) &&
      document.getElementById('prPrevBox').getAttribute('aria-busy')==='false' &&
      document.getElementById('prPreview').style.visibility==='visible',source);
    await waitPreview(3);
    const left=await $('.prPreviewPanel').boundingBox(),right=await $('.prSettings').boundingBox();
    assert.ok(left.x+left.width<=right.x+.5 && left.width>right.width);
    assert.ok((await $('.prFooter').boundingBox()).y>=right.y+right.height-.5);
    assert.equal(await $('.prSequence').textContent(),'3 · 5 · 7');
    await click('#prPreviewNext');await waitPreview(5);
    await click('[data-pr-action=more]');await waitPreview(5);
    assert.equal(await $('#prCopies').inputValue(),'2');
    await click('.prCards input[value=image]');await waitPreview(5);
    assert.equal(await $('#prMode').inputValue(),'image');
    await click('[data-pr-action=in]');await waitPreview(5);
    assert.equal(await $('#prPreviewZoom').textContent(),'120%');
    await click('[data-pr-action=fit]');await waitPreview(5);
    assert.equal(await $('#prPreviewZoom').textContent(),'100%');
    await click('[data-pr-action=close]');await hidden('#prOverlay');
    record('Print preview, selected order, copy count, raster mode, zoom and close');
    await key('Escape');await hidden('#wsPageActions');await visible('#viewer');await visible('#workspaceInspector');
    assert.deepEqual(await selected(),[3,5,7]);
    record('Organizer select all, Ctrl+A, clear, 3/5/7 selection, rendered thumbnails and extract preview');
    step='narrow viewport';
    await page.setViewportSize({width:1060,height:540});await settle();
    await choose('fluent','tasks');
    await visible('#workspaceInspector .wi-filename');
    const clipped=await $('#workspaceInspector .wi-grid button span').evaluateAll(labels=>
      labels.filter(s=>s.scrollWidth>s.clientWidth+1).map(s=>s.textContent));
    assert.deepEqual(clipped,[],'Inspector buttons must fit the minimum panel width');
    const rightPanel=await $('#workspaceInspector').boundingBox();
    assert.ok(rightPanel.x+rightPanel.width<=(await $('#sidebar').boundingBox()).x,'Task Hub thumbnails must clear the inspector');
    const desktopAppearance=()=>page.evaluate(()=>{
      const bar=getComputedStyle(document.getElementById('toolbar'));
      const tools=document.getElementById('wsTools'), root=document.documentElement;
      return {design:root.dataset.wsTheme,color:root.dataset.theme,workspace:root.dataset.workspace,
        mobile:root.hasAttribute('data-ws-mobile'),radius:bar.borderRadius,blur:bar.backdropFilter,
        background:bar.backgroundColor,placement:tools.parentElement.id,orientation:getComputedStyle(tools).flexDirection};
    });
    for(const [design,layout] of [['fluent','tasks'],['glass','engineering'],['material','studio'],['glass','office']]){
      await page.setViewportSize({width:1150,height:720});await settle();await choose(design,layout);
      if(layout==='office')await click('#wsTabs [data-tab=comment]');
      const wide=await desktopAppearance();
      assert.equal(wide.mobile,false);
      for(const width of [769,768,667,640]){
        await page.setViewportSize({width,height:639});await settle();await hidden('#workspaceInspector');
        await visible('#sidebar');await visible('#wsViewport');
        assert.deepEqual(await desktopAppearance(),wide,layout+' at '+width);
        const compact=await page.evaluate(()=>{
          const box=id=>document.getElementById(id).getBoundingClientRect();
          const view=box('wsViewport'),thumb=box('sidebar');
          return {left:thumb.right<=view.left+1,right:thumb.left>=view.right-1,
            fits:['btnFit','btnFitPage','wsSwitch'].every(id=>box(id).width && box(id).right<=innerWidth+1)};
        });
        assert.ok(layout==='tasks'?compact.right:compact.left,'Docked thumbnails must clear the reading area');
        assert.ok(compact.fits,'Both fit commands and theme switcher must remain visible at '+width);
        if(layout==='office')await visible('#wsTabs [data-tab=comment][aria-pressed=true]');
      }
      await page.setViewportSize({width:1150,height:720});await settle();
      assert.deepEqual(await desktopAppearance(),wide);
    }
    record('Narrow Windows layouts preserve desktop theme, ribbon tab and thumbnail placement');
    await page.setViewportSize({width:390,height:800});await settle();await hidden('#workspaceInspector');
    assert.equal(await $('#sidebar').evaluate(s=>getComputedStyle(s).position),'absolute');
    await page.setViewportSize({width:1440,height:900});await visible('#workspaceInspector');
    await choose('material','engineering');
    await visible('#workspaceInspector .wi-remove');
    step='review pen reload';
    await boot(true);await open();await visible('#workspaceInspector .wi-remove');
    await $('#workspaceInspector .wi-preset > button').first().click();
    await checkInkPanel();
    assert.equal(await $('#inkColor').getAttribute('data-col'),'#1a56c4');
    await click('#workspaceInspector .wi-remove');await hidden('#workspaceInspector .wi-remove');
    record('Inspector responsive layout, stored pen reload, application and removal');
    step='custom keyboard shortcut';
    await key('Control+,');await visible('#setOverlay.show');
    await click('.setNavBtn[data-set-pane=shortcuts]');
    await click('input.keycap[data-act=openFile]');await key('Control+Alt+o');
    assert.equal(await $('input.keycap[data-act=inspectorFold]').inputValue(),'Shift+F6');
    await click('input.keycap[data-act=inspectorFold]');await key('Shift+F3');
    await click('#setSave');await hidden('#setOverlay');
    await hint(toggle,'Shift+F3');
    await key('Shift+F6');await settle();await visible('#workspaceInspector .wi-content');
    await key('Shift+F3');await visible('#workspaceInspector.wi-collapsed');
    await key('Shift+F3');await visible('#workspaceInspector .wi-content');
    await hint('#btnOpen','Ctrl+Alt+O');
    await key('Alt+f');await visible('#wsFileMenu');
    assert.match(await $('#wsFileMenu').innerText(),/Ctrl\+Alt\+O/);
    await key('Escape');await key('Control+Alt+o');
    await wait(()=>window.qaMessages.some(m=>m.type==='request-open'));
    record('Remapped shortcut drives input, tooltip and file menu');
    assert.deepEqual(errors,[]);
    report.passed=true;
    console.log('PASS '+report.combinations.length+' combinations. Artifacts in '+output);
  } catch(error){
    report.failure={step,message:error.message};
    console.error('FAILED: '+step);
    if(page&&!page.isClosed()){
      await snap('failure').catch(()=>{});
      report.failure.state=await page.evaluate(()=>({
        attrs:{...document.documentElement.dataset},body:document.body.className,
        messages:window.qaMessages?.slice(-8).map(m=>m.type),toast:document.getElementById('toast')?.textContent,
        selected:document.querySelectorAll('#sidebar .thumb.selected').length,
        active:document.activeElement?.id,panels:[...document.querySelectorAll('.overlay.show,dialog[open]')].map(el=>el.id),
      })).catch(()=>null);
    }
    throw error;
  } finally {
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');
    if(browser)await browser.close();
    server.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
