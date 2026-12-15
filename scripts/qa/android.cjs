/* Browser simulation only. No Android device, user vault, clipboard or peers. */
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {fixture,server} = require('./visual.cjs');
const {mobileBridge,mobileChat,soundPreviews} = require('./mobile-chat.cjs');

function androidBridge() {
  const tauri = window.__TAURI__;
  window.__qaNetwork = {granted:false, calls:[]};
  window.__qaMicrophone = [];
  tauri.window = {getCurrentWindow(){throw new Error('Desktop window API used');}};
  const invoke = tauri.core.invoke;
  tauri.core.invoke = async (command,args = {}) => {
    if(['test_microphone','stop_microphone_test','audio_status'].includes(command)){
      window.__qaMicrophone.push(command);
      if(command==='audio_status')return {testing:true,phase:1,level:0.25,speaking:false};
      return;
    }
    if(command === 'local_network_access'){
      window.__qaNetwork.calls.push(args.request);
      return window.__qaNetwork.granted;
    }
    if(command === 'contact_id')return 'ochat:simulated-contact';
    if(command === 'open_direct')return (await invoke('list_friends')).find(friend=>friend.peer===args.peer).direct_room;
    return invoke(command,args);
  };
}

function accountBridge() {
  let created = false;
  const settings = {theme:'system',workspace:{language:'system'},audio:{}};
  const reply = {snapshot:{id:'a'.repeat(64),name:'Test',room:null,channels:[],peers:[],members:[]},settings,rooms:[]};
  window.__TAURI__ = {event:{listen:async()=>()=>{}},core:{invoke:async command => {
    if(command==='account_status')return created;
    if(command==='create_account'){
      created = true;
      return {...reply,recovery_key:'synthetic recovery key'};
    }
    if(command==='unlock_account')return reply;
    if(command==='get_settings')return settings;
    if(command==='get_conversation_layout')return {order:[],pinned:[]};
    if(command==='room_snapshots'||command==='list_friends')return [];
    if(command==='unread_counts')return {};
    return null;
  }}};
}

const appUrl = () => 'http://127.0.0.1:'+server.address().port;
async function outdatedWebView(browser,locale) {
  const page = await browser.newPage({locale,viewport:{width:320,height:540},isMobile:true,
    userAgent:'Mozilla/5.0 (Linux; Android 15; Test) AppleWebKit/537.36 Chrome/141 Mobile Safari/537.36'});
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    // Keep a modern user agent and remove a single required capability.
    const supports=CSS.supports.bind(CSS);
    CSS.supports=(...args)=>!args[0].includes(':has(') && supports(...args);
    window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async command=>{
      if(command==='account_status')sessionStorage.setItem('authStarted','yes');
    }}};
  });
  await page.goto(appUrl(),{waitUntil:'commit'});
  await page.waitForURL(/android-webview\.html/,{timeout:5000});
  const section=page.locator('section:visible');
  assert.equal(await section.getAttribute('lang'),locale.slice(0,2));
  assert.match(await section.innerText(),/Android System WebView/);
  assert.match(await section.innerText(),locale==='fr-FR'?/émulateur/:/emulator/);
  assert.equal(await page.locator('#auth-dialog').count(),0);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('authStarted')),null);
  assert.deepEqual(errors,[]);
  await page.close();
}

async function open(browser,locale,login=false) {
  const page = await browser.newPage({
    locale,viewport:{width:360,height:720},isMobile:true,hasTouch:true,reducedMotion:'reduce',
    userAgent:'Mozilla/5.0 (Linux; Android 15; Test) AppleWebKit/537.36 Chrome/141 Mobile Safari/537.36'
  });
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  const setup=login ? accountBridge : fixture;
  const support=login?'':'('+mobileBridge.toString()+')();';
  await page.addInitScript({content:'('+setup.toString()+')("light");('+androidBridge.toString()+')();'+support});
  await page.goto(appUrl());
  if(!login){
    await page.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady);
    assert.equal(await page.evaluate(()=>window.__qaError),undefined);
  }
  assert.ok(await page.locator('html.ochat-android').count());
  const done=async()=>{await page.close();assert.deepEqual(errors,[]);};
  return {page,done};
}

async function account(browser) {
  const {page,done} = await open(browser,'fr-FR',true);
  const password = 'synthetic-password';
  await page.fill('#account-name','Test');
  await page.fill('#create-password',password);
  await page.fill('#create-password-confirm',password);
  await page.tap('#create-account-form [type=submit]');
  await page.waitForSelector('#recovery-dialog[open]');
  await page.goBack();
  assert.ok(await page.isVisible('#recovery-dialog'));
  await page.check('#recovery-confirm');
  await page.tap('#recovery-done');
  await page.tap('#navigation-toggle');
  await page.tap('#lock-button');
  await page.fill('#unlock-password',password);
  await page.tap('#unlock-form [type=submit]');
  await page.waitForSelector('#navigation-friends');
  assert.ok(await page.isHidden('#auth-dialog'));
  await done();
}

// A saved desktop quality can exceed the mobile encoder limits. Switching
// sources must also remove the screen-only cap without opening a device.
async function captureSettings(page,locale) {
  const {screen,camera,hint}=await page.evaluate(()=>{
    const field=id=>document.getElementById('capture-'+id);
    const maxEnabled=select=>Math.max(...Array.from(select.options)
      .filter(option=>!option.disabled).map(option=>Number(option.value)));
    const prepare=kind=>{
      const size=field('resolution'),fps=field('fps'),jpeg=field('compatibility');
      size.value='1080';
      fps.value='30';
      jpeg.checked=false;
      field('system-audio').checked=true;
      window.OchatScreenShare.prepare({kind,voice:{room:{id:selectedRoom,name:'Test'}},
        editing:false,nativeScreen:true,soundAvailable:false});
      return {size:Number(size.value),maxSize:maxEnabled(size),fps:Number(fps.value),
        maxFps:maxEnabled(fps),jpeg:jpeg.checked && jpeg.disabled,audio:field('system-audio').checked};
    };
    const screen=prepare('screen');
    const hint=field('options-hint').textContent;
    return {screen,hint,camera:prepare('camera')};
  });
  assert.deepEqual(screen,{size:720,maxSize:720,fps:10,maxFps:10,jpeg:true,audio:false});
  assert.match(hint,locale==='fr-FR'?/arrêter le partage depuis la notification Android/:/stop sharing from the Android notification/);
  assert.deepEqual(camera,{size:1080,maxSize:1080,fps:15,maxFps:15,jpeg:true,audio:false});
}

async function stableProfileBio(browser) {
  const {page,done}=await open(browser,'fr-FR');
  await page.evaluate(()=>{
    const peer=snapshotFor(selectedRoom).peers[0];
    peer.bio='Paris 😎 🕶️';
    showPeer(peer.id,peer.name);
  });
  for(const [width,height] of [[360,720],[1024,728]]){
    await page.setViewportSize({width,height});
    await page.waitForFunction(()=>{
      const images=document.querySelectorAll('#peer-bio img.twemoji');
      return images.length===2 && [...images].every(image=>image.complete && image.naturalWidth && getComputedStyle(image).opacity==='1');
    });
    const result=await page.evaluate(async()=>{
      const bio=document.getElementById('peer-bio'),images=[...bio.querySelectorAll('img.twemoji')];
      for(const ping of [42,68,31]){
        snapshotFor(selectedRoom).peers[0].latency_ms=ping;
        renderPeerCard();
        await new Promise(requestAnimationFrame);
        if(!images.every(image=>bio.contains(image) && getComputedStyle(image).opacity==='1'))return 'Reloaded emoji';
      }
      return images.map(image=>image.getAttribute('src'));
    });
    assert.deepEqual(result,['vendor/twemoji/svg/1f60e.svg','vendor/twemoji/svg/1f576.svg'],String(width)+'×'+height);
  }
  await done();
}

async function chat(browser,locale) {
  const {page,done} = await open(browser,locale);
  await captureSettings(page,locale);
  const input = page.locator('#message');
  for(const id of ['window-minimize','window-close']){
    assert.ok(await page.isHidden('#'+id),id);
  }
  await page.locator('#timeline .message-toolbar button:last-child').first().tap();
  await page.waitForSelector('#message-tools-dialog[open]');
  await page.goBack();
  assert.ok(await page.isHidden('#message-tools-dialog'));
  await input.fill('Bonjour');
  await input.press('End');
  await input.press('Enter');
  assert.equal(await input.inputValue(),'Bonjour\n');
  // Keyboard-sized viewports, narrow portraits and a tablet in both orientations.
  for(const [width,height] of [[320,570],[360,328],[740,310],[800,1024],[1024,728],[360,720]]){
    await page.setViewportSize({width,height});
    await page.waitForFunction(h=>document.body.offsetHeight===h,height);
    assert.equal(await page.isVisible('#navigation-dialog'),width>=900);
    const inside=await page.evaluate(()=>{
      const {x,y,width,height}=document.getElementById('send-button').getBoundingClientRect();
      return document.documentElement.scrollWidth<=innerWidth && width>=44 && height>=44 &&
        x>=0 && y>=0 && x+width<=innerWidth && y+height<=innerHeight &&
        !!document.elementFromPoint(x+width/2,y+height/2)?.closest('#send-button');
    });
    assert.ok(inside,String(width)+'×'+height);
  }
  await page.tap('#navigation-toggle');
  assert.ok(await page.locator('#room-channels [data-kind=voice]').count());
  await page.goBack();
  assert.ok(await page.isHidden('#navigation-dialog'));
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
  await page.waitForFunction(()=>!document.getElementById('message').value);
  await page.goBack();
  await page.waitForSelector('#navigation-friends');
  await page.tap('#navigation-toggle');
  await page.tap('#spaces-groups');
  await page.tap('#room-conversation-tabs .conversation-tab');
  assert.equal(await input.inputValue(),'Bonjour\n');
  await page.tap('#send-button');
  await page.waitForFunction(()=>!document.getElementById('message').value);
  const sent=await page.evaluate(()=>window.__qaCalls.filter(c=>c.command==='send_text').map(c=>c.args));
  assert.equal(sent.length,2);
  assert.equal(sent[0].text,'Private');
  assert.equal(sent[0].channel,null);
  assert.equal(sent[1].text,'Bonjour\n');
  assert.ok(sent[1].room && sent[1].channel);
  assert.notEqual(sent[0].room,sent[1].room);
  await page.tap('#navigation-toggle');
  await page.tap('#settings-button');
  await page.waitForSelector('#settings-dialog[open]');
  await soundPreviews(page);
  assert.equal(await page.locator('#settings-section option[value=audio]').count(),1);
  await page.selectOption('#settings-section','audio');
  for (const id of ['input-device','output-device','refresh-devices','talk-key']) {
    assert.ok(await page.isHidden('#'+id),id);
  }
  for (const id of ['input-volume','output-volume','test-microphone','voice-mode','echo-cancellation']) {
    assert.ok(await page.isVisible('#'+id),id);
  }
  assert.deepEqual(await page.evaluate(()=>window.__qaMicrophone),[]);
  await page.tap('#test-microphone');
  await page.waitForSelector('#stop-test');
  assert.equal(await page.evaluate(()=>document.getElementById('microphone-level').value),0.25);
  assert.equal(await page.locator('#settings-section option[value=notifications]').count(),1);
  assert.ok(await page.isVisible('#settings-dialog'));
  const control = '#android-local-network';
  const calls = () => page.evaluate(()=>window.__qaNetwork.calls);
  assert.deepEqual(await calls(),[]);
  await page.selectOption('#settings-section','privacy');
  const mic = await page.evaluate(()=>window.__qaMicrophone);
  assert.equal(mic[0],'test_microphone');
  assert.equal(mic.at(-1),'stop_microphone_test');
  assert.equal(mic.filter(c=>c==='test_microphone').length,1);
  await page.waitForSelector('#settings-panel-privacy '+control);
  assert.deepEqual(await calls(),[false]);
  for(const id of ['tor-enabled','relay-only']){
    await page.check('#'+id);
    assert.ok(await page.isHidden(control));
    await page.uncheck('#'+id);
    await page.waitForSelector(control);
  }
  await page.goBack();
  assert.ok(await page.isHidden('#settings-dialog'));
  await page.evaluate(()=>document.getElementById('join-button').click());
  await page.waitForSelector('#join-dialog '+control);
  assert.ok((await calls()).every(value=>value===false));
  assert.match(await page.innerText(control+' button'),locale==='fr-FR'?/réseau local/:/local network/);
  await page.tap(control+' button');
  assert.ok(await page.isVisible('#join-dialog'));
  assert.match(await page.innerText(control),locale==='fr-FR'?/réglages Android/:/Android settings/);
  await page.evaluate(()=>{window.__qaNetwork.granted=true;});
  await page.tap(control+' button');
  assert.ok(await page.isHidden(control));
  assert.equal((await calls()).filter(Boolean).length,2);
  await page.goBack();
  const desktop=await page.evaluate(()=>window.__qaCalls.map(c=>c.command).filter(c=>[
    'open_visual_viewer','send_dropped_files','set_taskbar_unread',
    'check_for_updates','audio_devices'
  ].includes(c)));
  assert.deepEqual(desktop,[]);
  await done();
}

(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,channel:process.env.OCHAT_QA_BROWSER || 'msedge'});
    await account(browser);
    await stableProfileBio(browser);
    for(const locale of ['fr-FR','en-US']){
      await outdatedWebView(browser,locale);
      await chat(browser,locale);
      const {page,done}=await open(browser,locale);
      await mobileChat(page);
      await done();
    }
    console.log('Android browser simulation passed — account, messaging, Back, resizing, group calls, voice notes, GIFs, photos, files, camera and screen options, FR/EN.');
  }finally{await browser?.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
