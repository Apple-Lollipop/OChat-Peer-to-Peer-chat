/* Real WebView UI, a synthetic media library and no calls to the OS capture API. */
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const out=path.resolve(__dirname,'../../releases/reports/catalog-toolbar');
function mock(){
  const initial=window.__TAURI__.core.invoke;
  const library={recent:[],favorite_emojis:[],favorites:[]};
  window.__TAURI__.core.invoke=async(command,args)=>{
    if(command==='media_library')return structuredClone(library);
    if(command==='favorite_unicode_emoji'||command==='record_recent_emoji'){
      const key=command==='record_recent_emoji'?'recent':'favorite_emojis';
      library[key]=library[key].filter(value=>value!==args.value);
      if(args.enabled!==false)library[key].unshift(args.value);
      return structuredClone(library);
    }
    return initial(command,args);
  };
}
async function run(browser,origin,width,theme,fr){
  const suffix=[theme,width,fr?'fr':'en'].join('-');
  const page=await browser.newPage({viewport:{width,height:width<600?520:800},colorScheme:theme,locale:fr?'fr-FR':'en-US',reducedMotion:'reduce'});
  page.setDefaultTimeout(5800);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+mock.toString()+')();'});
  const shot=async label=>{await page.mouse.move(4,4);await page.screenshot({path:path.join(out,suffix+'-'+label+'.png'),animations:'disabled'});};
  try{
    await page.goto(origin);
    await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
    assert.equal(await page.evaluate(()=>new Set(OchatEmojiData.map(row=>row[0])).size),3963);
    await page.click('#emoji-button');
    const grid=page.locator('#unicode-grid');
    await grid.locator('button').first().waitFor();
    assert.ok(await grid.locator('button').count()<=96);
    await shot('picker');
    await page.fill('#emoji-find',fr?'pouce leve':'thumbs up');
    const thumb=grid.locator('button[aria-label="👍"]');
    await thumb.focus();
    await page.click('.catalog-variants');
    assert.equal(await grid.locator('button').count(),6);
    await grid.locator('[aria-label="👍🏽"]').hover();
    await page.waitForFunction(()=>document.querySelector('.catalog-footer span').textContent.includes('🏽') || document.querySelector('.catalog-footer span').textContent===document.querySelector('#unicode-grid [aria-label="👍🏽"]').title.split(' · ')[0]);
    await page.click('.catalog-star');
    await page.waitForFunction(()=>document.querySelector('.catalog-star').getAttribute('aria-pressed')==='true');
    await shot('variants');
    await page.click('.catalog-tabs [data-group="-2"]');
    assert.equal(await grid.locator('button').count(),1);
    await grid.locator('button').first().click();
    assert.ok((await page.inputValue('#message')).includes('👍🏽'));
    await page.keyboard.press('Escape');
    await page.click('#emoji-button');
    await page.click('.catalog-tabs [data-group="-2"]');
    assert.equal(await grid.locator('button').first().getAttribute('aria-label'),'👍🏽');
    await page.fill('#emoji-find','astronaute');
    assert.ok(await grid.locator('button').count()>0);
    await page.fill('#emoji-find','zzz-no-result');
    await page.locator('.catalog-empty').waitFor();
    await page.click('.catalog-tabs [data-group="9"]');
    await page.waitForFunction(()=>document.querySelectorAll('#unicode-grid button').length===72);
    await grid.evaluate(g=>g.scrollTop=g.scrollHeight);
    await page.waitForFunction(()=>document.querySelectorAll('#unicode-grid button').length>72);
    assert.deepEqual(errors,[]);
  } finally {await page.close();}
}
async function toolbar(browser,origin){
  const page=await browser.newPage({viewport:{width:328,height:44},locale:'fr-FR'});
  await page.addInitScript(()=>{
    window.acts=[];
    window.__TAURI__={core:{invoke:async(cmd,args)=>{
      if(cmd==='share_toolbar_status')return {french:true,count:3,seconds:124,session:'qa-share',audioAvailable:true,audio:false};
      if(cmd==='share_toolbar_action'){window.acts.push(args);return;}
      throw Error('Forbidden command');
    }}};
  });
  await page.goto(origin+'/share-toolbar.html');
  await page.waitForFunction(()=>document.querySelector('time')?.textContent==='02:04');
  await page.screenshot({path:path.join(out,'toolbar.png')});
  for(const name of ['viewers','audio','stop'])await page.click('#'+name);
  assert.deepEqual(await page.evaluate(()=>acts.filter(a=>['viewers','audio','stop'].includes(a.action))),['viewers','audio','stop'].map(action=>({action,session:'qa-share'})));
  await page.setViewportSize({width:208,height:44});
  assert.ok(await page.evaluate(()=>document.querySelector('#stop').getBoundingClientRect().right<=innerWidth));
  await page.screenshot({path:path.join(out,'toolbar-compact.png')});
  await page.close();
}
(async()=>{
  fs.mkdirSync(out,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const origin='http://127.0.0.1:'+server.address().port;
    await toolbar(browser,origin);
    for(const [width,theme,fr] of [[1180,'dark',true],[480,'light',true],[1180,'light',false],[480,'dark',false]]){
      await run(browser,origin,width,theme,fr);console.log('Catalog passed',width,theme,fr);
    }
  }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
