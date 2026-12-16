// Simulate a replacement WebView attached to an already authenticated native
// process. All media and identities are synthetic. No persistent login data.
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const {mobileBridge}=require('./mobile-chat.cjs');

function setup(ios){
  window.__OCHAT_IOS__=ios;
  const core=window.__TAURI__.core,read=core.invoke;
  window.__sawAuth=false;
  new MutationObserver(changes=>{
    if(changes.some(({target})=>target.id==='auth-dialog'))window.__sawAuth=true;
  }).observe(document,{subtree:true,attributes:true,attributeFilter:['open']});
  core.invoke=async(command,args={})=>{
    if(command==='account_status')return true;
    if(command!=='resume_mobile_session')return read(command,args);
    const mode=location.search.slice(1);
    if(mode==='locked')return null;
    if(mode==='error')throw new Error('Bridge unavailable');
    const settings=await read('get_settings');
    settings.tor_enabled=true;
    const [group,dm]=await read('room_snapshots');
    const voice=mode==='private'?dm:group;
    voice.voice=true;
    voice.muted=true;
    if(voice===dm)voice.call={id:'private',name:'Maya',status:'active',peer:dm.peers[0].id};
    else {
      voice.voice_channel=group.channels.find(c=>c.kind==='voice').id;
      voice.voice_session='ongoing';
    }
    const media=voice.call?.id||voice.voice_channel;
    const screen={request:'active-request',room:voice.room.id,full_display:true,
      lease:mode==='stale'?'past':voice.call?.id||voice.voice_session,
      control:{kind:'screen',active:true,session:'shared',media,profile:{codec:'jpeg',height:360,fps:10}}};
    if(mode==='ended')window.__event({type:'native_screen_stopped',request:screen.request,room:screen.room});
    const snapshot=mode==='other'?dm:voice;
    return {account:{snapshot,settings,rooms:[group.room,dm.room]},voice,output:'receiver',screen};
  };
}

async function test(browser,ios){
  const page=await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true,
    userAgent:ios?'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15':'Mozilla/5.0 (Linux; Android 17) Chrome/158 Mobile',
    reducedMotion:'reduce'});
  page.setDefaultTimeout(7500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.addInitScript({content:'('+fixture+')("dark",false);('+mobileBridge+')();('+setup+')('+ios+');'});
  const url='http://127.0.0.1:'+server.address().port+'/?';
  for(const mode of ['private','other','stale','ended','error','locked']){
    await page.goto(url+mode);
    if(mode==='error'){
      await page.waitForSelector('#resume-error[open]');
      assert.equal(await page.evaluate(()=>window.__sawAuth),false);
      continue;
    }
    if(mode==='locked'){
      await page.waitForSelector('#auth-dialog[open][data-mode="unlock"]');
      continue;
    }
    await page.waitForSelector('#lock-button:not([disabled])',{state:'attached'});
    const shared=mode==='private'||mode==='other';
    const result=await page.evaluate(()=>({
      auth:window.__sawAuth,voice:!document.getElementById('voice-bar').hidden,
      output:document.getElementById('speaker-button').dataset.output,
      screen:document.getElementById('screen-button').getAttribute('aria-pressed'),
      calls:window.__qaCalls.map(c=>c.command)
    }));
    assert.equal(result.auth,false);
    assert.equal(result.voice,true);
    assert.equal(result.output,'receiver');
    assert.equal(result.screen,String(shared));
    assert.deepEqual(result.calls.filter(name=>['unlock_account','lock_account','join_voice_channel',
      'call_peer','set_audio_route','start_linux_screen','confirm_linux_screen','notify_discord_online',
      'reconnect_room','save_settings'].includes(name)),[]);
    if(shared){
      assert.ok(result.calls.includes('acknowledge_screen_preview'));
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false})));
      assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>c.command==='stop_linux_screen')),false);
      await page.reload();
      await page.waitForSelector('#screen-button[aria-pressed="true"]',{state:'attached'});
      await page.evaluate(privateCall=>{
        if(privateCall)document.getElementById('screen-button').click();
        else window.show('settings-dialog');
      },mode==='private');
      assert.deepEqual(await page.evaluate(()=>window.__qaCalls.filter(c=>c.command==='stop_linux_screen').map(c=>c.args.request)),['active-request']);
      await page.evaluate(()=>window.lockAccount());
      await page.waitForSelector('#auth-dialog[open][data-mode="unlock"]');
    }
  }
  assert.deepEqual(errors,[]);
  console.log(ios?'iOS':'Android','document reload, calls, sharing controls, stale events, explicit lock OK');
  await page.close();
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  for(const ios of [true,false]){
    const browser=await (ios?webkit:chromium).launch(ios?{}:{channel:'msedge'});
    try{await test(browser,ios);}finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>server.close());
