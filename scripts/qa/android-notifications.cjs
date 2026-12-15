// Simulated permission states in the real settings UI. This script never
// requests a system permission, contacts a peer or posts a real alert.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {fixture,server} = require('./visual.cjs');

function notifications() {
  const native = window.__TAURI__.core;
  const invoke = native.invoke;
  const status = {allowed:false,active:false,remembered:false,calls:true,messages:true,silent:true,connection:true};
  const test = window.__notices = {calls:[],status,grant:false};
  native.invoke = async (command,args = {}) => {
    if(command === 'android_notification_status'){
      if(args.request) {
        test.calls.push('request');
        status.allowed = test.grant;
      } else if(args.openSettings) {
        test.calls.push('settings');
      }
      return {...status};
    }
    if(command === 'android_connection_service'){
      test.calls.push(args.enabled ? 'start' : 'stop');
      if(!status.allowed && args.enabled) throw Error('Not allowed');
      status.remembered = status.active = args.enabled;
      return {...status};
    }
    if(command === 'test_notification'){
      test.calls.push('test');
      return status.allowed ? 'requested' : 'denied';
    }
    return invoke(command,args);
  };
}

async function check(browser,locale) {
  const page = await browser.newPage({
    locale,viewport:{width:360,height:720},isMobile:true,hasTouch:true,reducedMotion:'reduce',
    userAgent:'Mozilla/5.0 (Linux; Android 15; Test) AppleWebKit/537.36 Chrome/141 Mobile Safari/537.36'
  });
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.addInitScript({content:'('+fixture.toString()+')("light");('+notifications.toString()+')();'});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady);
  assert.equal(await page.evaluate(()=>window.__qaError),undefined);
  await page.evaluate(()=>window.OchatSettings.open('notifications'));
  const allow = page.locator('#android-notification-access');
  const connection = page.locator('#android-connection-service');
  await allow.waitFor({state:'visible'});
  assert.equal(await allow.innerText(), locale === 'fr-FR' ? 'Autoriser les notifications' : 'Allow notifications');
  assert.doesNotMatch(await page.locator('#settings-panel-notifications').innerText(),/Windows|Desktop notifications/);
  assert.ok(await page.locator('#test-notification').isDisabled());
  assert.ok(await connection.isDisabled());
  assert.ok(await page.locator('#sound-volume').isVisible());
  assert.ok(await page.locator('#message-sound').isVisible());
  assert.ok(await page.locator('#ringtone').isVisible());
  const calls = () => page.evaluate(()=>window.__notices.calls);
  assert.deepEqual(await calls(),[]);
  await allow.tap();
  assert.ok(await connection.isDisabled());
  assert.ok(await allow.isVisible());
  await page.tap('#android-notification-settings');
  await page.evaluate(()=>window.__notices.grant = true);
  await allow.tap();
  await allow.waitFor({state:'hidden'});
  await page.tap('#test-notification');
  await page.waitForFunction(()=>document.getElementById('notification-test-status').textContent.includes('Android'));
  await connection.tap();
  assert.equal(await connection.getAttribute('aria-pressed'),'true');
  assert.match(await page.locator('#android-notification-status').innerText(),/active/);
  await connection.tap();
  assert.equal(await connection.getAttribute('aria-pressed'),'false');
  assert.deepEqual(await calls(),['request','settings','request','test','start','stop']);
  await page.evaluate(()=>{
    window.__notices.status.connection = false;
    window.dispatchEvent(new Event('focus'));
  });
  assert.ok(await connection.isDisabled());
  assert.ok(await page.locator('#test-notification').isEnabled());
  // A blocked channel must never leave the saved opt-in impossible to revoke.
  await page.evaluate(()=>{
    window.__notices.status.remembered = true;
    window.dispatchEvent(new Event('focus'));
  });
  await page.waitForFunction(()=>document.getElementById('android-connection-service').getAttribute('aria-pressed')==='true');
  await connection.tap();
  assert.equal(await connection.getAttribute('aria-pressed'),'false');
  assert.equal(await page.evaluate(()=>window.__notices.status.remembered),false);
  assert.match(await page.locator('#settings-panel-notifications').innerText(), /friend requests|demandes d’ami/);
  assert.ok(await page.evaluate(()=>{
    const panel = document.getElementById('settings-panel-notifications');
    return panel.scrollWidth <= panel.clientWidth + 1;
  }));
  assert.deepEqual(errors,[]);
  await page.close();
}

(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true,channel:process.env.OCHAT_QA_BROWSER || 'msedge'});
    for (const locale of ['fr-FR','en-US']) await check(browser,locale);
    console.log('Android notification settings passed in French and English.');
  } finally { await browser?.close(); server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
