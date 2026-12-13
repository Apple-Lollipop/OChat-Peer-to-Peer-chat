/* Run against the local mock with no profile, sent message or real connection. */
const {fixture,server}=require('./visual.cjs');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const out=path.resolve(__dirname,'../../releases/reports/menus-refresh/secondary');
async function run(browser,origin,width,theme) {
  const page=await browser.newPage({
    viewport:{width,height:width===480?520:800},colorScheme:theme,locale:'fr-FR',reducedMotion:'reduce'
  });
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  await page.addInitScript(fixture,theme);
  await page.goto(origin);
  await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
  await page.evaluate(()=>document.fonts.ready);
  const el=sel=>page.locator(sel).first();
  const key=k=>page.keyboard.press(k);
  async function check(id,name){
    const menu=el(id);
    await menu.waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.screenshot({path:path.join(out,theme+'-'+width+'-'+name+'.png'),animations:'disabled'});
    assert.ok(await menu.evaluate(root=>{
      const b=root.getBoundingClientRect();
      return b.left>=0 && b.right<=innerWidth+1 && b.bottom<=innerHeight+1
        && b.top>=document.querySelector('.app-header').getBoundingClientRect().bottom
        && root.scrollWidth<=root.clientWidth+1;
    }),name+' outside usable area');
  }
  for(const [id,panel] of [['quick-switcher','command-palette'],['archived-conversations-button','archived-conversations'],['transfers-button','transfer-center']]){
    if(!await el('#navigation-dialog').isVisible())await el('#navigation-toggle').click();
    await el('#'+id).click();
    await check('#'+panel,panel);
    if(panel==='command-palette'){
      const input=el('#command-palette input');
      await input.fill('Ochat');
      await key('ArrowDown');
      assert.ok(await el('#command-results [aria-selected=true]').isVisible());
    }
    await key('Escape');
    await el('#'+panel).waitFor({state:'hidden'});
  }
  if(width<900 && await el('#navigation-dialog').isVisible())await key('Escape');
  await el('#emoji-button').click();
  await check('#emoji-dialog','emoji');
  const grid=el('#unicode-grid');
  assert.equal(await grid.locator('button[tabindex="0"]').count(),1);
  await grid.locator('button').first().focus();
  await key('ArrowDown');
  assert.ok(await grid.evaluate(g=>document.activeElement.offsetTop>g.firstElementChild.offsetTop));
  await key('End');
  assert.ok(await grid.evaluate(g=>document.activeElement===g.lastElementChild));
  await el('#personal-tab').click();
  await el('#custom-panel').waitFor();
  await check('#emoji-dialog','mine');
  await el('#custom-tab').click();
  await el('#custom-tab.selected').waitFor();
  await check('#emoji-dialog','shared');
  await el('#emoji-dialog .menu-dismiss').click();
  await el('#emoji-dialog').waitFor({state:'hidden'});
  await el('#timeline article.message').click({button:'right'});
  await el('#message-tools-actions button:nth-child(2)').click();
  await check('#reaction-dialog','reactions');
  await key('Escape');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Passed',theme,width);
}
(async()=>{
  fs.mkdirSync(out,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    for(const theme of ['dark','light'])for(const width of [480,1180])await run(browser,'http://127.0.0.1:'+server.address().port,width,theme);
  } finally {await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
