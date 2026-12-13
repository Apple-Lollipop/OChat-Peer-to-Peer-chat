/* Existing accounts only. Edge uses a fresh browser context with synthetic IPC. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixture, server } = require('./visual.cjs');

const deadlineMs = 7000;
const secondaryCommands = ['get_conversation_layout', 'room_snapshots', 'list_friends'];

// Run the shared visual fixture against a separate window object. Its automatic
// login on load must not bypass the actual unlock form in this test.
function installBridge(seed, scenario) {
  const isolated = { addEventListener() {} };
  seed(isolated);
  const bridge = isolated.__TAURI__;
  const invoke = bridge.core.invoke;
  const probe = window.__unlockProbe = { attempts: 0, faults: 0 };
  bridge.core.invoke = async (command, args) => {
    if (command === 'account_status') return true;
    if (command === 'unlock_account') {
      probe.attempts++;
      if (scenario.retry && probe.attempts === 1) {
        return new Promise((resolve, reject) => {
          probe.reject = () => reject(new Error('Incorrect password'));
        });
      }
      const settings = await invoke('get_settings');
      settings.workspace = { ...settings.workspace, language: 'system' };
      return {
        settings,
        snapshot: await invoke('snapshot'),
        rooms: await invoke('list_rooms'),
        recovery_key: null
      };
    }
    if (command === scenario.command) {
      probe.faults++;
      if (scenario.hang) return new Promise(() => {});
      throw new Error('Simulated failure in ' + command);
    }
    return invoke(command, args);
  };
  window.__TAURI__ = bridge;
}

async function checkPendingAndRetry(page) {
  const form = page.locator('#unlock-form');
  const submit = form.locator('[type="submit"]');
  const password = page.locator('#unlock-password');
  const progress = page.locator('#unlock-progress');
  await password.fill('synthetic-invalid');
  await submit.click();
  await page.waitForFunction(() => !!window.__unlockProbe.reject);
  await progress.waitFor({ state: 'visible' });
  assert.ok((await progress.textContent()).trim(), 'Missing explanation while unlocking');
  assert.equal(await password.inputValue(), '');
  assert.equal(await submit.isDisabled(), true);
  // Dispatch a second submit even if the native button blocks pointer clicks.
  await form.dispatchEvent('submit', { bubbles: true, cancelable: true });
  assert.equal(await page.evaluate(() => window.__unlockProbe.attempts), 1);
  await page.evaluate(() => window.__unlockProbe.reject());
  const error = form.locator('.form-error');
  await error.waitFor({ state: 'visible' });
  assert.ok((await error.innerText()).trim(), 'Incorrect password must show a visible error');
  assert.equal(await submit.isEnabled(), true);
  assert.equal(await password.inputValue(), '');
  await progress.waitFor({ state: 'hidden' });
}

async function check(browser, origin, locale, scenario) {
  const page = await browser.newPage({
    locale, viewport: { width: 1180, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block'
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  try {
    // Keep requests inside the local fixture, including during update checks.
    await page.route('**/*', route =>
      route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.addInitScript({
      content: `(${installBridge.toString()})(window => (${fixture.toString()})('dark'), ${JSON.stringify(scenario)});`
    });
    await page.goto(origin);
    const form = page.locator('#unlock-form');
    await form.waitFor({ state: 'visible' });
    assert.equal(await page.locator('html').getAttribute('lang'), locale.slice(0, 2));
    if (scenario.retry) await checkPendingAndRetry(page);

    await page.locator('#unlock-password').fill('synthetic-valid');
    const start = performance.now();
    const remaining = () => Math.max(1, Math.ceil(start + deadlineMs - performance.now()));
    await form.locator('[type="submit"]').click();
    if (scenario.command) {
      await page.waitForFunction(() => window.__unlockProbe.faults > 0, null, { timeout: remaining() });
    }
    await page.locator('#auth-dialog').waitFor({ state: 'hidden', timeout: remaining() });
    // Closing a dialog alone does not prove that the workspace is interactive.
    await page.locator('#settings-button').click({ timeout: remaining() });
    await page.locator('#settings-dialog').waitFor({ state: 'visible', timeout: remaining() });
    const elapsed = Math.round(performance.now() - start);
    assert.ok(elapsed < deadlineMs, `Workspace unavailable after ${elapsed} ms`);
    assert.equal(await page.evaluate(() => window.__unlockProbe.attempts), scenario.retry ? 2 : 1);
    assert.equal(await page.locator('#unlock-password').inputValue(), '');
    assert.deepEqual(errors, []);
    console.log(`${locale} ${scenario.retry ? 'password retry' : scenario.command + (scenario.hang ? ' pending' : ' rejected')} · ${elapsed} ms`);
  } finally {
    await page.close();
  }
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    for (const locale of ['en-US', 'fr-FR']) {
      await check(browser, origin, locale, { retry: true });
      for (const command of secondaryCommands) {
        for (const hang of [false, true]) await check(browser, origin, locale, { command, hang });
      }
    }
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
