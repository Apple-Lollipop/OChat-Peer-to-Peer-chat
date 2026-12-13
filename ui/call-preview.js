/* No capture or transmission is requested by the voice preflight. */
(() => {
  const $ = id => document.getElementById(id);
  const dialog = document.createElement('dialog');
  dialog.id = 'join-voice';
  dialog.setAttribute('aria-labelledby','join-voice-title');
  dialog.innerHTML = `
    <h2 id="join-voice-title"></h2>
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
    if(choice.privateCall && !choice.failed){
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
    const voice = activeVoice();
    const generation = sessionGeneration;
    dialog.dataset.private=String(privateCall);
    for(const id of ['join-avatar','join-devices','join-status'])$(id).hidden=!privateCall;
    $('join-audio').hidden=privateCall;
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
      choice={room,generation,resolve,confirmed:false,privateCall,loading:privateCall};
      show('join-voice');
      if(privateCall)loadDevices(choice);
    });
    if(!result || !unlocked || sessionGeneration!==generation || selectedRoom!==room)return false;
    if(privateCall && (activeVoice() || state.call))return false;
    if(result.devices && !await saveDevices(result))return false;
    if(!unlocked || sessionGeneration!==generation || selectedRoom!==room)return false;
    if(privateCall && (activeVoice() || state.call || !state.peers.some(p=>p.online!==false)))return false;
    releaseTalk();
    await invoke(privateCall?'call_peer':'join_voice_channel',{room,channel,muted:result.muted});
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
  window.OchatCalls={join,confirmScreen,sync};
})();
