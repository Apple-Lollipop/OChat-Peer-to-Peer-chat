/* Run with "node scripts/qa/macos-webkit.cjs" after Playwright WebKit is installed.
   The bridge and platform strings are synthetic. WKWebView and WebKitGTK
   integration, system shortcuts and real devices need separate native runs. */
const {fixture,server}=require('./visual.cjs');
const {run:checkPhoto}=require('./photo-viewer.cjs');
const {run:checkSpelling}=require('./spelling.cjs');
const {webkit}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const output=path.resolve('releases/reports/webkit');
(async()=>{
 fs.mkdirSync(output,{recursive:true});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await webkit.launch({headless:true});
  const report={webkit:browser.version(),host:process.platform,simulatedPlatforms:true,layouts:[]};
  for(const mac of [true,false])for(const theme of ['light','dark'])for(const width of mac?[480,780,1180,1600]:[480,1180]){
   const page=await browser.newPage({viewport:{width,height:800},reducedMotion:'reduce',locale:'en-US',colorScheme:theme});
   const errors=[],platform=mac?'MacIntel':'Linux x86_64';
   page.setDefaultTimeout(7500);
   page.on('pageerror',err=>errors.push(err.message));
   await page.addInitScript(fixture,theme);
   await page.addInitScript(value=>Object.defineProperty(navigator,'platform',{value}),platform);
   await page.goto('http://127.0.0.1:'+server.address().port);
   await page.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady==='true');
   assert.equal(await page.evaluate(()=>window.__qaError),undefined);
   assert.equal(await page.locator('#quick-switcher kbd').textContent(),mac?'⌘ K':'Ctrl K');
   assert.equal(await page.locator('#rich-text-toolbar button').first().getAttribute('title'),mac?'Bold (⌘B)':'Bold (Ctrl+B)');
   await page.keyboard.press(mac?'Meta+k':'Control+k');
   await page.locator('#command-palette input').fill('Maya');await page.keyboard.press('Enter');
   await page.waitForFunction(()=>conversationContext(selectedRoom).direct);
   await page.evaluate(()=>{
    for(const [id,text] of [['long','ochat3:'+'aB19'.repeat(2500)],['code','```\n'+'long_code_'.repeat(1000)+'\n```'],['inline','`'+'inline'.repeat(1500)+'`'],['spoiler','||'+'secret'.repeat(1500)+'||']])
     addMessage({type:'message',id,room:selectedRoom,peer:state.id,name:'You',text,timestamp:Date.now(),emojis:[]});
   });
   const sizes=await page.evaluate(()=>({viewport:innerWidth,page:document.documentElement.scrollWidth,timeline:document.getElementById('timeline').clientWidth,content:document.getElementById('timeline').scrollWidth}));
   assert.ok(sizes.page<=sizes.viewport+1,JSON.stringify({theme,width,...sizes}));
   assert.ok(sizes.content<=sizes.timeline+1,JSON.stringify({theme,width,...sizes}));
   // Older WebKit lacks overflow-wrap:anywhere. Its fallback must still contain identifiers.
   await page.addStyleTag({content:'.bubble{overflow-wrap:break-word!important}'});
   assert.ok(await page.evaluate(()=>{const n=document.getElementById('timeline');return n.scrollWidth<=n.clientWidth+1;}));
   await page.screenshot({path:`releases/reports/${mac?'macos':'linux'}-webkit-${theme}-${width}.png`});
   // Exercise the actual nested media layout with a synthetic native window, no capture.
   const fullscreen=await page.evaluate(async()=>{
    let full=false;window.__TAURI__.window={...window.__TAURI__.window,getCurrentWindow:()=>({isFullscreen:async()=>full,setFullscreen:async value=>{full=value;}})};
    const grid=document.getElementById('visual-grid'),stage=document.getElementById('visual-stage');stage.hidden=false;grid.hidden=false;
    const card=document.createElement('figure');card.className='visual-card';card.innerHTML='<div class="visual-surface"></div><button type="button">Video controls</button>';grid.append(card);
    await window.OchatFullscreen.toggle(card);const rect=card.getBoundingClientRect(),close=document.querySelector('.fullscreen-close');
    close.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));const trapped=document.activeElement===card.querySelector('button');
    await window.OchatFullscreen.exit();card.remove();stage.hidden=true;
    return {x:rect.x,y:rect.y,width:rect.width,height:rect.height,restored:!full,trapped};
   });
   assert.deepEqual(fullscreen,{x:0,y:0,width,height:800,restored:true,trapped:true});
   assert.deepEqual(errors,[]);
   report.layouts.push({platform,theme,width});
   await page.close();
  }
  console.log('WebKit',report.webkit,'on',report.host,report.layouts.length,'synthetic layouts passed');
  // Crossing the title-bar breakpoint while a zoomed photo is open used
  // to trigger a ResizeObserver loop in WebKit. All page errors fail QA.
  await checkPhoto(browser,'dark','fr',1180,800,false,path.join(output,'photos'));
  await checkPhoto(browser,'light','en',480,520,true,path.join(output,'photos'));
  await checkSpelling(browser,'fr',480,true,path.join(output,'spelling'));
  await checkSpelling(browser,'en',1180,false,path.join(output,'spelling'));
  report.components=['group photo','direct photo','French spelling fallback','English spelling'];
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
 }finally{await browser?.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
