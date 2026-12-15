/* Synthetic iPhone browser checks. No real vault, peers, clipboard or iOS device. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium,webkit} = require('playwright');
const {fixture,server} = require('./visual.cjs');
const {mobileBridge,mobileChat,soundPreviews,reachable:stableTargets} = require('./mobile-chat.cjs');

// Keep the bridge strict even if application code handles a failed invoke.
const handlers = fs.readFileSync(path.resolve(__dirname,'../../src-tauri/src/ios_commands.rs'),'utf8')
  .split('tauri::generate_handler![')[1].split('];')[0];
const commands = handlers.split(',').map(name=>name.trim().split('::').at(-1))
  .filter(name=>name && name!=='ios_smoke');
assert.ok(commands.includes('account_status') && commands.includes('send_text'));

function bridge(allowed) {
  window.__OCHAT_IOS__ = true;
  Object.defineProperty(navigator,'platform',{value:'iPhone'});
  const blocked = window.__blocked = [];
  const calls = window.__commands = [];
  const original = window.__TAURI__?.core.invoke;
  let created = false;
  const settings = {theme:'system',workspace:{language:'system'},audio:{}};
  const reply = {snapshot:{id:'a'.repeat(64),name:'Test',room:null,channels:[],peers:[],members:[]},
    settings,rooms:[]};
  window.__TAURI__ = {
    window:{getCurrentWindow(){blocked.push('desktop window');throw Error('Desktop window');}},
    event:{listen:async(name,handle)=>{if(name==='ochat')window.__event=payload=>handle({payload});return ()=>{};}},
    core:{invoke:async(command,args={})=>{
      calls.push(command);
      if (!allowed.includes(command)) {
        blocked.push(command);
        throw Error('Unavailable iOS command ' + command);
      }
      if (command==='test_notification') return 'requested';
      if (command==='contact_id') return 'ochat:simulated-contact';
      if (command==='send_friend_request') return {peer:'d'.repeat(64),status:'outgoing',delivered:true};
      if (command==='open_direct') return (await original('list_friends')).find(f=>f.peer===args.peer).direct_room;
      if (command==='privacy_dashboard') return {sessions:[],blocked:[]};
      if (original) return original(command,args);
      // Only record command names in account scenarios.
      if (command==='account_status') return created;
      if (command==='create_account') {
        created = true;
        return {...reply,recovery_key:'ochat-recovery1:synthetic'};
      }
      if (command==='unlock_account') {
        if(args.password!=='synthetic-password')throw Error('Incorrect password');
        return reply;
      }
      if (command==='get_settings') return settings;
      if (command==='get_conversation_layout') return {order:[],pinned:[]};
      if (command==='room_snapshots'||command==='list_friends') return [];
      if (command==='unread_counts') return {};
      return null;
    }}
  };
}

async function open(browser,locale,account=false) {
  const page = await browser.newPage({locale,viewport:{width:393,height:852},isMobile:true,
    hasTouch:true,reducedMotion:'reduce',colorScheme:locale==='fr-FR'?'light':'dark',
    userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'});
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror',err=>errors.push(err.message));
  const init = account ? '' : '('+fixture.toString()+')("system");';
  const support=account?'':'('+mobileBridge.toString()+')();';
  await page.addInitScript({content:init+'('+bridge.toString()+')('+JSON.stringify(commands)+');'+support});
  await page.goto('http://127.0.0.1:'+server.address().port);
  if (!account) {
    await page.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady);
    assert.equal(await page.evaluate(()=>window.__qaError),undefined);
  }
  assert.ok(await page.locator('html.ochat-mobile.ochat-ios.apple-emoji').count());
  assert.equal(await page.evaluate(()=>!!window.OchatAndroid),false);
  const done = async()=>{
    assert.deepEqual(await page.evaluate(()=>window.__blocked),[]);
    assert.deepEqual(errors,[]);
    await page.close();
  };
  return {page,done};
}

async function resize(page,width,height) {
  await page.setViewportSize({width,height});
  const insets = width>=700 ? [0,59,21,59] : [59,0,34,0];
  await page.evaluate(values=>{
    const root = document.documentElement;
    ['top','right','bottom','left'].forEach((side,i)=>root.style.setProperty('--ios-'+side,values[i]+'px'));
  },insets);
  await page.waitForFunction(h=>document.body.offsetHeight===h,height);
  return insets;
}

async function account(browser) {
  const {page,done} = await open(browser,'fr-FR',true);
  await resize(page,393,852);
  await page.waitForSelector('#create-account-form');
  assert.match(await page.innerText('#ios-preview'),/compte de test/);
  assert.ok(await page.isVisible('#auth-import'));
  await page.fill('#account-name','Test');
  await page.fill('#create-password','synthetic-password');
  await page.fill('#create-password-confirm','synthetic-password');
  await resize(page,393,455);
  await page.tap('#create-account-form [type=submit]');
  await resize(page,393,852);
  await page.waitForSelector('#recovery-dialog[open]');
  assert.ok(await page.isVisible('#recovery-backup'));
  assert.ok(await page.evaluate(()=>!document.getElementById('recovery-value')
    .dispatchEvent(new Event('copy',{cancelable:true,bubbles:true}))));
  await page.tap('#copy-recovery');
  await page.waitForFunction(()=>window.__commands.includes('copy_text'));
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  assert.ok(await page.isHidden('#recovery-value'));
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await page.goBack();
  assert.ok(await page.isVisible('#recovery-dialog'));
  await page.check('#recovery-confirm');
  await page.tap('#recovery-done');
  assert.equal(await page.inputValue('#recovery-value'),'');
  await page.tap('#navigation-toggle');
  await page.tap('#lock-button');
  await page.fill('#unlock-password','wrong-password');
  await page.tap('#unlock-form [type=submit]');
  await page.waitForSelector('#unlock-form .form-error:not(:empty)');
  assert.equal(await page.inputValue('#unlock-password'),'');
  await page.fill('#unlock-password','synthetic-password');
  await page.tap('#unlock-form [type=submit]');
  await page.waitForSelector('#navigation-friends');
  assert.ok(await page.isHidden('#auth-dialog'));
  await done();
}

async function chat(browser,locale) {
  const {page,done} = await open(browser,locale);
  const input = page.locator('#message');
  for (const id of ['window-minimize','window-close','attach-button']) {
    assert.ok(await page.isHidden('#'+id),id);
  }
  await resize(page,393,852);
  await page.tap('#navigation-toggle');
  await page.tap('#conversation-create-toggle');
  await page.tap('#join-button');
  await page.fill('#invitation-input','ochat-recovery1:synthetic');
  assert.equal(await page.inputValue('#invitation-input'),'');
  await page.fill('#invitation-input','ochat:simulated-group');
  await page.tap('#join-form [type=submit]');
  await page.waitForFunction(()=>!historyLoading && pendingSelection===null && !$('join-dialog').open);
  assert.deepEqual(await page.evaluate(()=>window.__qaCalls.filter(c=>c.command==='join_room')
    .map(c=>c.args.invitation)),['ochat:simulated-group']);
  await page.tap('#composer-add');
  assert.ok(await page.isVisible('#composer-add-menu [data-control=attach-button]'));
  await page.tap('#composer-add-menu [data-control=formatting-toggle]');
  await page.waitForSelector('#rich-text-toolbar.formatting-expanded');
  await input.fill('Bonjour 👋');
  await input.press('End');
  await input.press('Enter');
  for (const [width,height] of [[393,852],[393,659],[393,421],[852,393],[852,245],[393,852]]) {
    const insets = await resize(page,width,height);
    assert.equal(await input.inputValue(),'Bonjour 👋\n');
    const inside = await page.evaluate(([top,right,bottom,left])=>{
      const rect = id=>document.getElementById(id).getBoundingClientRect();
      const send = rect('send-button'), back = rect('navigation-toggle');
      return document.documentElement.scrollWidth<=innerWidth && send.width>=44 && send.height>=44 &&
        back.top>=top && back.left>=left && back.height>=44 && rect('timeline').height>0 &&
        send.right<=innerWidth-right && send.bottom<=innerHeight-bottom &&
        !!document.elementFromPoint(send.x+send.width/2,send.y+send.height/2)?.closest('#send-button');
    },insets);
    assert.ok(inside,String(width)+'×'+height);
  }
  // Model a keyboard that pans only the visual viewport, leaving innerHeight
  // unchanged. A simulated resize alone would miss this WebKit behavior.
  const visibleAfterPan = await page.evaluate(()=>{
    const viewport = window.visualViewport;
    try {
      Object.defineProperties(viewport,{
        height:{configurable:true,value:425},
        offsetTop:{configurable:true,value:78}
      });
      viewport.dispatchEvent(new Event('resize'));
      const top=$('navigation-toggle').getBoundingClientRect().top;
      const bottom=$('send-button').getBoundingClientRect().bottom;
      return top>=78+59 && bottom<=78+425-34 && bottom>top+44;
    } finally {
      delete viewport.height;
      delete viewport.offsetTop;
      viewport.dispatchEvent(new Event('resize'));
    }
  });
  assert.ok(visibleAfterPan);
  await page.tap('#navigation-toggle');
  assert.equal(await page.locator('#room-channels [data-kind=voice] .channel-select').count(),2);
  assert.equal(await page.locator('#channel-kind option[value=voice]').count(),1);
  const channels = page.locator('#room-channels [data-kind=text] .channel-select');
  assert.equal(await channels.count(),2);
  await channels.nth(1).tap();
  await page.waitForFunction(()=>!historyLoading && pendingSelection===null && $('room-title').textContent.includes('projects'));
  assert.equal(await input.inputValue(),'');
  await input.fill('Projet');
  await page.tap('#send-button');
  await page.waitForFunction(()=>!$('message').value);
  await page.tap('#navigation-toggle');
  await channels.first().tap();
  await page.waitForFunction(()=>!historyLoading && pendingSelection===null && $('room-title').textContent.includes('general'));
  assert.equal(await input.inputValue(),'Bonjour 👋\n');
  await page.tap('#send-button');
  await page.waitForFunction(()=>!$('message').value);
  await page.goBack();
  await page.waitForSelector('#navigation-dialog #room-channels');
  await page.tap('#friends-button');
  await page.tap('#spaces-directory');
  await page.waitForSelector('#navigation-friends');
  await page.tap('#copy-contact-id');
  await page.waitForFunction(()=>window.__qaCalls.some(c=>c.command==='copy_text' && c.args.text==='ochat:simulated-contact'));
  await page.tap('#accepted-friend-list .friend-message');
  await page.waitForFunction(()=>document.body.dataset.conversationKind==='direct' && !historyLoading && pendingSelection===null);
  assert.equal(await input.inputValue(),'');
  await input.fill('Private');
  await page.tap('#send-button');
  await page.waitForFunction(()=>!$('message').value);
  const sent=await page.evaluate(()=>window.__qaCalls.filter(c=>c.command==='send_text').map(c=>c.args));
  assert.deepEqual(sent.map(args=>args.text),['Projet','Bonjour 👋\n','Private']);
  assert.ok(sent[0].channel && sent[1].channel);
  assert.notEqual(sent[0].channel,sent[1].channel);
  assert.equal(sent[0].room,sent[1].room);
  assert.equal(sent[2].channel,null);
  assert.notEqual(sent[1].room,sent[2].room);
  await page.goBack();
  await page.waitForSelector('#navigation-friends');
  await page.tap('#add-friend-toggle');
  await page.fill('#friend-contact-id','ochat-contact2:synthetic');
  await page.tap('#send-friend-request');
  await page.waitForFunction(()=>window.__commands.includes('send_friend_request') && !$('friend-contact-id').value);
  await page.tap('#navigation-toggle');
  await page.tap('#settings-button');
  await page.waitForSelector('#settings-dialog[open]');
  const sections=await page.locator('#settings-section option').evaluateAll(options=>options.map(o=>o.value));
  for(const name of ['profile','appearance','audio','notifications','privacy','storage','workspace','account']) {
    assert.ok(sections.includes(name),name);
  }
  await page.selectOption('#settings-section','notifications');
  for(const id of ['desktop-notifications','notification-scope','notification-previews','hide-notification-identity','test-notification']){
    assert.ok(await page.isVisible('#'+id),id);
  }
  assert.match(await page.innerText('.mobile-alert-info'),/iOS/);
  await page.tap('#test-notification');
  await page.waitForFunction(()=>window.__commands.includes('test_notification') && $('notification-test-status').textContent.includes('iPhone'));
  assert.doesNotMatch(await page.innerText('#settings-panel-notifications'),/Windows|Desktop settings/i);
  await soundPreviews(page);
  await page.selectOption('#settings-section','audio');
  assert.ok(await page.isHidden('#input-device'));
  assert.ok(await page.isHidden('#output-device'));
  assert.ok(!await page.evaluate(()=>window.__commands.includes('test_microphone')));
  await page.tap('#test-microphone');
  await page.waitForFunction(()=>$('microphone-level').value===.25);
  await page.selectOption('#settings-section','account');
  await page.waitForFunction(()=>window.__commands.includes('stop_microphone_test'));
  assert.ok(await page.isVisible('#export-backup'));
  await page.selectOption('#settings-section','privacy');
  assert.ok(await page.isVisible('#tor-enabled'));
  assert.ok(await page.isVisible('#relay-only'));
  await page.check('#relay-only');
  await page.tap('#settings-save');
  await page.waitForFunction(()=>window.__qaCalls.some(c=>c.command==='save_settings' && c.args.settings.relay_only && !c.args.settings.tor_enabled && !c.args.webhook));
  await done();
}

async function tor(browser,locale) {
  const {page,done}=await open(browser,locale);
  const fr=locale==='fr-FR';
  const url='https://example.org/'+('long-link-'.repeat(12));
  // Keep the command allowlist active and emulate a native mode change and reconnect.
  await page.evaluate(url=>{
    const invoke=window.__TAURI__.core.invoke;
    let saved;
    window.__torStatus={enabled:true,ready:false};
    window.__TAURI__.core.invoke=async(command,args)=>{
      const result=await invoke(command,args);
      if(command==='save_settings'){saved=structuredClone(args.settings);return true;}
      if(command==='account_status')return true;
      if(command==='unlock_account')return {settings:saved,snapshot:await invoke('snapshot'),rooms:await invoke('list_rooms')};
      if(command==='get_settings'&&saved)return saved;
      if(command==='privacy_dashboard')return {...result,relay_enabled:true,tor_enabled:!!saved?.tor_enabled};
      if(command==='network_privacy_status')return window.__torStatus;
      if(command==='history'&&result?.length){
        const messages=structuredClone(result);
        messages.at(-1).event.text=url;
        return messages;
      }
      return result;
    };
  },url);
  const privacy=async()=>{
    await page.tap('#navigation-toggle');
    await page.tap('#settings-button');
    await page.selectOption('#settings-section','privacy');
  };
  const checkState=async(state,title)=>{
    await page.waitForSelector('#tor-status-card[data-state='+state+']');
    assert.equal(await page.textContent('#tor-status-title'),title);
  };
  await resize(page,393,852);
  await privacy();
  const toggle=page.getByRole('switch',{name:fr?'Utiliser Tor':'Use Tor',exact:true});
  assert.ok(await toggle.isVisible());
  const row=await page.locator('.tor-toggle-row').boundingBox();
  assert.ok(row.height>=44&&row.y>=59&&row.y+row.height<852-34);
  assert.match(await page.innerText('#tor-hint'),fr?/identité Ochat/:/Ochat identity/);
  await page.tap('#tor-toggle-title');
  assert.ok(await toggle.isChecked());
  assert.ok(await page.isDisabled('#relay-only'));
  assert.ok(await page.isVisible('#tor-pending-change'));
  await checkState('off',fr?'Tor est désactivé':'Tor is off');
  await page.tap('#settings-save');
  await page.waitForSelector('#auth-dialog[open][data-mode=unlock] #unlock-form');
  assert.ok(await page.evaluate(()=>window.__qaCalls.some(c=>c.command==='save_settings'&&c.args.settings.tor_enabled&&!c.args.settings.relay_only)));
  await page.fill('#unlock-password','synthetic-password');
  await stableTargets(page,'#unlock-form [type=submit]:enabled');
  await page.tap('#unlock-form [type=submit]',{timeout:18000});
  await page.waitForSelector('#navigation-friends');
  await privacy();
  assert.ok(await toggle.isChecked());
  assert.ok(await page.isHidden('#tor-pending-change'));
  assert.equal(await page.textContent('#privacy-mode'),'Tor');
  await checkState('connecting',fr?'Connexion à Tor':'Connecting to Tor');
  assert.match(await page.innerText('#tor-route-status'),fr?/connexion directe/:/Direct fallback/);
  await page.evaluate(()=>window.__torStatus.ready=true);
  await checkState('active',fr?'Tor est actif':'Tor is active');
  await page.evaluate(()=>window.__torStatus.enabled=false);
  await checkState('connecting',fr?'Connexion à Tor':'Connecting to Tor');
  await page.tap('#settings-cancel');
  await page.evaluate(()=>selectRoom(state.room.id));
  const link=page.locator('#timeline a.message-link').last();
  await link.waitFor();
  assert.equal(await link.getAttribute('href'),null);
  assert.equal(await link.getAttribute('role'),'link');
  // The timeline uses one tab stop per message. Its internal links remain focusable.
  await link.focus();
  assert.ok(await link.evaluate(a=>document.activeElement===a));
  await link.press('Enter');
  await page.waitForSelector('#external-link-dialog[open]');
  assert.equal(await page.textContent('#external-link-url'),url);
  assert.ok(await page.locator('#external-link-dialog button').evaluateAll(buttons=>buttons.every(b=>b.getBoundingClientRect().height>=44)));
  assert.ok(await page.locator('#external-link-dialog').evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth));
  await page.tap('#external-link-dialog .close-dialog');
  await link.tap();
  await page.tap('#external-link-copy');
  assert.ok(await page.evaluate(url=>window.__qaCalls.some(c=>c.command==='copy_text'&&c.args.text===url),url));
  assert.ok(await page.evaluate(()=>!window.__commands.includes('open_link')));
  await link.tap();
  await page.tap('#external-link-open');
  assert.deepEqual(await page.evaluate(()=>window.__qaCalls.filter(c=>c.command==='open_link').map(c=>c.args)),[{url,torBrowserConfirmed:true}]);
  await done();
}

// Exercise the real event listener and controls. ChatHub publishes RoomState
// for all conversations and additionally State for the selected one.
async function directCalls(browser,locale) {
  const {page,done} = await open(browser,locale);
  const fr = locale==='fr-FR';
  const {group,room} = await page.evaluate(async()=>{
    const invoke = window.__TAURI__.core.invoke;
    let direct = (await invoke('room_snapshots')).find(s=>s.room.capacity===2);
    const room = direct.room.id, peer = direct.peers[0];
    window.__TAURI__.core.invoke = async(command,args={})=>{
      // Always cross the same strict command allowlist as the text scenarios.
      const result = await invoke(command,args);
      if(command==='room_snapshots')return result.map(s=>s.room.id===room?direct:s);
      if(command==='select_room' && args.id===room) return direct;
      if(command==='accept_call' && window.__denyMic) {
        throw document.documentElement.lang.startsWith('fr')
          ? 'Autorisez le micro dans Réglages > Confidentialité et sécurité > Microphone pour Ochat.'
          : 'Allow microphone access for Ochat in Settings > Privacy & Security > Microphone.';
      }
      return result;
    };
    window.__phoneCall = ({id,status,muted,reason,missed})=>{
      if(reason) window.__event({type:'call_ended',room,reason});
      const voice = status==='active';
      const call = status ? {id,status,peer:peer.id,name:peer.name} : null;
      direct = {...direct,call,voice,muted,voice_session:voice?id:null,peers:[{...peer,voice}]};
      if(missed)return;
      window.__event({type:'room_state',snapshot:direct});
      if(selectedRoom===room) window.__event({type:'state',snapshot:direct});
    };
    return {group:selectedRoom,room};
  });
  const emit = (id,status,muted=false,reason=null)=>page.evaluate(
    event=>window.__phoneCall(event),{id,status,muted,reason});
  const ended = reason=>emit(null,null,false,reason);
  const expected = [];
  const checkCalls = async()=>assert.deepEqual(await page.evaluate(()=>window.__qaCalls
    .filter(c=>['accept_call','call_peer','set_muted','end_call'].includes(c.command))
    .map(({command,args})=>command==='call_peer' ? {command,args:{room:args.room,muted:args.muted}} : {command,args})),expected);
  const act = async(selector,command,args={room})=>{
    const count = expected.filter(c=>c.command===command).length;
    await page.tap(selector);
    await page.waitForFunction(({command,count})=>
      window.__commands.filter(c=>c===command).length>count,{command,count});
    expected.push({command,args});
    await checkCalls();
  };
  // Playwright's tap auto-scrolls the dialog. Require a usable touch target
  // before scrolling, including while the keyboard shrinks the viewport.
  const reachable = async id=>{
    await stableTargets(page,'#'+id);
    const inside = await page.evaluate(id=>{
      const element = document.getElementById(id);
      const {x,y,width,height} = element.getBoundingClientRect();
      const hit = document.elementFromPoint(x+width/2,y+height/2);
      return width>=44 && height>=44 && element.contains(hit);
    },id);
    assert.ok(inside,id+' should be tappable without scrolling');
  };
  // Simulate an invite and a hangup that the suspended WebView never saw.
  for(const status of ['incoming',null]){
    await page.evaluate(status=>{
      window.__phoneCall({id:'while-paused',status,missed:true});
      document.dispatchEvent(new Event('visibilitychange'));
    },status);
    await page.waitForFunction(status=>$('call-dialog').open===!!status,status);
  }
  const ring = async id=>{
    await emit(id,'incoming');
    await page.waitForSelector('#call-dialog[open] #accept-call');
    assert.match(await page.innerText('#call-title'),fr?/Maya vous appelle/:/Maya is calling/);
    await reachable('accept-call');
    await reachable('decline-call');
    assert.ok(await page.isHidden('#cancel-call'));
    assert.ok(await page.isHidden('#voice-bar'));
  };
  await resize(page,393,852);
  await page.fill('#message','Draft');
  await resize(page,393,421);
  await ring('cancelled');
  assert.equal(await page.evaluate(()=>selectedRoom),group);
  await checkCalls();
  await ended('cancelled');
  await page.waitForSelector('#call-dialog',{state:'hidden'});
  assert.match(await page.innerText('#toast'),fr?/Appel annulé/:/Call cancelled/);
  await resize(page,852,393);
  await ring('declined');
  await act('#decline-call','end_call');
  await ended('declined');
  assert.equal(await page.evaluate(()=>selectedRoom),group);
  assert.equal(await page.inputValue('#message'),'Draft');

  await resize(page,393,852);
  await ring('answered');
  await act('#accept-call','accept_call',{id:'answered',muted:false});
  assert.equal(await page.evaluate(()=>selectedRoom),room);
  await emit('answered','active');
  await page.waitForSelector('#voice-bar #stop-voice');
  assert.ok(await page.isHidden('#call-dialog'));
  for(const id of ['camera-button','screen-button','speaker-button','deafen-button','dock-audio-settings']) {
    await reachable(id);
  }
  await reachable('stop-voice');
  await reachable('mute-button');
  assert.ok(await page.isDisabled('#voice-message-button'));
  await act('#mute-button','set_muted',{room,muted:true});
  await emit('answered','active',true);
  await resize(page,852,393);
  assert.equal(await page.getAttribute('#mute-button','aria-pressed'),'true');
  await act('#mute-button','set_muted',{room,muted:false});
  await emit('answered','active');
  await act('#stop-voice','end_call');
  await ended('ended');
  await page.waitForSelector('#voice-bar',{state:'hidden'});

  // A failure reported by either peer is not evidence of a permission denial.
  await emit('remote-failure','active');
  await page.waitForSelector('#voice-bar #stop-voice');
  await ended('failed');
  await page.waitForSelector('#voice-bar',{state:'hidden'});
  const failure=await page.innerText('#toast');
  assert.match(failure,fr?/Échec de l’appel/:/call failed/);
  assert.doesNotMatch(failure,/micro|réglages|settings/i);

  // A denied permission must leave a visible error and a way to decline.
  await resize(page,393,852);
  await page.evaluate(()=>window.__denyMic=true);
  await ring('denied');
  await act('#accept-call','accept_call',{id:'denied',muted:false});
  await page.waitForSelector('#call-error:not(:empty)');
  assert.match(await page.innerText('#call-error'),fr?/micro.*Réglages/i:/microphone.*Settings/i);
  assert.ok(await page.isHidden('#voice-bar'));
  await act('#decline-call','end_call');
  await ended('declined');
  await page.evaluate(()=>window.__denyMic=false);
  await page.tap('#voice-button');
  await page.waitForSelector('#join-voice[open] #join-confirm');
  assert.ok(await page.isHidden('#join-devices'));
  await checkCalls();
  await page.check('#join-muted');
  await act('#join-confirm','call_peer',{room,muted:true});
  await emit('outgoing','outgoing',true);
  await act('#cancel-call','end_call');
  await ended('cancelled');
  await checkCalls();
  await done();
}

(async()=>{
  const engine=process.env.OCHAT_IOS_QA_ENGINE || (process.platform==='win32'?'both':'webkit');
  assert.ok(['both','webkit','chromium'].includes(engine),'Set OCHAT_IOS_QA_ENGINE to both, webkit or chromium.');
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    for (const name of engine==='both'?['webkit','chromium']:[engine]) {
      const browser = name==='webkit' ? await webkit.launch() :
        await chromium.launch({channel:process.env.OCHAT_QA_BROWSER || (process.platform==='win32'?'msedge':undefined)});
      try {
        await account(browser);
        for (const locale of ['fr-FR','en-US']) {
          await tor(browser,locale);
          await chat(browser,locale);
          await directCalls(browser,locale);
          const {page,done}=await open(browser,locale);
          await mobileChat(page,resize);
          await done();
        }
        console.log('iOS browser simulation passed in',name,browser.version(),'— account, chats, direct and group calls, camera, screen preview, voice notes, GIFs, photos, files, rotation, privacy, Tor settings, external links, FR/EN.');
      } finally { await browser.close(); }
    }
  } finally { server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
