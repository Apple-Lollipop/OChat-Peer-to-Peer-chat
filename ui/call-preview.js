/* No capture or transmission is requested by the voice preflight. */
(() => {
  const $ = id => document.getElementById(id);
  const systemAudioRoute = !!(window.OchatAndroid || window.OchatMobile?.ios);
  const dialog = document.createElement('dialog');
  dialog.id = 'join-voice';
  dialog.setAttribute('aria-labelledby','join-voice-title');
  dialog.innerHTML = `
    <h2 id="join-voice-title"></h2>
    <div class="call-scroll">
    <span id="join-avatar" class="avatar" aria-hidden="true"></span>
    <p id="join-target" translate="no"></p>
    <p id="join-status"></p>
    <p class="field-hint" id="join-switch" role="status" hidden></p>
    <div id="join-devices">
      <label for="join-input">Microphone</label>
      <select id="join-input" translate="no"></select>
      <label for="join-output">Speakers or headphones</label>
      <select id="join-output" translate="no"></select>
      <p class="field-hint" id="join-warning" role="status"></p>
    </div>
    <label class="checkbox-row"><span>Start with microphone muted</span><input type="checkbox" role="switch" id="join-muted"></label>
    <button class="secondary full" type="button" id="join-audio">Audio devices and levels</button>
    <p class="field-hint" id="join-privacy">Camera and screen sharing stay off until you enable them.</p>
    </div>
    <div class="dialog-actions"><button class="secondary" id="join-cancel" type="button">Cancel</button><button type="button" class="primary" id="join-confirm">Join voice</button></div>`;
  document.body.append(dialog);
  $('join-audio').onclick = () => window.OchatProductivity.openAudio().catch(toast);
  const incoming = document.createElement('label');
  incoming.className = 'checkbox-row';
  incoming.innerHTML = '<input type="checkbox" id="incoming-muted"><span>Start with microphone muted</span>';
  $('call-dialog').querySelector('.call-actions').before(incoming);
  const update = () => { incoming.hidden = $('accept-call').hidden; };
  new MutationObserver(update).observe($('accept-call'),{attributes:true,attributeFilter:['hidden']});
  $('call-dialog').addEventListener('close',()=>{ $('incoming-muted').checked=false; });
  const t=text=>window.OchatI18n?.t(text) || text;
  const fr=()=>document.documentElement.lang.startsWith('fr');
  window.addEventListener('ochat-language',()=>{
    for(const id of ['quick-input','quick-output']){
      const select=$(id);
      if(!select)continue;
      const system=select.querySelector('option[value=""]');
      if(system)system.textContent=fr()?'Par défaut sur cet appareil':'System default';
      const unavailable=select.querySelector('option[data-unavailable]');
      if(unavailable)unavailable.textContent=fr()?'Appareil sélectionné indisponible':'Selected device unavailable';
    }
    const retry=$('quick-audio-retry');
    if(retry){
      retry.textContent=fr()?'Réessayer':'Try again';
      if(!retry.hidden)retry.previousElementSibling.textContent=fr()?'Périphériques audio indisponibles. Vos réglages sont conservés.':'Could not load audio devices. Your settings are unchanged.';
    }
  });
  const callDialog=$('call-dialog');
  let presented=null,finished=null,clearCallNotice=null;
  const reasons={
    declined:['Call declined.','Appel refusé.'],
    busy:['The participant is busy.','Votre correspondant est occupé.'],
    timeout:['No answer.','Aucune réponse.'],
    cancelled:['Call cancelled.','Appel annulé.'],
    ended:['Call ended.','Appel terminé.'],
    // Either participant can report a failed call. Only a local permission
    // refusal in respond() can tell us that this phone needs Settings.
    failed:window.OchatMobile?.ios
      ? ['The call failed. Try calling again.','Échec de l’appel. Réessayez de joindre votre correspondant.']
      : ['Call audio failed. Check Audio settings.','Échec audio de l’appel. Vérifiez les réglages audio.'],
    disconnected:['Call ended: participant disconnected.','Appel terminé après la déconnexion du correspondant.']
  };
  function render(){
    const calls=[state,...roomSnapshots.values()];
    const snapshot=unlocked&&calls.find(s=>s?.room&&(!window.OchatMobile?.ios||s.room.capacity===2)&&!deletedRooms.has(s.room.id)&&s.call&&s.call.id!==finished&&
      s.call.status!=='active'&&(s===state||s.room.id!==selectedRoom));
    if(!snapshot){
      presented=null;
      if(callDialog.open)callDialog.close();
      return;
    }
    const call=snapshot.call,changed=presented?.id!==call.id||!callDialog.open;
    if(changed){
      window.OchatMobileVoice?.stopPlayback();
      clearCallNotice?.();clearCallNotice=null;
      $('call-error').textContent='';
      $('incoming-muted').checked=false;
    }
    presented={id:call.id,room:snapshot.room.id};
    profileAvatar($('call-avatar'),call.name,snapshot.peers.find(p=>p.id===call.peer)?.avatar_hash,call.peer);
    const ringing=call.status==='incoming';
    const name=ringing?(fr()?call.name+' vous appelle':call.name+' is calling'):
      call.status==='outgoing'?(fr()?'Appel vers '+call.name+'…':'Calling '+call.name+'…'):(fr()?'Connexion…':'Connecting…');
    if($('call-title').textContent!==name)$('call-title').textContent=name;
    $('call-description').textContent=t(ringing?'Your microphone stays off until you accept.':'Your microphone starts only after the call is accepted.');
    $('accept-call').hidden=$('decline-call').hidden=incoming.hidden=!ringing;
    $('cancel-call').hidden=ringing;
    if(!callDialog.open)show(callDialog.id);
    if(changed)$('call-title').focus({preventScroll:true});
  }
  async function respond(accept){
    if(!presented)return;
    const {id,room}=presented,generation=sessionGeneration;
    const muted=$('incoming-muted').checked;
    $('call-error').textContent='';
    try{
      if(!accept)return await invoke('end_call',{room});
      // The native accept command targets the selected conversation. A ring
      // alone never changes rooms or disturbs a draft in the current thread.
      if(selectedRoom!==room)await selectRoom(room);
      if(!unlocked||generation!==sessionGeneration||presented?.id!==id||selectedRoom!==room||state.call?.id!==id)return;
      await invoke('accept_call',{id,muted});
    }catch(error){
      if(!unlocked||generation!==sessionGeneration||presented?.id!==id)return;
      if(accept&&window.OchatMobile?.ios){
        const message=error?.message||String(error);
        $('call-error').textContent=/micro/i.test(message) && /settings|réglages/i.test(message)?message:
          (fr()?'Impossible de répondre à cet appel. Réessayez.':'Could not answer this call. Try again.');
        return;
      }
      $('call-error').textContent=accept?(fr()?'Réponse impossible. Vérifiez le micro et les réglages audio, puis réessayez.':'Could not answer. Check your microphone and audio settings, then try again.'):
        (fr()?'Impossible de raccrocher. Réessayez.':'Could not end the call. Try again.');
    }
  }
  function ended(event){
    if(presented&&event.room&&presented.room!==event.room)return;
    finished=presented?.id||snapshotFor(event.room)?.call?.id||null;
    presented=null;callDialog.close();
    clearCallNotice?.();
    const message=(reasons[event.reason]||reasons.ended)[fr()?1:0];
    const clear=toast(message,event.reason==='failed'?'error':undefined);
    clearCallNotice=typeof clear==='function'?clear:null;
  }
  window.addEventListener('ochat-language',()=>{if(callDialog.open)render();});
  const devices=[['join-input','input_device',true],['join-output','output_device',false]];
  let choice;
  function sync(){
    if(!choice || !choice.privateCall || !dialog.open)return;
    const snapshot=snapshotFor(choice.room);
    const online=!!snapshot?.peers?.some(p=>p.online!==false);
    const busy=!!activeVoice() || !!snapshot?.call;
    const warning=busy?'End the current call or voice session first.':
      !online?'The other participant must be online':'';
    const unavailable=devices.some(([id])=>$(id).selectedOptions[0]?.disabled);
    const error=choice.failed?'Could not load audio devices. The current settings will be used.':
      unavailable?'Select an available device to continue.':'';
    $('join-status').dataset.online=String(online);
    for(const [id,message] of [['join-status',online?'Online':'Offline'],['join-switch',warning],['join-warning',error]]){
      const node=$(id);
      if(node.textContent!==t(message))node.textContent=t(message);
      node.hidden=!message;
    }
    $('join-confirm').disabled=!!warning || choice.loading || unavailable;
  }
  async function loadDevices(active){
    for(const [id] of devices){
      $(id).disabled=true;
      $(id).replaceChildren(new Option(t('Loading device…'),''));
      $(id).onchange=sync;
    }
    sync();
    let list;
    try { list=await invoke('audio_devices') || []; }
    catch { active.failed=true; }
    if(choice!==active || !dialog.open || !unlocked || active.generation!==sessionGeneration)return;
    for(const [id,key,input] of devices){
      const select=$(id),wanted=settings.audio[key] || '';
      select.replaceChildren(new Option(t('System default'),''));
      if(!list){
        select.replaceChildren(new Option(t('Current device'),wanted));
        continue;
      }
      for(const device of list.filter(device=>device.input===input)){
        select.add(new Option(device.name,device.id));
      }
      select.value=wanted;
      if(wanted && select.value!==wanted){
        const missing=new Option(t('Selected device unavailable'),wanted);
        missing.disabled=true;select.add(missing);select.value=wanted;
      }
      select.disabled=false;
    }
    active.loading=false;
    sync();
  }
  async function saveDevices(result){
    const audio={...settings.audio,...result.devices};
    if(!devices.some(([,key])=>(settings.audio[key]||null)!==audio[key]))return true;
    const next={...settings,audio},generation=sessionGeneration;
    const relock=await invoke('save_settings',{settings:next});
    if(!unlocked || generation!==sessionGeneration)return false;
    settings=next;
    if(relock===true){await lockAccount();return false;}
    return true;
  }
  $('join-cancel').onclick = () => dialog.close();
  $('join-confirm').onclick = () => {
    if (!choice || $('join-confirm').disabled) return;
    if(choice.privateCall && !choice.failed && !systemAudioRoute){
      choice.devices=Object.fromEntries(devices.map(([id,key])=>[key,$(id).value||null]));
    }
    choice.confirmed = true;
    dialog.close();
  };
  dialog.addEventListener('close',()=>{
    const active = choice;
    choice=null;
    $('join-target').textContent='';
    profileAvatar($('join-avatar'),'');
    for(const [id] of devices)$(id).replaceChildren();
    if(!active)return;
    const valid=unlocked && active.generation===sessionGeneration && selectedRoom===active.room;
    active.resolve(valid && active.confirmed ? {muted:$('join-muted').checked,devices:active.devices} : null);
  });
  async function join(room,channel,name,privateCall=false) {
    if(choice || !unlocked || room!==selectedRoom)return false;
    clearCallNotice?.();clearCallNotice=null;
    const voice = activeVoice();
    const generation = sessionGeneration;
    dialog.dataset.private=String(privateCall);
    for(const id of ['join-avatar','join-devices','join-status'])$(id).hidden=!privateCall;
    if(systemAudioRoute)$('join-devices').hidden=true;
    $('join-audio').hidden=privateCall || systemAudioRoute;
    $('join-confirm').disabled=privateCall;
    if(privateCall){
      const person=conversationContext(room).peer;
      profileAvatar($('join-avatar'),person?.name||name,person?.avatar_hash,person?.id||'');
    }
    $('join-target').textContent = name;
    $('join-switch').textContent=t('Joining will end your current call.');
    $('join-switch').hidden = !voice;
    $('join-muted').checked = !!(voice?.muted || voice?.deafened);
    $('join-voice-title').textContent = privateCall?'Start a private call':'Join voice';
    $('join-confirm').textContent = privateCall?'Call':'Join voice';
    const result = await new Promise(resolve=>{
      choice={room,generation,resolve,confirmed:false,privateCall,loading:privateCall&&!systemAudioRoute};
      show('join-voice');
      if(choice.loading)loadDevices(choice);
      else if(privateCall)sync();
    });
    if(!result || !unlocked || sessionGeneration!==generation || selectedRoom!==room)return false;
    if(privateCall && (activeVoice() || state.call))return false;
    if(result.devices && !await saveDevices(result))return false;
    if(!unlocked || sessionGeneration!==generation || selectedRoom!==room)return false;
    if(privateCall && (activeVoice() || state.call || !state.peers.some(p=>p.online!==false)))return false;
    releaseTalk();
    window.OchatMobileVoice?.prepareSwitch(room,channel);
    try { await invoke(privateCall?'call_peer':'join_voice_channel',{room,channel,muted:result.muted}); }
    catch (error) { window.OchatMobileVoice?.prepareSwitch(null); throw error; }
    return true;
  }

  // Local-only browser preview. Start the encoder only after confirmation.
  const preview = document.createElement('dialog');
  preview.id='screen-preview';
  preview.setAttribute('aria-labelledby','preview-title');
  preview.innerHTML=`
    <h2 id="preview-title">Share this screen?</h2>
    <p class="field-hint">Only you can see this preview. Check for private information before sharing.</p>
    <div class="preview-slot"></div>
    <p id="preview-audio" class="field-hint" hidden>Sound from other apps will also be shared.</p>
    <div class="dialog-actions"><button class="secondary" id="preview-change" type="button">Change source</button>
    <button class="secondary" id="preview-cancel" type="button">Cancel</button>
    <button class="primary" id="preview-confirm" type="button">Share screen</button></div>`;
  document.body.append(preview);
  function confirmScreen(video,token,prefs) {
    return new Promise(resolve=>{
      const track=video.srcObject?.getVideoTracks()[0];
      if((!track&&!token.nativeRequest) || track?.readyState==='ended' || preview.open){ resolve(false);return; }
      const finish = (accepted) => {
        if(!token.closePreview)return;
        token.closePreview=null;
        track?.removeEventListener('ended',cancel);
        preview.removeEventListener('close',cancel);
        window.OchatScreenShare?.clearSource();
        video.remove();
        preview.close();
        resolve(accepted && track?.readyState!=='ended');
      };
      const cancel = () => finish(false);
      token.closePreview=cancel;
      $('preview-change').onclick=()=>{token.changeSource=true;cancel();};
      $('preview-cancel').onclick=cancel;
      $('preview-confirm').onclick=()=>finish(true);
      $('preview-audio').hidden=!prefs.share_audio;
      preview.addEventListener('close',cancel);
      track?.addEventListener('ended',cancel);
      preview.querySelector('.preview-slot').append(video);
      show(preview.id);
    });
  }
  const audio = $('dock-audio-settings');
  audio.title = 'Audio settings';
  $('stop-voice').before(audio);
  const stop = document.createElement('button');
  stop.id='screen-stop-now';
  stop.type='button';
  stop.hidden=true;
  stop.textContent='Stop sharing';
  stop.onclick=()=>{if($('screen-button').getAttribute('aria-pressed')==='true')$('screen-button').click();};
  $('voice-bar').querySelector('.dock-heading').after(stop);
  new MutationObserver(()=>{stop.hidden=$('screen-button').getAttribute('aria-pressed')!=='true';})
    .observe($('screen-button'),{attributes:true,attributeFilter:['aria-pressed']});
  window.OchatCalls={join,confirmScreen,sync,render,respond,ended};
})();
