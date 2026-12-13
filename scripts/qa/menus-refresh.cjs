/* Edge only, synthetic IPC. Run once with --before to record a baseline,
   then without flags to verify the refreshed menus and retain both galleries. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture, server } = require('./visual.cjs');

const before = process.argv.includes('--before');
const output = path.resolve(__dirname, '../../releases/reports/menus-refresh', before ? 'before' : 'after');
const failures = [];

function extraFixtures() {
  const invoke = window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke = async (command, args) => {
    if (command === 'room_management') {
      const { id, peers } = await invoke('snapshot');
      return {
        owner: id, members: peers, invitations: [], permissions: { invitations: true },
        policy: { roles: { [peers[0].id]: 'administrator' } }
      };
    }
    if (command === 'list_friends' && window.__menuLongList) {
      return [...await invoke(command, args), ...Array.from({ length: 16 }, (_, index) => ({
        peer: index.toString(16).padStart(8, '0').repeat(8), name: 'Fictional ' + (index + 1), status: 'accepted'
      }))];
    }
    return invoke(command, args);
  };
}

// Use the original dimensions, including the native window controls moved
// into the top layer by features.js. A visible menu can still be occluded.
function geometry(root) {
  const box = root.getBoundingClientRect();
  const chrome = document.querySelector('.app-header').getBoundingClientRect();
  const active = document.activeElement;
  const activeBox = active.getBoundingClientRect();
  const outside = [];
  for (const control of root.querySelectorAll('button:not(:disabled),input:not(:disabled),summary,h2')) {
    if (control.closest('.app-header') || !control.getClientRects().length) continue;
    const b = control.getBoundingClientRect();
    if (b.height <= 1 || b.width <= 1) continue;
    if (b.left < -1 || b.right > innerWidth + 1 || (b.top < chrome.bottom - 1 && root.scrollTop === 0)) {
      outside.push(control.id || control.textContent.trim().slice(0, 40));
    }
  }
  return {
    left: Math.round(box.left), top: Math.round(box.top),
    right: Math.round(box.right), bottom: Math.round(box.bottom),
    overflow: Math.max(0, root.scrollWidth - root.clientWidth), outside,
    focus: active?.id || active?.className || active?.tagName,
    focusInside: root.contains(active) && !active.closest('.app-header'),
    focusVisible: active.contains(document.elementFromPoint(
      activeBox.x + activeBox.width / 2, activeBox.y + activeBox.height / 2)),
    visible: box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1
  };
}

async function check(browser, origin, width, theme, language) {
  const height = width === 480 ? 520 : 800;
  const name = `${language}-${theme}-${width}x${height}`;
  const folder = path.join(output, name);
  fs.mkdirSync(folder, { recursive: true });
  const page = await browser.newPage({
    viewport: { width, height }, colorScheme: theme, locale: language === 'fr' ? 'fr-FR' : 'en-US',
    reducedMotion: 'reduce', serviceWorkers: 'block'
  });
  const shots = {}, errors = [];
  const at = selector => page.locator(selector).first();
  const key = value => page.keyboard.press(value);
  const frame = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const navigation = at('#navigation-dialog');
  const conversation = at('#room-conversation-tabs .conversation-tab');
  const options = at('#room-conversation-tabs .tab-more');
  const message = at('#timeline article.message');
  const tools = at('#message-tools-dialog');
  const report = (ok, issue) => { if (!ok) errors.push(issue); };
  page.setDefaultTimeout(3200);
  page.on('pageerror', error => errors.push(error.message));

  async function load() {
    await page.goto(origin);
    await page.waitForFunction(() => document.body.dataset.qaReady === 'true' || window.__qaError);
    assert.equal(await page.evaluate(() => window.__qaError), undefined);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('html').getAttribute('lang'), language);
  }
  async function sidebar(open = true) {
    if (open && !await navigation.isVisible()) await at('#navigation-toggle').click();
    if (!open && width === 480 && await navigation.isVisible()) await key('Escape');
    await navigation.waitFor({ state: open || width !== 480 ? 'visible' : 'hidden' });
  }
  async function capture(id, menu, focusInside = true) {
    await menu.waitFor();
    await frame();
    const geometryReport = await menu.evaluate(geometry);
    shots[id] = geometryReport;
    await page.screenshot({ path: path.join(folder, id + '.png'), animations: 'disabled' });
    const { visible, overflow, outside, focus } = geometryReport;
    report(visible && overflow <= 1 && !outside.length, id + ' bounds ' + JSON.stringify(geometryReport));
    if (focusInside) report(geometryReport.focusInside && geometryReport.focusVisible, id + ' focus outside visible menu (' + focus + ')');
  }
  async function dismiss(id, menu, opener) {
    await key('Escape');
    await menu.waitFor({ state: 'hidden' });
    await frame();
    if (opener) {
      report(await opener.evaluate(el => el === document.activeElement), id + ' did not return focus to opener');
      report(await opener.getAttribute('aria-expanded') !== 'true', id + ' still expanded');
    }
  }
  async function navigate(id, menu) {
    const focused = () => menu.evaluate(el => [...el.querySelectorAll('button:not(:disabled)')]
      .filter(b => !b.closest('.app-header') && b.getClientRects().length).indexOf(document.activeElement));
    const start = await focused();
    await key('ArrowDown');
    const next = await focused();
    await key('ArrowUp');
    report(start >= 0 && next >= 0 && start !== next && await focused() === start, id + ' arrow navigation failed');
  }
  async function disclosure(id, trigger, menu, above = false) {
    await trigger.press('Enter');
    await menu.waitFor();
    await frame();
    if (!before) {
      await key('ArrowDown');
      await navigate(id, menu);
      if (above) {
        const [buttonBox, menuBox] = await Promise.all([trigger.boundingBox(), menu.boundingBox()]);
        report(menuBox.y + menuBox.height <= buttonBox.y + 1, id + ' did not open above the last row');
      }
    }
    await capture(id, menu, !before);
    await dismiss(id, menu, trigger);
  }
  async function exercise(id, task) {
    try { await task(); }
    catch (error) {
      errors.push(id + ' ' + error.message.split('\n')[0]);
      await load();
    }
  }
  try {
    await page.route('**/*', route =>
      route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.addInitScript({ content: `(${fixture})(${JSON.stringify(theme)});(${extraFixtures})();` });
    await load();
    await exercise('conversation', async () => {
      await sidebar();
      const menu = at('#conversation-options');
      await conversation.hover();
      await options.click();
      await capture('conversation', menu);
      report(await at('#option-pin').isVisible(), 'Missing favorite action');
      report(await at('#option-remove').isVisible(), 'Missing remove action');
      if (!before) {
        await navigate('conversation', menu);
        report(await options.getAttribute('aria-expanded') === 'true', 'Conversation options missing expanded state');
      }
      await dismiss('conversation', menu, options);
      await conversation.focus();
      await key('Shift+F10');
      await menu.waitFor();
      await dismiss('conversation keyboard', menu, conversation);
      if (!before) {
        await options.press('Enter');
        await menu.waitFor();
        await at('#option-close').press('Enter');
        await menu.waitFor({ state: 'hidden' });
        await frame();
        report(await options.evaluate(el => el === document.activeElement), 'Keyboard close lost the options trigger');
      }
      await conversation.click({ button: 'right' });
      await menu.waitFor();
      if (before) await dismiss('conversation context', menu);
      else {
        await page.mouse.click(width - 4, height - 4);
        await menu.waitFor({ state: 'hidden' });
        report(await conversation.evaluate(el => el === document.activeElement), 'Context menu lost focus');
      }
      await sidebar();
      const direct = at('#private-conversation-tabs .conversation-tab');
      const trigger = at('#private-conversation-tabs .tab-more');
      if (!await direct.isVisible()) await at('#friends-button').click();
      await direct.hover();
      await trigger.click();
      await capture('private', menu);
      await dismiss('private', menu, trigger);
      if (!before) {
        await direct.hover();
        await trigger.click();
        await at('#option-remove').click();
        const confirm = at('#confirm-dialog');
        await confirm.waitFor();
        report((await at('#confirm-title').textContent()).includes('Maya'), 'Wrong private conversation for remove confirmation');
        await dismiss('private removal confirmation', confirm);
      }
      await sidebar();
      if (await at('#spaces-groups').isVisible()) await at('#spaces-groups').click();
    });
    for (const [id, control, popup] of [
      ['create', '#conversation-create-toggle', '#conversation-create-menu'],
      ['status', '#account-menu-toggle', '#account-status-menu'],
      ['composer', '#composer-add', '#composer-add-menu']
    ]) await exercise(id, async () => {
      await sidebar(id !== 'composer');
      const opener = at(control), menu = at(popup);
      await opener.press('Enter');
      await capture(id, menu);
      report(await opener.getAttribute('aria-expanded') === 'true', id + ' missing expanded state');
      await navigate(id, menu);
      await dismiss(id, menu, opener);
      await opener.click();
      await menu.waitFor();
      if (id === 'composer') await at('#message').click();
      else await page.mouse.click(width === 480 ? 25 : 16, 49);
      await menu.waitFor({ state: 'hidden' });
    });
    await exercise('channel', async () => {
      await sidebar();
      const edit = at('.channel-manage'), editor = at('#channel-editor-dialog');
      await at('.channel-select').hover();
      await edit.click();
      await capture('channel', editor);
      if (language === 'fr') report(!/Edit channel/i.test(await at('#channel-editor-title').textContent()), 'Untranslated Edit channel');
      await dismiss('channel', editor, edit);
      const add = at('.channel-add');
      await add.press('Enter');
      await capture('channel-create', editor);
      if (language === 'fr') report(!/Create channel/i.test(await at('#channel-editor-title').textContent()), 'Untranslated Create channel');
      await dismiss('channel-create', editor, add);
    });
    await exercise('room', async () => {
      await sidebar(false);
      const opener = at('#room-actions-toggle'), menu = at('#room-actions-dialog');
      await opener.click();
      await capture('room', menu);
      if (!before) {
        await navigate('room', menu);
        report(await opener.getAttribute('aria-expanded') === 'true', 'Room actions missing expanded state');
        const risk = at('#room-actions-risk'), back = at('#room-actions-back');
        await risk.waitFor();
        if (language === 'fr') report(!/Leave or delete|Delete options/.test(await risk.textContent()), 'Untranslated sensitive action');
        report(!await at('#forget-room').isVisible(), 'Sensitive actions exposed in main menu');
        await risk.press('Enter');
        await back.waitFor();
        await capture('room-sensitive', menu);
        if (language === 'fr') report((await back.textContent()).trim() !== 'Back', 'Untranslated back action');
        report(await at('#forget-room').isVisible(), 'Sensitive actions missing');
        await key('Escape');
        await risk.waitFor();
        report(await menu.isVisible() && await risk.evaluate(el => el === document.activeElement), 'Escape did not return to risk opener');
        report((await menu.evaluate(geometry)).focusVisible, 'Escape left focus offscreen');
        await risk.click();
        await back.click();
        await risk.waitFor();
        await risk.press('ArrowRight');
        await back.waitFor();
        await back.press('ArrowLeft');
        await risk.waitFor();
      }
      await dismiss('room', menu, opener);
      if (!before) {
        await opener.press('Enter');
        await menu.waitFor();
        await menu.locator('.menu-dismiss').press('Enter');
        await menu.waitFor({ state: 'hidden' });
        await frame();
        report(await opener.evaluate(el => el === document.activeElement), 'Keyboard close lost the room trigger');
      }
    });
    await exercise('notifications', async () => {
      await sidebar(false);
      const opener = at('#room-actions-toggle');
      await opener.press(before ? 'Enter' : 'ArrowDown');
      await at('#room-notifications-button').click();
      const dialog = at('#room-notifications-dialog');
      await capture('notifications', dialog);
      if (language === 'fr') report(!/not temporarily paused/.test(await dialog.innerText()), 'Untranslated notification status');
      await dismiss('notifications', dialog, opener);
    });
    for (const [id, action, dialogId, loaded] of [
      ['organize', 'organize-conversation', 'conversation-organization', '#organization-nickname'],
      ['roles', 'room-access-button', 'room-management', '#role-members select'],
      ['invitations', 'invite-button', 'room-management', '#create-controlled-invite:enabled']
    ]) await exercise(id, async () => {
      await sidebar(false);
      const opener = at('#room-actions-toggle'), dialog = at('#' + dialogId);
      await opener.click();
      await at('#' + action).click();
      await at(loaded).waitFor();
      await capture(id, dialog);
      if (width === 480 && (id === 'invitations' || id === 'roles')) {
        const action = at(id === 'invitations' ? '#create-controlled-invite' : '#save-room-access');
        await action.focus();
        await action.scrollIntoViewIfNeeded();
        await capture(id + '-lower', dialog);
      }
      await dismiss(id, dialog, opener);
    });
    await exercise('history-cancel', async () => {
      await sidebar(false);
      const opener = at('#room-actions-toggle'), confirm = at('#confirm-dialog');
      const initialCount = await page.locator('#timeline article.message').count();
      await opener.click();
      if (!before) await at('#room-actions-risk').click();
      await at('#clear-history').click();
      await capture('history-cancel', confirm);
      // Exercise Cancel, never the confirming button, even on the synthetic bridge.
      await confirm.locator('.close-dialog').click();
      await confirm.waitFor({ state: 'hidden' });
      await frame();
      report(await page.locator('#timeline article.message').count() === initialCount, 'Cancel changed the history');
      report(await opener.evaluate(el => el === document.activeElement), 'Cancel did not restore the room trigger');
    });
    await exercise('message', async () => {
      await sidebar(false);
      await message.click({ button: 'right' });
      await capture('message', tools);
      await navigate('message', tools);
      await dismiss('message', tools);
      await message.focus();
      await key('Shift+F10');
      await tools.waitFor();
      await dismiss('message keyboard', tools, message);
      const own = at('#timeline article.message.own');
      await own.hover();
      const more = own.locator('.message-toolbar button').last();
      await more.click();
      await capture('message-own', tools);
      await dismiss('message-own', tools, more);
    });
    await exercise('emoji', async () => {
      await sidebar(false);
      const emoji = at('#emoji-dialog');
      await at('#emoji-button').click();
      await capture('emoji', emoji, false);
      await dismiss('emoji', emoji);
    });
    await exercise('profile', async () => {
      await sidebar(false);
      const author = at('#timeline .message-author');
      await author.click();
      const opener = at('#profile-more summary'), menu = at('#profile-more-menu');
      await disclosure('profile', opener, menu);
      await dismiss('profile', at('#floating-profile'));
      if (width === 480) {
        // The visual fixture owns this in-memory data. Wrap the sample text
        // across more lines so there is no space below the profile's trigger.
        await page.evaluate(async () => {
          const sample = await window.__TAURI__.core.invoke('snapshot');
          sample.peers[0].bio = 'Designer, maker, night owl. I am testing this profile with a longer description to check the layout of options on compact desktop windows. Ask me about notes, sketches and collaboration.';
        });
        await author.click();
        await disclosure('profile-above', opener, menu, true);
        await dismiss('long profile', at('#floating-profile'));
      }
    });
    await exercise('friend', async () => {
      await sidebar();
      await page.evaluate(() => { window.__menuLongList = true; });
      await at('#friends-button').click();
      if (width === 480 && await navigation.isVisible()) await at('#spaces-directory').click();
      const rows = page.locator('.friend-more');
      await rows.nth(16).waitFor();
      await disclosure('friend', rows.first().locator('summary'), rows.first().locator('.friend-more-content'));
      const last = rows.last();
      await last.evaluate(el => el.scrollIntoView({ block: 'end' }));
      await disclosure('friend-above', last.locator('summary'), last.locator('.friend-more-content'), true);
    });
    const destructive = await page.evaluate(() => window.__qaCalls.map(c => c.command)
      .filter(c => ['forget_room', 'leave_room', 'delete_room', 'clear_history', 'delete_history', 'edit_channel',
        'create_channel', 'create_controlled_invitation', 'save_room_roles'].includes(c)));
    report(!destructive.length, 'Unexpected action ' + destructive.join(', '));
  } catch (error) {
    errors.push(error.message);
  } finally {
    await page.close();
    fs.writeFileSync(path.join(folder, 'checks.json'), JSON.stringify({ shots, errors }, null, 2));
    if (errors.length) failures.push({ name, errors });
    console.log(name, Object.keys(shots).length + ' captures', errors);
  }
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    for (const language of ['fr', 'en']) for (const theme of ['dark', 'light']) {
      for (const width of [1180, 480]) await check(browser, origin, width, theme, language);
    }
    if (!before && failures.length) process.exitCode = 1;
    console.log(output);
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
