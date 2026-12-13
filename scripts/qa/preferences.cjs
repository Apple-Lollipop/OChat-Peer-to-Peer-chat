/* Synthetic Edge gallery. With no arguments capture the default first, then test all combinations.
   One viewport: node scripts/qa/preferences.cjs 480 light en 520
   Named options: --width=1180 --theme=dark --language=fr --height=800 [--all] */
const { fixture, server } = require('./visual.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

const output = path.resolve(__dirname, '../../releases/reports/preferences-v2');
const sections = ['appearance', 'profile', 'audio', 'notifications', 'privacy', 'shortcuts', 'workspace', 'account'];
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    width: { type: 'string' }, theme: { type: 'string' }, language: { type: 'string' },
    height: { type: 'string' }, all: { type: 'boolean' }
  }
});
const width = Number(values.width ?? positionals[0] ?? 1180);
const theme = values.theme ?? positionals[1] ?? 'dark';
const language = values.language ?? positionals[2] ?? 'fr';
const height = Number(values.height ?? positionals[3] ?? (width === 480 ? 520 : 800));
assert.ok(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0);
assert.ok(['light', 'dark'].includes(theme) && ['en', 'fr'].includes(language));
const jobs = [{ width, height, theme, language }];
if (values.all || process.argv.length === 2) {
  for (const [width, height] of [[480, 520], [1180, 800]]) {
    for (const language of ['fr', 'en']) for (const theme of ['dark', 'light']) {
      jobs.push({ width, height, theme, language });
    }
  }
}

function install(seed, theme) {
  seed(theme);
  const invoke = window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke = async (command, args) => {
    if (command === 'discord_webhook_status') return { configured: false, enabled: false };
    if (command === 'privacy_dashboard') return {
      tor_enabled: false, relay_enabled: true, blocked: [], sessions: await invoke('room_snapshots')
    };
    if (command === 'peer_verification') return {
      peer: args.peer, verified: false, fingerprint: '0000 1111 2222 3333'
    };
    return invoke(command, args);
  };
}

function measure() {
  const dialog = document.querySelector('#settings-dialog');
  const panel = dialog.querySelector('.settings-content');
  const tabs = [...dialog.querySelectorAll('[data-settings-panel]')].filter(el => el.getClientRects().length);
  const clipped = [dialog, panel, ...tabs]
    .filter(el => el.scrollWidth > el.clientWidth + 1)
    .map(el => [el.id || el.className, el.scrollWidth - el.clientWidth]);
  const actions = ['settings-save', 'settings-cancel'].filter(id => {
    const node = document.getElementById(id);
    if (!node) return true;
    const box = node.getBoundingClientRect();
    return !box.width || !box.height || box.left < 0 || box.top < 0 ||
      box.right > innerWidth || box.bottom > innerHeight ||
      !node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  return { visible: tabs.map(el => el.dataset.settingsPanel), clipped, actions, height: panel.clientHeight };
}

async function checkKeyboard(page, job) {
  const narrow = job.width <= 820 || job.height <= 590;
  const dialog = page.locator('#settings-dialog');
  const selector = page.locator('#settings-section');
  const search = page.locator('#settings-search');
  const results = page.locator('#settings-results');
  const current = () => selector.inputValue();
  const focused = () => page.evaluate(() => document.activeElement.id);
  assert.equal(await selector.isVisible(), narrow, 'Unexpected compact selector');
  assert.equal(await dialog.locator('.settings-nav').isVisible(), !narrow, 'Unexpected sidebar');
  if (!narrow) {
    await page.locator('#settings-tab-account').focus();
    for (const [key, section] of [['Home','profile'], ['ArrowDown','appearance'], ['ArrowUp','profile'], ['End','account']]) {
      await page.keyboard.press(key);
      assert.equal(await current(), section);
      assert.equal(await focused(), 'settings-tab-' + section);
    }
  }
  await page.keyboard.press('Control+f');
  assert.equal(await focused(), 'settings-search', 'Ctrl+F must focus the settings search');
  await search.fill('theme');
  const first = results.locator('button').first();
  await first.waitFor();
  const hit = await first.evaluate(node => {
    const box = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  assert.ok(hit, 'Settings search result is obscured');
  await page.keyboard.press('ArrowDown');
  assert.ok(await first.evaluate(el => el === document.activeElement), 'Down must select the first result');
  await page.keyboard.press('Escape');
  assert.ok(await dialog.isVisible(), 'Escape closed settings instead of the search results');
  assert.equal(await search.inputValue(), '');
  assert.equal(await focused(), 'settings-search');
  // Search without accents, then verify navigation into collapsed sections.
  await search.fill(job.language === 'fr' ? 'opacite' : 'opacity');
  await page.keyboard.press('Enter');
  assert.equal(await current(), 'appearance');
  assert.equal(await focused(), 'window-opacity');
  await page.keyboard.press('Control+f');
  await search.fill(job.language === 'fr' ? 'raccourci du micro' : 'microphone keyboard');
  await page.keyboard.press('Enter');
  assert.equal(await current(), 'shortcuts');
  assert.equal(await focused(), 'microphone-shortcut-input');
  assert.ok(await page.locator('#audio-shortcuts').evaluate(el => el.open));
  await page.locator('#microphone-shortcut').click();
  await page.waitForFunction(() => document.getElementById('microphone-shortcut-input') === document.activeElement);
  await page.keyboard.press('Control+Shift+M');
  assert.match(await page.locator('#microphone-shortcut-input').inputValue(), /Control\+Shift\+(Key)?M/);
  assert.ok(await page.locator('#settings-dirty').textContent());
  if(job.language==='fr')assert.match(await page.locator('#shortcut-status').textContent(),/Enregistrez/);
  await page.locator('#clear-microphone-shortcut').click();
  assert.equal(await page.locator('#microphone-shortcut-input').inputValue(), '');
  assert.equal(await page.locator('#shortcut-status').textContent(), '');
  assert.ok(await dialog.isVisible());
}

async function capture(browser, origin, job, folder) {
  const { width, height, theme, language } = job;
  const page = await browser.newPage({
    viewport: { width, height }, colorScheme: theme, locale: language === 'fr' ? 'fr-FR' : 'en-US',
    reducedMotion: 'reduce', serviceWorkers: 'block'
  });
  const errors = [], report = {};
  page.setDefaultTimeout(7500);
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route('**/*', route =>
      route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.addInitScript({ content: `(${install})((${fixture}), ${JSON.stringify(theme)});` });
    await page.goto(origin);
    await page.waitForFunction(() => document.body.dataset.qaReady === 'true' || window.__qaError);
    assert.equal(await page.evaluate(() => window.__qaError), undefined);
    if (!await page.locator('#settings-button').isVisible()) await page.locator('#navigation-toggle').click();
    await page.locator('#settings-button').click();
    await page.locator('#settings-dialog').waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('html').getAttribute('lang'), language);
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
    for (const section of sections) {
      const chooser = page.locator('#settings-section');
      if (await chooser.isVisible()) await chooser.selectOption(section);
      else await page.locator(`[data-settings-tab="${section}"]`).click();
      await page.locator(`[data-settings-panel="${section}"]`).waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const top = await page.evaluate(measure);
      await page.screenshot({ path: path.join(folder, section + '.png'), animations: 'disabled' });
      await page.locator('.settings-content').evaluate(el => { el.scrollTop = el.scrollHeight; });
      const bottom = await page.evaluate(measure);
      report[section] = { top, bottom };
      for (const result of [top, bottom]) {
        if (result.visible.join() !== section || result.clipped.length || result.actions.length || result.height <= 0) {
          errors.push(section + ' ' + JSON.stringify(result));
        }
      }
    }
    await checkKeyboard(page, job);
    await page.locator('#settings-cancel').click();
    await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
  } catch (error) {
    errors.push(error.message);
    throw error;
  } finally {
    fs.writeFileSync(path.join(folder, 'checks.json'), JSON.stringify({ ...job, report, errors }, null, 2));
    await page.close();
  }
  assert.deepEqual(errors, [], folder);
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const done = new Set();
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    for (const job of jobs) {
      const folder = path.join(output, `${job.language}-${job.theme}-${job.width}x${job.height}`);
      if (done.has(folder)) continue;
      done.add(folder);
      fs.mkdirSync(folder, { recursive: true });
      try {
        await capture(browser, origin, job, folder);
        console.log('8 sections passed in ' + folder);
      } catch (error) {
        console.error(folder, error);
        process.exitCode = 1;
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
