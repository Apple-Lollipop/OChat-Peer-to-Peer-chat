/* Exercise real settings navigation, localization and backup forms with an in-memory Tauri fixture. */
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {fixture,server} = require('./visual.cjs');

function storageBridge() {
  const invoke = window.__TAURI__.core.invoke;
  const unit = 1024 ** 2;
  const disk = {free_bytes:unit * 20, total_bytes:unit * 4096, low_space:true};
  const status = {...disk, quota_bytes:null, used_bytes:unit * 13, image_bytes:unit * 10,
    favorite_bytes:unit * 3, favorite_count:4, rooms:[
      {name:'Long'.repeat(28), count:2, bytes:unit * 2},
      {name:'Private room', count:11, bytes:unit * 8}
    ]};
  let picker = 0;
  window.__storageCalls = [];
  window.__TAURI__.core.invoke = async (command, args={}) => {
    window.__storageCalls.push(command);
    if(command === 'storage_space') return disk;
    if(command === 'set_storage_quota') status.quota_bytes = args.bytes;
    if(command === 'storage_status' || command === 'set_storage_quota') return structuredClone(status);
    if(command === 'export_backup') return 4;
    if(command === 'choose_backup') {
      picker++;
      if(picker === 1) return 'synthetic.ochat';
      if(picker === 2) return null;
      return new Promise(resolve=>{window.__finishChoosing=resolve;});
    }
    return invoke(command,args);
  };
}

async function run(browser, width, height, locale, android) {
  const page = await browser.newPage({locale, viewport:{width,height}, reducedMotion:'reduce',
    ...(android && {isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15; Test) AppleWebKit/537.36 Chrome/141 Mobile Safari/537.36'})});
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript({content:'(' + fixture.toString() + ')("light");(' + storageBridge.toString() + ')();'});
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady);
  assert.equal(await page.evaluate(()=>window.__qaError), undefined);
  const fr = locale === 'fr-FR';
  const called = command => page.evaluate(cmd => window.__storageCalls.filter(c=>c===cmd).length, command);
  assert.equal(await called('storage_space'), 1);
  assert.equal(await called('storage_status'), 0);
  assert.match(await page.locator('.notification-card').allTextContents().then(a => a.join(' ')), fr ? /stockage de l’appareil/ : /Device storage is low/);
  await page.evaluate(() => window.OchatSettings.open('appearance'));
  if(await page.isVisible('#settings-section')) await page.selectOption('#settings-section','storage');
  else await page.click('#settings-tab-storage');
  await page.waitForSelector('#storage-warning');
  assert.equal(await page.locator('#settings-tab-storage').textContent(), fr ? 'Stockage' : 'Storage');
  assert.equal(await page.locator('#storage-mode').inputValue(), 'unlimited');
  assert.equal(await page.locator('#storage-rooms bdi').first().textContent(), 'Private room');
  await page.selectOption('#storage-mode','custom');
  await page.fill('#storage-limit','1');
  await page.click('#storage-apply');
  await page.waitForSelector('#storage-applied');
  assert.equal(await page.locator('#storage-usage').textContent(), fr ? '13 Mio / 1 Mio' : '13 MiB / 1 MiB');
  assert.equal(await page.isVisible('#storage-paused'), true);
  assert.equal(await page.locator('#settings-dirty').textContent(), '');
  await page.evaluate(()=>{toast('Image quota reached. Increase the limit in Settings > Storage.');});
  assert.match((await page.locator('.notification-card').allTextContents()).join(' '), fr ? /Réglages > Stockage/ : /Settings > Storage/);
  const overflow = await page.locator('#settings-dialog .settings-content').evaluate(el=>el.scrollWidth-el.clientWidth);
  assert.ok(overflow <= 2, 'Storage overflows by '+overflow+' px at '+width+' px');
  await page.click('#storage-export');
  assert.equal(await called('export_backup'),1);
  assert.match((await page.locator('.notification-card').allTextContents()).join(' '), fr ? /cette version d’Ochat/ : /this version of Ochat/);
  await page.click('#settings-cancel');
  await page.evaluate(()=>lockAccount());
  assert.equal(await page.locator('#storage-rooms').textContent(), '');
  assert.equal(await page.locator('#storage-limit').inputValue(), '');
  await page.click('#auth-import');
  const submit = page.locator('#import-form [type=submit]');
  await page.click('#choose-backup');
  assert.ok(await submit.isEnabled());
  await page.click('#choose-backup');
  assert.ok(await submit.isDisabled());
  assert.doesNotMatch(await page.locator('#backup-file-name').textContent(), /synthetic/);
  await page.click('#choose-backup');
  await page.click('#auth-back');
  assert.equal(await called('clear_backup_selection'), 1);
  await page.evaluate(()=>window.__finishChoosing('late.ochat'));
  assert.ok(await submit.isDisabled());
  assert.doesNotMatch(await page.locator('#backup-file-name').textContent(), /late/);
  assert.deepEqual(errors,[]);
  await page.close();
}

(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true,channel:process.env.OCHAT_QA_BROWSER || 'msedge'});
    await run(browser, 320, 620, 'fr-FR', true);
    await run(browser, 800, 1080, 'en-US', true);
    await run(browser, 1280, 800, 'fr-FR', false);
    console.log('Storage settings and backup selection passed in desktop, phone and tablet simulations.');
  } finally { await browser?.close(); server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
