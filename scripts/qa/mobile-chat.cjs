/* Shared touch scenarios. Only the local browser fixture handles these commands.
   Keep the real mobile UI, event listener and iOS command allowlist in the loop. */
const assert = require('node:assert/strict');

function mobileBridge() {
  const tauri=window.__TAURI__, invoke=tauri.core.invoke;
  // Never prompt for or capture real devices, even if a platform check regresses.
  if(navigator.mediaDevices){
    for(const method of ['getUserMedia','getDisplayMedia']){
      navigator.mediaDevices[method]=async()=>{throw new Error('No device in mobile QA');};
    }
  }
  tauri.event.listen=async(name,handle)=>{
    if(name==='ochat')window.__event=payload=>handle({payload});
    return ()=>{};
  };
  let token=0,recording=0,testing=false,quota=null,screen,receivedNote;
  const control=(kind,media)=>({kind,media,session:'qa-'+kind,active:true,profile:{codec:'jpeg',width:320,height:180,fps:10}});
  const disk={free_bytes:2**30,total_bytes:2**34,low_space:false};
  const library={recent:['✨','❤️','👍'],favorites:[],saved_images:[]};
  const gif='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const note=()=>{
    // One second of silence in the same mono 48 kHz WAV format as Ochat.
    const bytes=new Uint8Array(44+96000), view=new DataView(bytes.buffer);
    for(const [offset,text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])bytes.set(new TextEncoder().encode(text),offset);
    for(const [offset,value] of [[4,bytes.length-8],[16,16],[24,48000],[28,96000],[40,96000]])view.setUint32(offset,value,true);
    for(const [offset,value] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(offset,value,true);
    return bytes.buffer;
  };
  tauri.core.invoke=async(command,args={})=>{
    const result=await invoke(command,args);
    switch(command) {
      case 'storage_space':return disk;
      case 'set_storage_quota':quota=args.bytes;break;
      case 'storage_status':break;
      case 'transfer_history':return [];
      case 'discord_webhook_status':return {configured:false,enabled:false};
      case 'screen_capture_capabilities':return {native:true,gallery:false,full_display:!!window.__OCHAT_IOS__};
      case 'prepare_capture':return crypto.randomUUID();
      case 'start_ios_camera':return control('camera',args.media);
      case 'start_linux_screen':return new Promise((resolve,reject)=>{
        if(args.fullDisplay&&window.__displayDenied)return reject('Display capture not authorized by signing profile');
        screen={request:args.request,confirm:()=>resolve(control('screen',args.media)),cancel:()=>reject('Cancelled')};
      });
      case 'confirm_linux_screen':case 'stop_linux_screen':
        if(screen?.request===args.request) {
          if(command==='confirm_linux_screen')screen.confirm();else screen.cancel();
          screen=null;
        }
        return;
      case 'test_microphone':testing=true;return;
      case 'stop_microphone_test':testing=false;return;
      case 'audio_status':return {...result,testing,level:testing ? .25 : 0};
      case 'set_audio_route':return args.speaker==null?'system':args.speaker?'speaker':'receiver';
      case 'start_voice_message':return 'recording-'+(++recording);
      case 'voice_message_status':return {seconds:1,level:.12,full:false};
      case 'finish_voice_message':return note();
      case 'receive_chat_media':receivedNote=args.id;return true;
      case 'chat_media_info':return args.id===receivedNote ? {size:96044,mime:'audio/wav',too_large:false} : null;
      case 'chat_media_chunk':return args.id===receivedNote ? note().slice(args.offset) : null;
      case 'begin_message_images':return ++token;
      case 'favorite_risibank':library.favorites=args.active?[args.media]:[];return library;
      case 'favorite_chat_image':library.saved_images=args.active?[{hash:args.hash,name:args.name}]:[];return library;
      case 'media_library':return library;
      case 'risibank_browse':{
        const id=10+args.page;
        return {medias:[{id,slug:'demo-'+id,cache_url:'https://risibank.fr/cache/medias/'+id+'/full.gif'}],has_more:args.page===1};
      }
      case 'risibank_image':return args.animated ? gif : result;
      case 'saved_image':return gif;
      case 'receive_file':case 'save_chat_media':return true;
      case 'send_file':return false; // Cancel the native picker.
      default:return result;
    }
    return {...disk,quota_bytes:quota,used_bytes:0,favorite_bytes:0,favorite_count:0,image_bytes:0,rooms:[]};
  };
}

const calls=(page,command)=>page.evaluate(name=>window.__qaCalls.filter(c=>c.command===name).map(c=>c.args),command);
const pressed=(page,id,on)=>page.waitForSelector('#'+id+'[aria-pressed="'+on+'"]');
// The voice state often arrives before the join sheet and keyboard have gone
// away. Sample two consecutive rendered frames without Playwright auto-scroll.
// Keep testing the whole bounding box and the actual hit target at its center.
async function reachable(page,...selectors) {
  try{
    await page.waitForFunction(async selectors=>{
      const sample=()=>{
        const layout=[];
        for(const selector of selectors){
          const node=document.querySelector(selector);
          if(!node)return null;
          const {x,y,width,height}=node.getBoundingClientRect();
          if(x<0 || y<0 || x+width>innerWidth+1 || y+height>innerHeight+1 ||
             !width || !height || !node.contains(document.elementFromPoint(x+width/2,y+height/2)))return null;
          layout.push(x,y,width,height);
        }
        return layout.join(',');
      };
      const first=sample();
      if(!first)return false;
      await new Promise(resolve=>requestAnimationFrame(resolve));
      return first===sample();
    },selectors,{timeout:18000});
  }catch(error){
    throw new Error(selectors.join(', ')+' should be tappable without scrolling at '+JSON.stringify(page.viewportSize()),{cause:error});
  }
}

async function groupVoice(page,resize) {
  const {room,channel}=await page.evaluate(()=>{
    // The test double publishes the same snapshots as the native event loop.
    const invoke=window.__TAURI__.core.invoke;
    let group=snapshotFor(selectedRoom);
    window.__TAURI__.core.invoke=async(command,args={})=>{
      const result=await invoke(command,args);
      if(command==='room_snapshots')return result.map(s=>s.room.id===group.room.id?group:s);
      if(command==='snapshot' || command==='select_room' && args.id===group.room.id)return group;
      if(args.room!==group.room.id)return result;
      if(command==='join_voice_channel')group={...group,voice:true,voice_channel:args.channel,voice_session:'simulated',voice_started_at:Date.now(),muted:args.muted};
      else if(command==='set_muted')group={...group,muted:args.muted};
      else if(command==='set_deafened')group={...group,deafened:args.deafened};
      else if(command==='stop_voice')group={...group,voice:false,voice_channel:null,voice_session:null,muted:false,deafened:false};
      else return result;
      window.__event({type:'room_state',snapshot:group});
      window.__event({type:'state',snapshot:group});
      return result;
    };
    return {room:group.room.id,channel:group.channels.find(c=>c.name==='Lounge').id};
  });
  await page.tap('#navigation-toggle');
  await page.locator('#room-channels [data-kind=voice] .channel-select').nth(1).tap();
  await page.waitForSelector('#join-voice[open] #join-confirm');
  assert.match(await page.innerText('#join-target'),/Lounge/);
  assert.deepEqual(await calls(page,'join_voice_channel'),[]);
  await page.check('#join-muted');
  await page.tap('#join-confirm');
  await pressed(page,'mute-button',true);
  await page.waitForSelector('#join-voice',{state:'hidden'});
  assert.deepEqual(await calls(page,'join_voice_channel'),[{room,channel,muted:true}]);
  assert.deepEqual(await calls(page,'call_peer'),[]);
  assert.deepEqual((await calls(page,'set_audio_route')).at(-1),{room,speaker:true,automatic:true});
  await reachable(page,'#mute-button','#deafen-button','#speaker-button','#camera-button','#screen-button','#stop-voice');
  assert.ok(await page.isHidden('#voice-bar .quick-device-menu'));
  await page.tap('#mute-button');
  await pressed(page,'mute-button',false);
  assert.deepEqual(await calls(page,'set_muted'),[{room,muted:false}]);
  await video(page,room,channel);
  await page.tap('#deafen-button');
  await pressed(page,'deafen-button',true);
  await resize(page,852,393);
  await reachable(page,'#mute-button','#deafen-button','#speaker-button','#stop-voice');
  await page.tap('#deafen-button');
  await pressed(page,'deafen-button',false);
  assert.deepEqual(await calls(page,'set_deafened'),[{room,deafened:true},{room,deafened:false}]);
  await page.evaluate(()=>window.__event({type:'audio_route',output:'headset',disconnected:false}));
  await page.waitForSelector('#speaker-button[data-output=headset]');
  for(const on of [true,false]){
    await page.tap('#speaker-button');
    await pressed(page,'speaker-button',on);
    assert.deepEqual((await calls(page,'set_audio_route')).at(-1),{speaker:on,automatic:false,room});
  }
  // Changing channels must not briefly turn the loudspeaker back on.
  const before=(await calls(page,'set_audio_route')).length;
  await page.tap('#navigation-toggle');
  await page.locator('#room-channels [data-kind=voice] .channel-select').first().tap();
  await page.tap('#join-confirm');
  await page.waitForFunction(()=>activeVoice()?.voice_channel===activeVoice()?.channels.find(c=>c.name==='General').id);
  await page.waitForSelector('#speaker-button[data-output=receiver]');
  assert.deepEqual((await calls(page,'set_audio_route')).slice(before),[
    {room,speaker:null,automatic:false},{room,speaker:false,automatic:false}
  ]);
  await page.tap('#stop-voice');
  await page.waitForSelector('#voice-bar',{state:'hidden'});
  assert.deepEqual(await calls(page,'stop_voice'),[{room}]);
  assert.deepEqual((await calls(page,'set_audio_route')).at(-1),{room,speaker:null,automatic:false});
  assert.deepEqual(await calls(page,'audio_devices'),[]);
}

async function video(page,room,media) {
  const backgroundAndReturn=()=>page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const {peer,connection,ios,data}=await page.evaluate(()=>{
    const source=snapshotFor(selectedRoom).peers.find(p=>p.voice_channel===activeVoice().voice_channel);
    const canvas=document.createElement('canvas');
    canvas.width=320;canvas.height=180;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#5865F2';ctx.fillRect(0,0,320,180);
    return {peer:source.id,connection:source.voice_session,ios:window.OchatMobile.ios,
      data:canvas.toDataURL('image/jpeg').split(',')[1]};
  });
  const frame={room,sequence:1,timestamp:1000,key:true,data};
  const emit=event=>page.evaluate(event=>window.__event(event),event);
  const control={kind:'camera',media,connection,session:'qa-peer',active:true,profile:{codec:'jpeg',width:320,height:180,fps:10}};
  await emit({type:'visual_available',room,peer,control});
  await page.waitForSelector('.visual-watch');
  assert.deepEqual(await calls(page,'watch_visual'),[]);
  await page.tap('.visual-watch');
  await emit({type:'visual_packet',peer,control,...frame});
  await page.waitForSelector('.video-image');
  if(ios){
    await backgroundAndReturn();
    assert.deepEqual((await calls(page,'request_visual_keyframe')).at(-1),{room,peer,control});
  }
  await page.tap('.visual-watch');
  await emit({type:'visual_stopped',room,peer,control});
  assert.deepEqual((await calls(page,'watch_visual')).map(a=>[a.peer,a.watching]),[[peer,true],[peer,false]]);
  await page.tap('#camera-button');
  await page.waitForSelector('#capture-options-dialog[open] #capture-start:enabled');
  assert.deepEqual(await calls(page,'start_ios_camera'),[]);
  if(ios){
    assert.equal(await page.inputValue('#camera-facing'),'front');
    await page.selectOption('#camera-facing','rear');
    await page.tap('#capture-start');
    await pressed(page,'camera-button',true);
    const [camera]=await calls(page,'start_ios_camera');
    assert.ok(camera.rear && camera.media===media && camera.room===room && camera.lease==='simulated');
    const {request}=camera;
    await emit({type:'native_camera_frame',request,...frame,control:{...control,connection:camera.lease,session:'qa-camera'}});
    await page.waitForSelector('.video-image');
    assert.deepEqual(await calls(page,'acknowledge_camera_preview'),[{request}]);
    await backgroundAndReturn();
    await pressed(page,'camera-button',false);
    assert.deepEqual(await calls(page,'stop_ios_camera'),[{request}]);
  }else{
    await page.goBack();
    assert.deepEqual(await calls(page,'start_visual'),[]);
  }
  // MediaProjection (Android) and the iOS app capture both require a private
  // preview before sharing. Closing the preview must release the pending request.
  for(const action of ios?['cancel','display','confirm']:['cancel','confirm']){
    await page.tap('#screen-button');
    await page.waitForSelector('#capture-options-dialog[open] #capture-start:enabled');
    assert.ok(Number(await page.inputValue('#capture-fps'))<=10);
    assert.ok(Number(await page.inputValue('#capture-resolution'))<=720);
    if(ios){
      await reachable(page,'#ios-screen-scope');
      assert.equal(await page.inputValue('#ios-screen-scope'),'app');
      if(action==='display'){
        await page.selectOption('#ios-screen-scope','display');
        assert.match(await page.innerText('#capture-options-hint'),/background|arrière-plan/);
      }
    }
    await page.tap('#capture-start');
    const {request,fullDisplay}= (await calls(page,'start_linux_screen')).at(-1);
    assert.equal(!!fullDisplay,action==='display');
    await emit({type:'native_screen_frame',room,request,preview:true,data});
    await page.waitForSelector('#screen-preview[open] #preview-confirm');
    await reachable(page,'#preview-cancel','#preview-confirm');
    assert.ok(!(await calls(page,'confirm_linux_screen')).some(c=>c.request===request));
    if(fullDisplay)assert.match(await page.innerText('#preview-confirm'),/entire screen|tout l’écran/i);
    await page.tap(action==='cancel'?'#preview-cancel':'#preview-confirm');
    if(action!=='cancel'){
      await pressed(page,'screen-button',true);
      assert.deepEqual((await calls(page,'confirm_linux_screen')).at(-1),{request});
      await backgroundAndReturn();
      assert.deepEqual(await calls(page,'stop_voice'),[]);
      if(!ios||fullDisplay){
        assert.equal(await page.getAttribute('#screen-button','aria-pressed'),'true');
        assert.ok(!(await calls(page,'stop_linux_screen')).some(c=>c.request===request));
        // A private recovery sheet must end capture on both platforms.
        await page.evaluate(()=>prepareDialog('recovery-dialog'));
        assert.deepEqual(await calls(page,'stop_voice'),[]);
      }
    }
    await pressed(page,'screen-button',false);
    assert.deepEqual((await calls(page,'stop_linux_screen')).at(-1),{request});
  }
  assert.deepEqual((await calls(page,'stop_visual')).map(a=>a.control.kind),ios?['camera','screen','screen']:['screen']);
  if(ios){
    // Refusing a full-display stream must not silently start an app capture.
    const count=(await calls(page,'start_linux_screen')).length;
    await page.evaluate(()=>window.__displayDenied=true);
    await page.tap('#screen-button');
    await page.waitForSelector('#capture-options-dialog[open] #capture-start:enabled');
    await page.selectOption('#ios-screen-scope','display');
    await page.tap('#capture-start');
    await page.waitForSelector('#capture-options-dialog[open] #capture-options-error:not(:empty)');
    assert.match(await page.innerText('#capture-options-error'),/signature|signing profile/i);
    assert.equal(await page.inputValue('#ios-screen-scope'),'app');
    assert.equal((await calls(page,'start_linux_screen')).length,count+1);
    await page.tap('#capture-options-dialog .close-dialog');
    await page.evaluate(()=>delete window.__displayDenied);
  }
}

async function prepareAudioSink(page,selector) {
  // Playwright's Windows WebKit port raises MEDIA_ERR_SRC_NOT_SUPPORTED for
  // WAV object URLs. Only stub the audio sink there. The WAV parser, waveform,
  // route switching and event listeners still run as they do on the phone.
  if(process.platform==='win32' && page.context().browser().browserType().name()==='webkit'){
    await page.locator(selector).evaluate(player=>{
      Object.defineProperties(player,{src:{writable:true,value:''},paused:{writable:true,value:true}});
      player.play=async()=>{player.paused=false;player.dispatchEvent(new Event('play'));};
      player.pause=()=>{if(!player.paused){player.paused=true;player.dispatchEvent(new Event('pause'));}};
      player.load=()=>{player.src='';};
    });
  }
}

async function voiceNotes(page,target) {
  await prepareAudioSink(page,'#voice-message-preview');
  await page.tap('#voice-message-button');
  await page.waitForSelector('#voice-message-stop');
  await reachable(page,'#voice-message-stop','#voice-message-cancel');
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForSelector('#voice-message-panel',{state:'hidden'});
  assert.deepEqual(await calls(page,'cancel_voice_message'),[{id:'recording-1'}]);
  await page.tap('#voice-message-button');
  await page.tap('#voice-message-stop');
  await page.waitForSelector('#voice-message-send');
  await page.waitForSelector('#voice-preview-wave [data-signal=ready]');
  assert.deepEqual(await calls(page,'start_voice_message'),[target,target]);
  assert.deepEqual(await calls(page,'finish_voice_message'),[{id:'recording-2'}]);
  assert.deepEqual(await calls(page,'send_voice_message'),[]);
  await reachable(page,'#voice-preview-play','#voice-preview-speaker','#voice-message-send','#voice-message-cancel');
  await page.tap('#voice-preview-speaker');
  await pressed(page,'voice-preview-speaker',false);
  assert.deepEqual(await calls(page,'set_audio_route'),[]);
  await page.tap('#voice-preview-play');
  await page.waitForFunction(()=>window.__qaCalls.some(c=>c.command==='set_audio_route'));
  assert.deepEqual((await calls(page,'set_audio_route'))[0],{room:null,speaker:false,automatic:false});
  await page.waitForFunction(()=>!document.getElementById('voice-message-preview').paused);
  await page.tap('#voice-preview-speaker');
  await pressed(page,'voice-preview-speaker',true);
  assert.deepEqual((await calls(page,'set_audio_route'))[1],{room:null,speaker:true,automatic:false});
  await page.tap('#voice-message-send');
  await page.waitForSelector('#voice-message-panel',{state:'hidden'});
  assert.deepEqual(await calls(page,'send_voice_message'),[{id:'recording-2'}]);
  assert.deepEqual((await calls(page,'set_audio_route')).at(-1),{room:null,speaker:null,automatic:false});
}

async function incomingNote(page,target,resize) {
  const scope={room:target.room,peer:'b'.repeat(64),id:'qa-note'};
  const routes=await calls(page,'set_audio_route');
  await page.evaluate(({room,peer,id})=>window.__event({
    type:'file_offered',room,channel:selectedChannel(),peer,name:'Maya',timestamp:Date.now(),
    offer:{id,name:'Voice message.wav',size:96044},outgoing:false
  }),scope);
  await page.waitForSelector('.voice-note .speaker-button');
  await prepareAudioSink(page,'.voice-note audio');
  await page.tap('.voice-note .speaker-button');
  assert.deepEqual(await calls(page,'receive_chat_media'),[]);
  assert.deepEqual(await calls(page,'set_audio_route'),routes);
  await page.tap('.voice-note .voice-play');
  await page.waitForSelector('.voice-note[data-playing=true] [data-signal=ready]');
  assert.deepEqual(await calls(page,'receive_chat_media'),[scope]);
  assert.deepEqual(await calls(page,'chat_media_chunk'),[{...scope,offset:0}]);
  assert.deepEqual((await calls(page,'set_audio_route'))[routes.length],{room:null,speaker:false,automatic:false});
  await page.evaluate(()=>window.__event({type:'audio_route',output:'system',disconnected:true}));
  await page.waitForSelector('.voice-note[data-playing=false]');
  assert.deepEqual((await calls(page,'set_audio_route')).at(-1),{room:null,speaker:null,automatic:false});
  // Inspect the actual bars, not just their flex container. With a fixed gap
  // their paint can run under the duration and speaker controls on small phones.
  for(const [width,height] of [[393,852],[320,568]]){
    await resize(page,width,height);
    const fits=await page.locator('.voice-note').evaluate(note=>{
      const bars=[...note.querySelectorAll('.audio-waveform-bars i')].map(bar=>bar.getBoundingClientRect());
      const clock=note.querySelector('.chat-media-clock').getBoundingClientRect();
      const speaker=note.querySelector('.speaker-button').getBoundingClientRect();
      return bars.some(box=>box.width>0) && bars.every(box=>box.right<=clock.left+1) && clock.right<=speaker.left+1;
    });
    assert.ok(fits,'Incoming voice note overlaps its controls at '+width+'px');
  }
}

async function media(page,target,resize) {
  const {width,height}=page.viewportSize();
  const destination={...target,replyTo:null};
  const item='#risibank-grid .risibank-item';
  await page.tap('#gif-button');
  await page.waitForSelector('#risibank-dialog:modal '+item+'[aria-busy=false]');
  assert.equal(await page.getAttribute('[data-meme-mode=latest]','aria-selected'),'true');
  await page.fill('#risibank-search','demo');
  await resize(page,width,421);
  await reachable(page,'#risibank-search');
  await page.press('#risibank-search','Enter');
  await resize(page,width,height);
  await page.tap('#risibank-next');
  await page.waitForSelector(item+' img[alt="demo 12"]');
  await page.tap('#risibank-previous');
  await page.waitForSelector(item+' img[alt="demo 11"]');
  assert.deepEqual((await calls(page,'risibank_browse')).slice(-3),[
    {query:'demo',page:1},{query:'demo',page:2},{query:'demo',page:1}
  ]);
  await page.tap('.meme-favorite');
  await page.waitForSelector('.meme-favorite[aria-pressed=true]');
  await page.tap('[data-meme-mode=favorites]');
  await page.tap(item);
  await page.waitForSelector('#meme-send:enabled');
  const url='https://risibank.fr/cache/medias/11/full.gif';
  assert.ok((await calls(page,'risibank_image')).some(args=>args.animated && args.url===url));
  assert.match(await page.getAttribute('.meme-preview img','src'),/^data:image\/gif;/);
  await resize(page,852,393);
  await reachable(page,'#meme-send','#meme-back');
  await page.tap('#meme-back');
  await resize(page,width,height);
  assert.deepEqual(await calls(page,'send_risibank_image'),[]);
  await page.tap(item);
  await page.tap('#meme-send');
  await page.waitForSelector('#risibank-dialog',{state:'hidden'});
  assert.deepEqual(await calls(page,'send_risibank_image'),[{...destination,url}]);

  // Use an in-memory image through the actual chooser, without touching a gallery.
  const data=await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
  for(const action of ['back','send']){
    await page.tap('#composer-add');
    const [chooser]=await Promise.all([
      page.waitForEvent('filechooser'),page.tap('[data-control=photo-button]')
    ]);
    await chooser.setFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
    await page.waitForSelector('#risibank-dialog:modal #meme-send:enabled');
    assert.deepEqual(await calls(page,'send_clipboard_image'),[]);
    await page.tap('#meme-'+action);
    await page.waitForSelector('#risibank-dialog',{state:'hidden'});
  }
  assert.deepEqual(await calls(page,'send_clipboard_image'),[{...destination,data}]);
  await page.tap('#composer-add');
  await page.tap('[data-control=attach-button]');
  const locale=await page.getAttribute('html','lang');
  assert.deepEqual(await calls(page,'send_file'),[{locale,replyTo:null}]);

  const peer='b'.repeat(64),hash='c'.repeat(64);
  await page.evaluate(({peer,hash})=>window.__event({
    type:'message',id:'synthetic-image',room:selectedRoom,channel:selectedChannel(),peer,name:'Maya',
    timestamp:Date.now(),text:'ochat-image:'+hash,emojis:[],mentions:[]
  }),{peer,hash});
  await page.waitForSelector('#timeline .message-image-media.ready');
  assert.ok((await calls(page,'message_image')).some(args=>args.hash===hash && args.room===target.room &&
    args.channel===target.channel && args.peer===peer && args.requestToken>0));
  // Touch the new image before the normal read timeout. If pointerdown clears
  // the unread divider early, the star can move out from under the click.
  await page.tap('[data-favorite-image]');
  await page.waitForSelector('[data-favorite-image][aria-pressed=true]');
  await page.tap('#gif-button');
  await page.tap('[data-meme-mode=favorites]');
  await page.locator(item).first().tap();
  await page.tap('#meme-send');
  await page.waitForSelector('#risibank-dialog',{state:'hidden'});
  assert.deepEqual(await calls(page,'send_saved_image'),[{...destination,hash}]);

  for(const id of ['decline','accept']) {
    const scope={room:target.room,peer,id};
    await page.evaluate(({room,peer,id})=>window.__event({
      type:'file_offered',room,channel:selectedChannel(),peer,name:'Maya',timestamp:Date.now(),
      offer:{id,name:'sample.txt',size:10},outgoing:false
    }),scope);
    const card='#timeline .file-card[data-file-id="'+id+'"]';
    await page.waitForSelector(card+' .file-actions');
    assert.deepEqual(await calls(page,'receive_file'),[]);
    if(id==='decline'){
      await page.tap(card+' .file-actions button:last-child');
      await page.waitForSelector(card+'[data-resolved=declined]');
      assert.deepEqual(await calls(page,'reject_file'),[scope]);
    }else{
      await page.tap(card+' .file-actions .primary');
      await page.tap(card+' .mobile-save');
      assert.deepEqual(await calls(page,'receive_file'),[scope]);
      assert.deepEqual(await calls(page,'save_chat_media'),[{...scope,name:'sample.txt'}]);
    }
  }
  assert.deepEqual(await calls(page,'send_text'),[]);
}

async function resizeAndroid(page,width,height) {
  await page.setViewportSize({width,height});
  await page.waitForFunction(h=>document.body.offsetHeight===h,height);
}

async function soundPreviews(page) {
  await page.selectOption('#settings-section','notifications');
  const cues=['join','leave','screen'];
  assert.deepEqual(await calls(page,'preview_call_sound'),[]);
  for(const cue of cues)await page.tap('[data-preview-cue='+cue+']');
  assert.deepEqual(await calls(page,'preview_call_sound'),cues.map(cue=>({cue,volume:.35})));
}

async function mobileChat(page,resize=resizeAndroid) {
  const outbound=[];
  await page.route(/^https?:/,route=>{
    const url=new URL(route.request().url());
    if(url.origin===new URL(page.url()).origin)return route.continue();
    outbound.push(url.origin);
    return route.abort();
  });
  const {width,height}=page.viewportSize();
  const target=await page.evaluate(()=>({room:selectedRoom,channel:selectedChannel()}));
  await resize(page,width,height);
  await voiceNotes(page,target);
  await incomingNote(page,target,resize);
  await resize(page,width,height);
  await groupVoice(page,resize);
  await resize(page,width,height);
  await media(page,target,resize);
  assert.deepEqual(outbound,[]);
}

module.exports={mobileBridge,mobileChat,soundPreviews,reachable};
