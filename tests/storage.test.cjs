const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const flush = () => new Promise(resolve => setImmediate(resolve));
const MiB = 1024 ** 2;

async function setup(t) {
  const {Window} = await import('happy-dom');
  const w = new Window({settings:{enableJavaScriptEvaluation:true, suppressInsecureJavaScriptEnvironmentWarning:true}});
  const html = fs.readFileSync('ui/index.html', 'utf8');
  const section = html.match(/<section data-settings-panel="storage"[\s\S]*?<\/section>/)[0];
  w.document.body.innerHTML = '<dialog id="settings-dialog" open>' + section + '<button id="export-backup"></button></dialog>';
  const $ = id => w.document.getElementById(id);
  const fixture = {
    quota_bytes:null, used_bytes:6 * MiB, image_bytes:5 * MiB, favorite_bytes:MiB, favorite_count:1,
    free_bytes:3000 * MiB, total_bytes:4000 * MiB, low_space:false,
    rooms:[{name:'Private', bytes:MiB, count:1}, {name:'<img src=x>', bytes:4 * MiB, count:7}]
  };
  const calls = [], notices = [];
  w.invoke = async (command, args) => {
    calls.push([command,args?.bytes]);
    if(command === 'set_storage_quota') fixture.quota_bytes = args.bytes;
    return structuredClone(fixture);
  };
  w.toast = (...args) => { notices.push(args); return () => notices.push('dismiss'); };
  const event = type => new w.Event(type, {bubbles:true});
  const input = (id, value) => {
    $(id).value = value;
    $(id).dispatchEvent(event(id === 'storage-mode' ? 'change' : 'input'));
  };
  w.eval(fs.readFileSync('ui/storage.js', 'utf8'));
  const app = w.OchatStorage;
  t.after(() => { app.reset(); return w.happyDOM.close(); });
  return {w, $, app, fixture, calls, notices, input, event};
}

test('Storage reads usage on demand, applies whole MiB independently, preserves images and supports no limit', async t => {
  const {w, $, app, calls, input, event} = await setup(t);
  app.accountOpened();
  await app.show();
  await app.show();
  assert.deepEqual(calls.map(c=>c[0]), ['storage_space','storage_status']);
  assert.equal($('storage-mode').value, 'unlimited');
  assert.equal($('storage-disk').textContent, 'Free space on device · 2.93 GiB out of 3.91 GiB');
  assert.equal($('storage-favorites-size').textContent, '1 image · 1 MiB');
  assert.equal($('storage-rooms').firstChild.firstChild.textContent, '<img src=x>');
  assert.equal($('storage-rooms').querySelector('img'), null);
  input('storage-mode', 'custom');
  for(const raw of ['', '0', '-1', '+3', '4.5', '12e2', '8589934592']) {
    input('storage-limit', raw);
    assert.ok($('storage-apply').disabled, raw);
  }
  input('storage-limit', '8589934591');
  await $('storage-apply').onclick();
  assert.deepEqual(calls.at(-1), ['set_storage_quota', 8589934591 * MiB]);
  input('storage-limit', '1');
  await $('storage-refresh').onclick();
  assert.equal($('storage-limit').value, '1');
  await $('storage-apply').onclick();
  assert.deepEqual(calls.at(-1), ['set_storage_quota', MiB]);
  assert.ok(!$('storage-applied').hidden && !$('storage-paused').hidden);
  assert.equal($('storage-rooms').children.length, 2);
  w.document.documentElement.lang = 'fr';
  w.dispatchEvent(event('ochat-language'));
  assert.equal($('storage-usage').textContent, '6 Mio / 1 Mio');
  assert.equal($('storage-disk').textContent, 'Espace disponible sur l’appareil · 2,93 Gio sur 3,91 Gio');
  input('storage-mode', 'unlimited');
  await $('storage-apply').onclick();
  assert.deepEqual(calls.at(-1), ['set_storage_quota', null]);
  assert.ok($('storage-meter').hidden && $('storage-paused').hidden);
  app.reset();
  assert.equal($('storage-limit').value, '');
  assert.equal($('storage-rooms').childElementCount, 0);
  for(const id of ['storage-favorites-size','storage-images-size','storage-disk','storage-usage']) assert.equal($(id).textContent,'');
});

test('Lock discards in-flight account results, errors and low-space warnings', async t => {
  const {w, $, app, notices, fixture} = await setup(t);
  app.accountOpened();
  await app.show();
  const pending = [];
  w.invoke = () => new Promise(resolve => pending.push(resolve));
  const loading = $('storage-refresh').onclick();
  app.reset();
  app.accountOpened();
  app.reset();
  assert.equal(pending.length, 2);
  for(const resolve of pending) resolve({...fixture, low_space:true});
  await loading;
  await flush();
  assert.equal($('storage-rooms').textContent, '');
  assert.equal($('storage-disk').textContent, '');
  assert.equal($('storage-mode').disabled, true);
  assert.equal(notices.length, 0);
});

test('Low-space checks run once per two visible minutes or on return, with one alert per episode', async t => {
  const {w, app, notices, calls, fixture, event} = await setup(t);
  let now = 0, hidden = false, callback;
  Object.defineProperty(w.document, 'hidden', {get: () => hidden});
  w.Date = class extends Date { static now() { return now; } };
  w.setTimeout = (fn, delay) => { callback = fn; assert.ok(delay > 0 && delay <= 120000); return 1; };
  w.clearTimeout = () => { callback = null; };
  const visible = value => { hidden = !value; w.document.dispatchEvent(event('visibilitychange')); };
  app.accountOpened();
  await flush();
  assert.equal(notices.length, 0);
  now += 60_000;
  visible(false); visible(true);
  assert.equal(calls.length, 1);
  now += 60_000;
  fixture.low_space = true;
  callback();
  await flush();
  assert.equal(notices[0][1], 'warning');
  visible(false);
  assert.equal(callback, null);
  now += 300_000;
  visible(true);
  await flush();
  assert.equal(calls.length, 3);
  assert.equal(notices.length, 1);
  fixture.low_space = false;
  now += 120_000;
  callback();
  await flush();
  assert.equal(notices.at(-1), 'dismiss');
  assert.ok(calls.every(([name]) => name === 'storage_space'));
  app.reset();
  assert.equal(callback, null);
});
