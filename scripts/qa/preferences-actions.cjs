/* Real settings controls, with temporary in-memory preferences in place of a vault. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');

function localSettings(){
  const original=window.__TAURI__.core.invoke;
  window.__saved=[];
  window.__TAURI__.core.invoke=async(command,args)=>{
    if(command==='discord_webhook_status')return {configured:false,enabled:false};
    if(command==='save_settings'){
      window.__saved.push(structuredClone(args.settings));
      return false;
    }
    if(command==='get_settings'&&window.__saved.length) return structuredClone(window.__saved.at(-1));
    return original(command,args);
  };
}
async function run(browser,width,theme,locale){
  const page=await browser.newPage({viewport:{width,height:width<600?520:800},colorScheme:theme,locale,reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(5000);
  try{
    await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+localSettings.toString()+')();'});
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForFunction(()=>window.__qaError||document.body.dataset.qaReady);
    const open=async()=>{
      if(!await page.locator('#settings-button').isVisible())await page.click('#navigation-toggle');
      await page.click('#settings-button');
    };
    const select=section=>width<600?page.selectOption('#settings-section',section):page.click('#settings-tab-'+section);
    const active=()=>page.locator('.pref-theme[aria-checked=true]').getAttribute('data-theme-value');
    const status=()=>page.locator('#settings-dirty').textContent();
    const hidden=()=>page.locator('#settings-dialog').waitFor({state:'hidden'});
    const next=theme==='dark'?'light':'dark';
    await open();
    assert.equal(await active(),theme);
    await page.locator('[data-theme-value='+next+']').click();
    assert.equal(await active(),next);
    assert.equal(await page.locator('html').getAttribute('data-theme'),next);
    await page.locator('.pref-swatch').nth(3).click();
    assert.equal(await page.inputValue('#accent-hex'),'#D74395');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.inputValue('#accent-hex'),'#EA5057');
    assert.ok(await status());
    await page.locator('.pref-close').click();
    await hidden();
    assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
    assert.equal(await page.evaluate(()=>window.__saved.length),0);
    await open();
    assert.equal(await page.inputValue('#accent-hex'),'#5865F2');
    assert.equal(await active(),theme);
    await page.locator('[data-theme-value='+theme+']').focus();
    await page.keyboard.press('Home');
    assert.equal(await active(),'system');
    await page.locator('.pref-swatch').nth(2).click();
    await page.fill('#accent-hex','oops');
    assert.equal(await page.locator('#settings-save').isDisabled(),true);
    await page.click('#accent-reset');
    assert.equal(await page.locator('#settings-save').isEnabled(),true);
    assert.equal(await page.locator('.pref-swatch[aria-pressed=true]').getAttribute('data-color'),'#007AFF');
    await page.locator('#message-font-size').press('ArrowRight');
    assert.equal(await page.locator('#message-font-size-value').textContent(),'16 px');
    await page.click('.pref-more summary');
    await page.locator('#window-opacity').press('ArrowLeft');
    assert.equal(await page.locator('#window-opacity-reading').textContent(),'99%');
    await select('notifications');
    const day=page.locator('#quiet-day-0');
    const before=await day.isChecked();
    await day.click();
    assert.notEqual(await day.isChecked(),before);
    await select('workspace');
    await page.selectOption('#workspace-hour_cycle','12');
    await page.click('#settings-save');
    await hidden();
    const [saved]=await page.evaluate(()=>window.__saved);
    assert.equal(saved.theme,'system');
    assert.equal(saved.accent_color,'#007AFF');
    assert.equal(saved.appearance.message_font_size,16);
    assert.equal(saved.appearance.opacity,0.99);
    assert.equal(saved.workspace.hour_cycle,'12');
    assert.notEqual(saved.workspace.quiet_days.includes(0),before);
    await open();
    assert.equal(await active(),'system');
    assert.equal(await page.inputValue('#message-font-size'),'16');
    assert.equal(await status(),'');
    await page.keyboard.press('Control+f');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'settings-search');
    await page.fill('#settings-search','theme');
    assert.ok(await page.locator('#settings-results button').count()>=3);
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#settings-search'),'');
    assert.equal(await page.locator('#settings-dialog').isVisible(),true);
    await page.click('#settings-cancel');
    await hidden();
    assert.deepEqual(errors,[]);
    console.log('Passed',width,theme,locale);
  }finally{await page.close();}
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({channel:process.env.OCHAT_QA_BROWSER || 'msedge',headless:true});
    await run(browser,1180,'dark','fr-FR');
    await run(browser,480,'light','en-US');
  }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
