/* Run with "node scripts/qa/call-sounds.cjs". Edge exercises the real settings
   and call UI against an in-memory bridge. Actual cue mixing is tested in Rust. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const {fixture, server} = require('./visual.cjs');
const out = path.resolve(__dirname, '../../releases/reports/screen-share');
fs.mkdirSync(out,{recursive:true});
async function shot(page, name) {
  const prefix=await page.evaluate(() => [matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',
    innerWidth,navigator.language.slice(0,2)].join('-'));
  await page.mouse.move(8,50);
  await page.screenshot({path:path.join(out, prefix+'-'+name+'.png'),animations:'disabled'});
}

function installBridge() {
  const original = window.__TAURI__.core.invoke;
  const qa = window.__callQA = {log:[], sounds:[], saved:null, snapshot:null, captures:0};
  // Only a muted video from this canvas may play. Catch a second sound path
  // in the WebView even if a future implementation catches its own errors.
  const forbidden = name => {
    qa.sounds.push(name);
    throw new Error('Unexpected browser media access: ' + name);
  };
  window.AudioContext = class { constructor() { forbidden('AudioContext'); } };
  window.webkitAudioContext = window.AudioContext;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function() {
    if (!(this instanceof HTMLVideoElement && this.muted)) forbidden('media.play');
    return play.call(this);
  };
  Object.defineProperty(navigator, 'mediaDevices', {value:{
    getUserMedia:async () => forbidden('getUserMedia'),
    getDisplayMedia:async () => {
      qa.captures++;
      if (qa.captures === 1) throw new DOMException('Picker dismissed', 'NotAllowedError');
      const source = document.createElement('canvas');
      source.width = 960;
      source.height = 540;
      const ctx = source.getContext('2d');
      const sky=ctx.createLinearGradient(0,0,0,540);
      for (const [at,color] of [[0,'#262651'],[.4,'#9278c3'],[.67,'#ffb294'],[.72,'#b499de'],[1,'#32447f']])
        sky.addColorStop(at,color);
      ctx.fillStyle=sky;
      ctx.fillRect(0,0,960,540);
      ctx.fillStyle='#ffefda';
      for(let i=0;i<60;i++)ctx.fillRect((281*i)%960,(i*739)%161,1.8,1.8);
      ctx.beginPath();ctx.arc(616,227,64,0,2*Math.PI);ctx.fill();
      const ridge=(coords,color)=>{
        ctx.beginPath();ctx.moveTo(0,540);
        for(let i=0;i<coords.length;i+=2)ctx.lineTo(coords[i],coords[i+1]);
        ctx.lineTo(960,540);ctx.closePath();ctx.fillStyle=color;ctx.fill();
      };
      ctx.save();ctx.beginPath();ctx.rect(0,0,960,377);ctx.clip();
      ridge([0,228,190,154,340,270,458,211,545,267,598,256,778,295,960,99],'#7065a6');
      ridge([0,183,120,246,260,197,440,327,503,295,654,343,883,216,960,196],'#4b4c87');
      ridge([0,274,180,302,420,377,519,384,755,312,910,249,960,251],'#303760');
      ctx.restore();
      ctx.fillStyle='#ffdbc6a0';
      for(let i=0;i<37;i++)ctx.fillRect(582+19*Math.sin(i*17),380+i*4,71*Math.cos(i*13),1.8);
      ridge([0,348,130,411,159,409,418,506,840,551,960,519],'#1b2549');
      const stream = source.captureStream(10);
      const draw = () => {
        if (stream.getVideoTracks()[0].readyState === 'ended') return;
        ctx.fillRect(0,539,1,1);
        setTimeout(draw, 100);
      };
      draw();
      return stream;
    }
  }});
  qa.update = async patch => {
    Object.assign(qa.snapshot, patch);
    if (patch.peers) qa.snapshot.members = patch.peers;
    await handleEvent({type:'state', snapshot:structuredClone(qa.snapshot)});
  };
  window.__TAURI__.core.invoke = async (command, args={}) => {
    if (/sound|cue|^(join_voice_channel|stop_voice|set_muted|set_deafened|start_visual|stop_visual|watch_visual|save_settings|accept_call|end_call)$/.test(command))
      qa.log.push({command, args:structuredClone(args)});
    switch (command) {
      case 'preview_call_sound': return;
      case 'screen_audience': {
        qa.audienceReads=(qa.audienceReads||0)+1;
        if(qa.failAudience)throw new Error('Temporary audience read failure');
        const maya=qa.snapshot.peers[0].id;
        return {ids:qa.noViewers?[]:qa.viewers||[maya,maya],protected:true,available:true};
      }
      case 'end_share_toolbar': qa.closedShare=args.session;return;
      case 'system_audio_capabilities': return {available:innerWidth>600};
      case 'save_video_preferences': qa.video=structuredClone(args.video); return;
      case 'save_settings':
        qa.saved = structuredClone(args.settings);
        return false;
      case 'get_settings': {
        if (qa.saved) return structuredClone(qa.saved);
        // Existing account from before the screen-sharing preference existed.
        const saved = structuredClone(await original(command, args));
        delete saved.screen_share_sound;
        return saved;
      }
      case 'snapshot': if (qa.snapshot) return structuredClone(qa.snapshot); break;
      case 'room_snapshots':
        return (await original(command, args)).map(s => s.room.id === qa.snapshot?.room.id ? structuredClone(qa.snapshot) : s);
      case 'room_participants':
        if (qa.snapshot && args.room === qa.snapshot.room.id) return structuredClone(qa.snapshot.peers);
        break;
      case 'join_voice_channel':
        return qa.update({voice:true, voice_channel:args.channel, voice_session:'qa-local',
          voice_started_at:Date.now(), muted:args.muted, deafened:false});
      case 'set_muted': return qa.update({muted:args.muted});
      case 'set_deafened': return qa.update({deafened:args.deafened, muted:true});
      case 'stop_voice':
        return qa.update({voice:false, voice_session:null, voice_channel:null,
          voice_started_at:null, muted:false, deafened:false});
      case 'accept_call':
        return qa.update({voice:true, call:{...qa.snapshot.call,status:'active'}, voice_started_at:Date.now()});
      case 'end_call':
        return qa.update({voice:false, call:null, voice_started_at:null, peers:qa.snapshot.peers.map(p => ({...p,voice:false}))});
      case 'start_visual':
        return {kind:args.kind, media:qa.snapshot.voice_channel, connection:qa.snapshot.voice_session,
          session:crypto.randomUUID(), profile:args.profile, active:true};
      case 'stop_visual': case 'send_visual_packet': case 'watch_visual': return;
    }
    return original(command, args);
  };
}

async function checkPreferences(page) {
  const options = ['voice_join_sound', 'voice_leave_sound', 'screen_share_sound'];
  const boxes = options.map(key => page.locator('#' + key.replaceAll('_', '-')));
  const volume = page.locator('#sound-volume');
  const previews = () => page.evaluate(() => __callQA.log.filter(e => e.command === 'preview_call_sound').map(e => e.args));
  const expected = [];
  const open = async () => {
    if (!await page.isVisible('#settings-button')) await page.click('#navigation-toggle');
    await page.click('#settings-button');
    if (await page.isVisible('#settings-section')) await page.selectOption('#settings-section', 'notifications');
    else await page.click('[data-settings-tab="notifications"]');
  };
  const verify = async (checks, level) => {
    for (const box of boxes) await box.waitFor({state:'visible'});
    assert.deepEqual(await Promise.all(boxes.map(box => box.isChecked())), checks);
    assert.equal(await volume.inputValue(), String(level));
    assert.equal(await page.textContent('#settings-dirty'), '');
  };
  const save = async (checks, level) => {
    await page.click('#settings-save');
    await page.locator('#settings-dialog').waitFor({state:'hidden'});
    const saved = await page.evaluate(() => __callQA.saved);
    assert.deepEqual(options.map(key => saved[key]), checks);
    assert.equal(saved.sound_volume, level / 100);
    assert.equal(saved.message_sound, true);
    assert.equal(saved.ringtone, true);
    await open();
    await verify(checks, level);
  };
  await open();
  await verify([true, true, true], 35);
  await boxes[1].evaluate(box => box.scrollIntoView({block:'center'}));
  await shot(page,'sound');
  const labels = await page.locator('[data-preview-cue]').evaluateAll(nodes =>
    nodes.map(button => button.getAttribute('aria-label')));
  assert.equal(new Set(labels).size, 3);
  assert.ok(labels.every(Boolean));
  for (const [cue, level] of [['join',35], ['leave',55], ['screen',100]]) {
    if (level === 55) for (let i=0; i<4; i++) await volume.press('ArrowRight');
    if (level === 100) await volume.press('End');
    const button = page.locator('[data-preview-cue="' + cue + '"]');
    await button.waitFor({state:'visible'});
    if (cue === 'leave') await button.press('Enter');
    else await button.click();
    expected.push({cue, volume:level/100});
    assert.deepEqual(await previews(), expected);
    assert.deepEqual(await Promise.all(boxes.map(box => box.isChecked())), [true,true,true]);
    if (cue === 'join') assert.equal(await page.textContent('#settings-dirty'), '');
  }
  await volume.press('Home');
  await page.click('[data-preview-cue="screen"]');
  assert.deepEqual(await previews(), expected, 'Zero volume must not enqueue a preview');
  assert.equal(await page.evaluate(() => __callQA.saved), null);
  await page.click('#settings-cancel');
  await open();
  await verify([true, true, true], 35);
  await boxes[0].uncheck();
  await boxes[2].uncheck();
  await volume.press('ArrowRight');
  await save([false, true, false], 40);
  // An explicit preview remains available even when automatic cues are off.
  await page.click('[data-preview-cue="screen"]');
  expected.push({cue:'screen', volume:0.4});
  assert.deepEqual(await previews(), expected);
  assert.equal(await boxes[2].isChecked(), false);
  await boxes[0].check();
  await boxes[1].uncheck();
  await save([true, false, false], 40);
  await boxes[1].check();
  await boxes[2].check();
  await save([true, true, true], 40);
  await page.click('#settings-cancel');
  assert.deepEqual(await previews(), expected);
  assert.equal(await page.evaluate(() => __callQA.log.filter(e => e.command === 'save_settings').length), 3);
}

async function checkCall(page) {
  const channel = page.locator('#room-channels [data-channel="30000000-0000-4000-8000-000000000001"] .channel-select');
  const join = async () => {
    if (!await channel.isVisible()) await page.click('#navigation-toggle');
    await channel.click();
    await page.locator('#join-voice').waitFor();
  };
  await page.evaluate(() => {
    __callQA.snapshot = structuredClone(state);
    __callQA.log = [];
  });
  await join();
  await page.click('#join-cancel');
  assert.deepEqual(await page.evaluate(() => __callQA.log), []);
  await join();
  await page.check('#join-muted');
  await page.click('#join-confirm');
  await page.locator('#voice-bar').waitFor();
  assert.equal(await page.getAttribute('#mute-button','aria-pressed'), 'true');
  await page.click('#mute-button');
  for (const pressed of ['true','false']) {
    await page.click('#deafen-button');
    assert.equal(await page.getAttribute('#deafen-button','aria-pressed'), pressed);
  }
  assert.equal(await page.getAttribute('#mute-button','aria-pressed'), 'true');
  await page.evaluate(async () => {
    const qa = __callQA;
    const [maya, noah] = qa.snapshot.peers;
    await qa.update({});
    await qa.update({peers:[maya, {...noah, voice_channel:qa.snapshot.voice_channel, voice_session:'qa-noah'}]});
    await qa.update({});
  });
  assert.equal(await page.locator('#voice-channel-participants .channel-person').count(), 3);
  await page.evaluate(async () => {
    const qa = __callQA;
    const [maya, noah] = qa.snapshot.peers;
    await qa.update({peers:[maya, {...noah, voice:false, voice_channel:null, voice_session:null}]});
    await qa.update({});
  });
  assert.equal(await page.locator('#voice-channel-participants .channel-person').count(), 2);

  await page.click('#camera-button');
  assert.equal(await page.isVisible('#capture-presets'),false);
  assert.equal(await page.isVisible('#capture-audio-row'),false);
  assert.equal(await page.isVisible('#capture-resolution'),true);
  await page.keyboard.press('Escape');
  await page.click('#screen-button');
  const selected = () => page.locator('#capture-presets [aria-pressed=true]').getAttribute('data-preset');
  const values = () => page.evaluate(() => ['resolution','fps','quality'].map(k => document.getElementById('capture-'+k).value));
  assert.equal(await selected(),'balanced');
  assert.equal(await page.isEnabled('#capture-system-audio'),page.viewportSize().width>600);
  assert.ok(await page.textContent('#capture-options-dialog .cast-target'));
  await shot(page,'options');
  await page.click('[data-preset="economy"]');
  assert.deepEqual(await values(),['540','15','economy']);
  await page.click('[data-preset="detail"]');
  assert.deepEqual(await values(),['1080','30','detail']);
  await page.check('#capture-compatibility');
  assert.deepEqual(await values(),['1080','15','detail']);
  await page.uncheck('#capture-compatibility');
  assert.deepEqual(await values(),['1080','30','detail']);
  await page.click('#capture-custom summary');
  await page.selectOption('#capture-fps','60');
  assert.equal(await page.locator('#capture-presets [aria-pressed=true]').count(),0);
  if(await page.isEnabled('#capture-system-audio'))await page.check('#capture-system-audio');
  await shot(page,'custom');
  await page.click('#capture-start');
  await page.waitForFunction(() => document.getElementById('capture-options-error').textContent.length > 0);
  assert.deepEqual(await values(),['1080','60','detail']);
  assert.equal(await page.isChecked('#capture-system-audio'),page.viewportSize().width>600);
  assert.ok(await page.evaluate(() => {
    const alert=document.querySelector('#capture-options-error').getBoundingClientRect();
    const footer=document.querySelector('#capture-options-dialog .dialog-actions').getBoundingClientRect();
    return alert.bottom<=footer.top && alert.left>=footer.left+10 && footer.bottom<=innerHeight;
  }));
  await shot(page,'retry');
  assert.equal(await page.evaluate(() => __callQA.captures), 1);
  assert.equal(await page.evaluate(() => __callQA.log.some(e => e.command === 'start_visual')), false);
  assert.equal(await page.isVisible('#screen-preview'), false);
  await page.click('#capture-options-dialog .close-dialog');
  for (const action of ['cancel','confirm']) {
    await page.click('#screen-button');
    assert.equal(await selected(),'balanced');
    await page.check('#capture-compatibility');
    const audio=action==='cancel' && await page.isEnabled('#capture-system-audio');
    if(audio)await page.check('#capture-system-audio');
    await page.click('#capture-start');
    await page.waitForFunction(() => document.querySelector('#screen-preview video')?.readyState >= 2);
    assert.equal(await page.isVisible('#preview-audio'),audio);
    assert.equal(await page.isVisible('#screen-preview .has-audio'),audio);
    assert.equal(await page.evaluate(() => __callQA.video),undefined);
    assert.equal(await page.evaluate(() => __callQA.log.some(e => e.command==='start_visual')),false);
    if(action==='cancel')await shot(page,'preview');
    await page.click('#preview-' + action);
    if (action === 'cancel') {
      await page.waitForFunction(() => !document.getElementById('screen-button').disabled);
      assert.equal(await page.evaluate(() => __callQA.log.some(e => e.command === 'start_visual')), false);
    }
  }
  await page.locator('.local-screen').waitFor();
  await page.waitForFunction(() => document.getElementById('screen-button').getAttribute('aria-pressed') === 'true');
  assert.deepEqual(await page.evaluate(() => __callQA.video.screen),
    {height:720,fps:15,quality:'balanced',compatibility:true,share_audio:false});
  await page.waitForFunction(()=>document.querySelector('#share-audience-button strong').textContent==='1');
  await page.click('#share-audience-button');
  assert.equal(await page.locator('#share-audience .audience-list>div').count(),1);
  assert.match(await page.textContent('#share-audience'),/Maya/);
  const stable=await page.evaluate(async()=>{
    const qa=__callQA, c=OchatMedia.getLocalScreen();
    const signal={type:'screen_viewers_changed',room:c.room,session:c.control.session};
    const list=document.querySelector('#share-audience .audience-list');
    const row=list.firstElementChild, name=row.lastElementChild, avatar=row.firstElementChild;
    const badge=row.querySelector('.presence-dot');
    const result={initial:badge?.dataset.status||'missing'};
    const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const same=()=>list.firstElementChild===row && row.firstElementChild===avatar &&
      row.lastElementChild===name && name.textContent==='Maya' && badge?.isConnected &&
      badge.dataset.status==='available' && document.querySelector('#share-audience-button strong').textContent==='1';
    const original=structuredClone(qa.snapshot.peers);
    const reads=qa.audienceReads;
    for(let i=0;i<4;i++){
      const peers=structuredClone(original);
      peers[0].latency_ms+=i;peers[0].speaking=!!(i%2);
      await qa.update({peers});
      await settle();
    }
    result.noExtraReads=qa.audienceReads===reads;
    await handleEvent(signal);await settle();
    result.unchanged=same();
    qa.failAudience=true;await handleEvent(signal);await settle();qa.failAudience=false;
    result.afterFailure=same();
    const partial=structuredClone(qa.snapshot);
    partial.peers=partial.peers.slice(1);
    OchatAudience.sync(partial);await handleEvent(signal);await settle();
    result.afterPartial=same();
    const peers=structuredClone(original);
    peers[0].name='Maya Renamed';peers[0].availability='busy';
    await qa.update({peers});await handleEvent(signal);await settle();
    result.updated=list.firstElementChild===row && name.textContent==='Maya Renamed' && badge?.dataset.status==='busy';
    await qa.update({peers:original});await handleEvent(signal);await settle();
    result.restored=same();
    return result;
  });
  assert.deepEqual(stable,{initial:'available',noExtraReads:true,unchanged:true,afterFailure:true,afterPartial:true,updated:true,restored:true});
  await shot(page,'audience');
  // A refresh while scrolled down must not reload the profile photo or
  // move the list. Leaving and rejoining still creates a fresh subscription.
  const crowded=await page.evaluate(async()=>{
    const qa=__callQA, c=OchatMedia.getLocalScreen();
    const signal={type:'screen_viewers_changed',room:c.room,session:c.control.session};
    const list=document.querySelector('#share-audience .audience-list');
    const original=structuredClone(qa.snapshot.peers);
    const peers=structuredClone(original);
    assets.set('viewer-photo',document.createElement('canvas').toDataURL());
    peers[0].avatar_hash='viewer-photo';
    const refresh=async()=>{
      await handleEvent(signal);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    };
    await qa.update({peers});
    const maya=peers[0].id, others=Array.from({length:16},(_,i)=>'viewer-'+i);
    qa.viewers=[maya,...others];
    await refresh();
    const first=list.firstElementChild, photo=first.querySelector('img');
    await photo.decode();
    list.scrollTop=118;
    await refresh();
    const retained=first===list.firstElementChild && photo===first.querySelector('img') && list.scrollTop===118;
    qa.viewers=others;
    await refresh();
    const left=!first.isConnected && !list.textContent.includes('Maya') && list.children.length===others.length;
    delete qa.viewers;
    await qa.update({peers:original});await refresh();
    assets.delete('viewer-photo');
    return {retained,left,returned:list.children.length===1 && list.textContent.includes('Maya') && !list.querySelector('img')};
  });
  assert.deepEqual(crowded,{retained:true,left:true,returned:true});
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#share-audience'),false);
  await page.evaluate(async()=>{
    const c=OchatMedia.getLocalScreen();
    await handleEvent({type:'share_toolbar',session:'old',action:'stop'});
    __callQA.noViewers=true;
    await handleEvent({type:'screen_viewers_changed',room:c.room,session:c.control.session});
    await handleEvent({type:'share_toolbar',session:c.control.session,action:'viewers'});
  });
  await page.waitForFunction(()=>document.querySelector('#share-audience-button strong').textContent==='0');
  assert.equal(await page.isVisible('#share-audience'),true);
  assert.doesNotMatch(await page.textContent('#share-audience'),/Maya/);
  await page.evaluate(()=>handleEvent({type:'share_toolbar',session:OchatMedia.getLocalScreen().control.session,action:'stop'}));
  await page.locator('.local-screen').waitFor({state:'hidden'});
  assert.equal(await page.isVisible('#share-audience-button'),false);
  assert.equal(await page.isVisible('#share-audience'),false);
  assert.ok(await page.evaluate(()=>__callQA.closedShare));
  await page.evaluate(async () => {
    const qa = __callQA;
    const {room, peers, voice_channel} = qa.snapshot;
    const control = {kind:'screen', media:voice_channel, connection:peers[0].voice_session, session:'qa-share-1',
      profile:{codec:'jpeg', width:320, height:180, fps:10}, active:true};
    qa.peerMedia = {room:room.id, peer:peers[0].id, control};
    await handleEvent({...qa.peerMedia, type:'visual_available', control:{...control, media:'another-channel'}});
  });
  assert.equal(await page.locator('.visual-watch').count(), 0);
  await page.evaluate(async () => {
    const media = __callQA.peerMedia;
    await handleEvent({...media, type:'visual_available'});
    await handleEvent({...media, type:'visual_available'});
    await handleEvent({...media, type:'system_audio_state', active:true});
    await handleEvent({...media, type:'visual_available', control:{...media.control, session:'qa-share-2'}});
    await handleEvent({...media, type:'visual_stopped'});
  });
  assert.equal(await page.locator('.visual-watch').count(), 1);
  await page.click('.visual-watch');
  await page.evaluate(async () => {
    const media = __callQA.peerMedia;
    await handleEvent({...media, type:'visual_stopped', control:{...media.control, session:'qa-share-2'}});
  });
  assert.equal(await page.locator('.visual-watch').count(), 0);
  // A stale chooser must not survive a reconnect in the same channel.
  await page.click('#screen-button');
  await page.locator('#capture-options-dialog').waitFor();
  await page.evaluate(() => __callQA.update({voice_session:'qa-new'}));
  await page.locator('#capture-options-dialog').waitFor({state:'hidden'});
  await page.click('#screen-button');
  await page.click('#capture-start');
  await page.waitForFunction(() => document.querySelector('#screen-preview video')?.readyState>=2);
  await page.evaluate(async () => {
    const track = document.querySelector('#screen-preview video').srcObject.getVideoTracks()[0];
    await __callQA.update({voice_session:'qa-reconnected'});
    if(track.readyState!=='ended')throw Error('Old preview survived a change of voice session');
  });
  await page.locator('#screen-preview').waitFor({state:'hidden'});
  await page.click('#stop-voice');
  await page.locator('#voice-bar').waitFor({state:'hidden'});
  await page.evaluate(() => __callQA.update({}));
  const {log, sounds, captures} = await page.evaluate(() => __callQA);
  assert.equal(captures, 4);
  assert.deepEqual(sounds, []);
  assert.deepEqual(log.map(item => item.command), ['join_voice_channel','set_muted','set_deafened','set_deafened',
    'start_visual','stop_visual','watch_visual','stop_voice']);
  assert.equal(log[0].args.muted, true);
  assert.equal(log[4].args.kind, 'screen');
  assert.equal(log[6].args.control.session, 'qa-share-2');
}

async function checkPrivateCall(page) {
  await page.evaluate(async () => {
    const qa = __callQA;
    qa.snapshot = null;
    await selectRoom('10000000-0000-4000-8000-000000000002');
    qa.snapshot = structuredClone(state);
    qa.log = [];
    const {id:peer,name} = state.peers[0];
    await qa.update({call:{id:'qa-call', status:'incoming', peer, name}});
  });
  assert.equal(await page.isVisible('#voice-bar'), false);
  await page.click('#accept-call');
  await page.locator('#voice-bar.private-call').waitFor();
  // The other party may announce their voice presence after local acceptance.
  await page.evaluate(async () => {
    const qa = __callQA;
    await qa.update({peers:qa.snapshot.peers.map(p => ({...p, voice:true}))});
    await qa.update({});
  });
  assert.equal(await page.locator('#voice-roster .voice-person').count(), 2);
  await page.click('#stop-voice');
  await page.locator('#voice-bar').waitFor({state:'hidden'});
  const {log,sounds} = await page.evaluate(() => __callQA);
  assert.deepEqual(log.map(item => item.command), ['accept_call','end_call']);
  assert.deepEqual(sounds, []);
}

async function run(browser, width, theme, locale) {
  const page = await browser.newPage({viewport:{width,height:width < 600 ? 520 : 800},
    colorScheme:theme, locale, reducedMotion:'reduce', permissions:[], serviceWorkers:'block'});
  const origin = 'http://127.0.0.1:' + server.address().port;
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.addInitScript({content:'(' + fixture.toString() + ')(' + JSON.stringify(theme) + ');(' + installBridge.toString() + ')();'});
    await page.goto(origin);
    await page.waitForFunction(() => document.body.dataset.qaReady === 'true' || window.__qaError);
    assert.equal(await page.evaluate(() => window.__qaError), undefined);
    await checkPreferences(page);
    await checkCall(page);
    await checkPrivateCall(page);
    assert.deepEqual(errors, []);
    console.log('Call UI and sound preferences passed', width, theme, locale);
  } finally { await page.close(); }
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.OCHAT_QA_BROWSER || 'msedge', headless:true, args:['--mute-audio']});
    for (const locale of ['fr-FR','en-US']) {
      await run(browser, 1180, 'dark', locale);
      await run(browser, 480, 'light', locale);
    }
  } finally { await browser?.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
