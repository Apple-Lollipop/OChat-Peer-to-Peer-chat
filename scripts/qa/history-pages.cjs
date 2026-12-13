/* Real Edge layout and scroll events over a simulated history endpoint.
 * Run from a checkout containing tag v0.0.7 with node scripts/qa/history-pages.cjs.
 * No accounts, real peers, database access or external requests are needed. */
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const {fixture, server} = require('./visual.cjs');

const root = path.resolve(__dirname, '../..');
const reportDir = path.join(root, 'releases/reports');
const baseline = 'v0.0.7';
const pageSize = 100;
const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024});

// Serve the tagged version's changed UI sources in memory, leaving the working tree alone.
function oldSources() {
  const sources = new Map();
  for (const file of git('diff', '--name-only', '--diff-filter=MD', baseline, '--', 'ui').split(/\r?\n/)) {
    const type = {'.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html'}[path.extname(file)];
    if (type) sources.set('/' + (file === 'ui/index.html' ? '' : file.slice(3)), {
      contentType: type + '; charset=utf-8', body: git('show', baseline + ':' + file)
    });
  }
  return sources;
}

// Serialize and reparse every response. Reusing the fixture's objects directly
// would hide both JSON conversion and the browser's retained copy of the data.
function installHistory({size, pageSize}) {
  const room = selectedRoom, channel = selectedChannel(), peer = state.peers[0].id;
  const entries = Array.from({length: size}, (_, i) => {
    const timestamp = 1700000000000 + Math.floor(i / 3) * 1000; // ties across page boundaries
    const id = '40000000-0000-4000-8000-' + String(i).padStart(12, '0');
    return {room, timestamp, event: {
      type: 'message', room, channel, peer, id, timestamp, name: 'Maya',
      text: 'History row ' + i + (i % 7 === 0 ? ' — wrapped text'.repeat(12) : ''),
      emojis: [], mentions: [], reply_to: null
    }};
  });
  const reference = i => ({id: entries[i].event.id, peer});
  const cursor = i => ({...reference(i), timestamp: entries[i].timestamp, notice: false});
  const index = ref => {
    const i = Number(ref.id.slice(-12));
    if (entries[i]?.event.id !== ref.id || ref.peer !== peer ||
        ('timestamp' in ref && ref.timestamp !== entries[i].timestamp) || ref.notice) {
      throw Error('Invalid reference ' + JSON.stringify(ref));
    }
    return i;
  };
  const requests = [];
  const original = window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke = async (command, args = {}) => {
    if (command === 'read_marker') return {room, channel, through: entries.at(-1).timestamp + 1, ids: []};
    if (command === 'message_by_id') return entries[index(args.reference)];
    if (command !== 'history') return original(command, args);
    if (args.room !== room || args.channel !== channel) throw Error('History requested for the wrong conversation');
    const page = args.page;
    let start = 0, end = size, mode = 'array';
    if (page) {
      if ([page.before, page.after, page.target].filter(Boolean).length > 1) throw Error('Ambiguous cursor');
      if (page.after) {
        mode = 'after';
        start = index(page.after) + 1;
        end = Math.min(size, start + pageSize);
      } else if (page.target) {
        mode = 'target';
        start = Math.max(0, index(page.target) - pageSize / 2);
        end = Math.min(size, start + pageSize);
      } else {
        mode = page.before ? 'before' : 'latest';
        if (page.before) end = index(page.before);
        start = Math.max(0, end - pageSize);
      }
    }
    const json = JSON.stringify(page ? {
      entries: entries.slice(start, end), decisions: [],
      before: start > 0 && start < end ? cursor(start) : null,
      after: end < size && start < end ? cursor(end - 1) : null
    } : entries);
    requests.push({mode, start, end, rows: end - start, bytes: new TextEncoder().encode(json).length});
    return JSON.parse(json);
  };
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const settle = async () => { await frame(); await frame(); };
  const timeline = document.getElementById('timeline');
  const rows = () => Array.from(timeline.querySelectorAll('[data-message-id]'));
  function range() {
    const nodes = rows();
    const ids = nodes.map(row => index({id: row.dataset.messageId, peer: row.dataset.peer}));
    if (!ids.length || ids.some((id, i) => id !== ids[0] + i)) {
      throw Error('Empty, duplicated, missing or unordered messages: ' + ids.join(','));
    }
    return {first: ids[0], last: ids.at(-1), rendered: ids.length};
  }
  window.historyQA = {size, room, reference, requests, timeline, rows, range, settle, frame,
    arrive: async () => {
      const last = entries.at(-1), timestamp = last.timestamp + 1000;
      const id = '40000000-0000-4000-8000-' + String(size++).padStart(12, '0');
      const event = {...last.event, id, timestamp, text: 'Live arrival while reading an older page'};
      entries.push({room, timestamp, event});
      window.historyQA.size = size;
      await handleEvent(event);
    }
  };
}

async function measure(page, session, size, legacy) {
  async function heap() {
    await session.send('HeapProfiler.collectGarbage');
    return (await session.send('Runtime.getHeapUsage')).usedSize;
  }
  const initialHeap = await heap();
  const result = await page.evaluate(async () => {
    const {requests, room, settle, range} = window.historyQA;
    requests.length = 0;
    const start = performance.now();
    await loadRoom(room);
    await settle();
    const ms = Math.round((performance.now() - start) * 10) / 10;
    return {ms, ...range(), requests};
  });
  result.heapDeltaBytes = (await heap()) - initialHeap;
  assert.equal(result.requests.length, 1, 'Expected exactly one history request per opening');
  const [request] = result.requests;
  assert.equal(request.mode, legacy ? 'array' : 'latest');
  assert.equal(request.rows, legacy ? size : pageSize);
  assert.equal(result.rendered, legacy ? 450 : pageSize);
  assert.equal(result.last, size - 1);
  return result;
}

async function traverse({pageSize}) {
  const {size, timeline, requests, rows, range, frame, settle} = window.historyQA;
  const stats = {before: 0, after: 0, maxRendered: 0, maxAnchorDriftPx: 0};
  for (const direction of ['before', 'after']) {
    const older = direction === 'before';
    const done = r => older ? r.first === 0 : r.last === size - 1;
    let previous = range();
    while (!done(previous)) {
      const count = requests.length;
      timeline.dispatchEvent(new WheelEvent('wheel', {deltaY: older ? -1 : 1}));
      timeline.scrollTop = older ? 0 : timeline.scrollHeight;
      const offset = node => node.getBoundingClientRect().top - timeline.getBoundingClientRect().top;
      const anchor = rows().find(row => row.getBoundingClientRect().bottom > timeline.getBoundingClientRect().top);
      const top = offset(anchor);
      const deadline = performance.now() + 5000;
      while (requests.length === count && performance.now() < deadline) await frame();
      await settle();
      const request = requests[count];
      if (requests.length !== count + 1 || request?.mode !== direction || request.rows !== pageSize) {
        throw Error('Unexpected request at ' + JSON.stringify({direction, previous, request, count: requests.length - count}));
      }
      const next = range();
      const advance = older ? previous.first - next.first : next.last - previous.last;
      if (advance !== pageSize || next.rendered > 400 || !anchor.isConnected) {
        throw Error('Broken page transition ' + JSON.stringify({direction, previous, next}));
      }
      const drift = Math.abs(offset(anchor) - top);
      if (drift > 1) throw Error('Reading position jumped ' + JSON.stringify({direction, previous, next, top, drift}));
      stats.maxAnchorDriftPx = Math.max(stats.maxAnchorDriftPx, drift);
      stats.maxRendered = Math.max(stats.maxRendered, next.rendered);
      stats[direction]++;
      previous = next;
    }
    timeline.scrollTop = older ? 0 : timeline.scrollHeight;
    await settle();
    const edge = (older ? rows()[0] : rows().at(-1)).getBoundingClientRect();
    const viewport = timeline.getBoundingClientRect();
    if (edge.bottom <= viewport.top || edge.top >= viewport.bottom) throw Error('End of history is not visible');
  }
  return stats;
}

async function checkTargetAndLock() {
  const {room, reference, requests, timeline, settle, range, rows} = window.historyQA;
  const target = reference(137);
  requests.length = 0;
  await jumpMessage(room, target);
  await settle();
  const row = rows().find(node => node.dataset.messageId === target.id && node.dataset.peer === target.peer);
  const center = node => { const {top, bottom} = node.getBoundingClientRect(); return (top + bottom) / 2; };
  // Highlighting a continuation reveals its author header after scrollIntoView.
  // The target must still straddle the viewport midpoint and receive keyboard focus.
  if (!row || document.activeElement !== row || Math.abs(center(row) - center(timeline)) > row.getBoundingClientRect().height / 2 ||
      requests.length !== 1 || requests[0].mode !== 'target') {
    throw Error('Target missing or off center ' + JSON.stringify({requests, range: range(), delta: row && center(row) - center(timeline)}));
  }
  const previous = range();
  await window.historyQA.arrive();
  await settle();
  if (range().last !== previous.last || document.activeElement !== row) throw Error('Live arrival broke old history');
  document.getElementById('latest-messages').click();
  const {size, frame} = window.historyQA;
  const deadline = performance.now() + 5000;
  while (rows().at(-1)?.dataset.messageId !== reference(size - 1).id && performance.now() < deadline) await frame();
  await settle();
  if (range().last !== size - 1 || requests.at(-1)?.mode !== 'latest') throw Error('Back to latest failed');

  // Hold the response until after the user locks the account.
  const original = window.__TAURI__.core.invoke;
  let release;
  window.__TAURI__.core.invoke = async (command, args) => {
    if (command === 'history' && args.page?.before) await new Promise(resolve => { release = resolve; });
    return original(command, args);
  };
  timeline.scrollTop = 0;
  const timeout = performance.now() + 5000;
  while (!release && performance.now() < timeout) await frame();
  if (!release) throw Error('No pending page before lock');
  await lockAccount();
  release();
  await settle();
  if (rows().length || unlocked) throw Error('Locked account repopulated by a late page');
  return {target: 137, liveArrival: true, backToLatest: true, lock: true};
}

async function run(browser, size, legacy, sources) {
  const page = await browser.newPage({viewport: {width: 1180, height: 850}, reducedMotion: 'reduce'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    if (legacy) await page.route('**/*', route => {
      const source = sources.get(new URL(route.request().url()).pathname);
      return source ? route.fulfill(source) : route.continue();
    });
    await page.addInitScript(fixture, 'dark');
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForFunction(() => document.body.dataset.qaReady === 'true' || window.__qaError);
    assert.equal(await page.evaluate(() => window.__qaError), undefined);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.evaluate(installHistory, {size, pageSize});
    const session = await page.context().newCDPSession(page);
    const opening = await measure(page, session, size, legacy);
    const reopening = await measure(page, session, size, legacy);
    const result = {size, source: legacy ? baseline : 'working tree', opening, reopening};
    console.log(JSON.stringify(result));
    if (!legacy && size === 5000) {
      result.scroll = await page.evaluate(traverse, {pageSize});
      console.log(JSON.stringify(result.scroll));
      result.navigation = await page.evaluate(checkTargetAndLock);
      console.log(JSON.stringify(result.navigation));
    }
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await page.close();
  }
}

async function main() {
  const sources = oldSources();
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const results = [];
    for (const size of [500, 5000, 50000]) {
      for (const legacy of [true, false]) results.push(await run(browser, size, legacy, sources));
    }
    fs.mkdirSync(reportDir, {recursive: true});
    fs.writeFileSync(path.join(reportDir, 'history-pages.json'), JSON.stringify({
      engine: 'Edge ' + browser.version(),
      method: 'One synthetic history opening and reopening per fresh page after the fixture login. Timings include a JSON round trip and two animation frames. Heap delta is used browser JS heap after GC minus pre-load heap after GC. Excludes native IPC, database, decryption and process memory.',
      results
    }, null, 2) + '\n');
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
