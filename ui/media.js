/* Capture controls, compressed media and ephemeral viewers. No browser storage. */
(() => {
  const android=!!window.OchatAndroid;
  const ios=!!window.OchatMobile?.ios;
  const $=id=>document.getElementById(id),captures=new Map(),pending=new Map(),remote=new Map(),audioStates=new Map();
  let api,epoch=0,options=null,collapsed=false,soundAvailable=false,soundMedia=null,nativeScreen=false,focusedCard=null,layoutFrame=0;
  const ctx=()=>api?.context() || {};
  const t=label=>window.OchatI18n?.t(label)??label;
  let galleryAvailable=false,fullDisplayAvailable=false;
  const mediaId=voice=>voice?.call?.id || voice?.voice_channel || voice?.room?.id;
  const voiceLease=voice=>voice?.call?.id || voice?.voice_session || voice?.room?.id;
  const matches=(voice,media)=>!!voice?.voice && mediaId(voice)===media;
  const defaults=()=>({height:720,fps:30,quality:'balanced',share_audio:false,compatibility:false});
  function preferences(kind){return {...defaults(),...ctx().settings?.video?.[kind]};}
  const maxPacket=512*1024;
  let metadataEncoder;
  async function savePreferences(kind,prefs,generation){
    const video={camera:preferences('camera'),screen:preferences('screen'),[kind]:prefs};
    await api.invoke('save_video_preferences',{video});
    if(ctx().unlocked && ctx().generation===generation)api.refreshSettings({...ctx().settings,video});
  }
  function releasePermission(choice){
    const token=choice.permission;
    choice.permission=null;
    if(typeof token==='string')api.invoke('release_capture_permission',{token}).catch(()=>{});
  }
  async function preparePermission(choice){
    const {kind,room,media}=choice;
    // Mirror the native grant's five-minute lifetime for clearing the gallery.
    // The native side independently validates every read and source selection.
    choice.expiresAt=Date.now()+300_000;
    choice.permission=await api.invoke('prepare_capture',{kind,room,media});
    if(choice.dismissed||options!==choice||!ctx().unlocked||ctx().generation!==choice.generation||voiceLease(ctx().voice)!==choice.lease){
      releasePermission(choice);return false;
    }
    return true;
  }
  function openOptions(kind,retryPrefs){
    const c=ctx(),voice=c.voice;
    if(!c.unlocked || !voice?.voice){api.toast('Join voice or accept the call before sharing.');return;}
    if(!voice.peers.some(p=>p.visual_media && p.visual_revision>=3)){api.toast('A participant with compatible screen sharing must be online.');return;}
    const prefs=retryPrefs || captures.get(kind)?.prefs || preferences(kind);
    options={kind,room:voice.room.id,media:mediaId(voice),lease:voiceLease(voice),generation:c.generation};
    $('capture-options-title').textContent=kind==='camera'?'Camera settings':'Screen sharing settings';
    $('capture-resolution').value=prefs.height;$('capture-fps').value=prefs.fps;$('capture-quality').value=prefs.quality;$('capture-compatibility').checked=!!prefs.compatibility;
    $('capture-audio-row').hidden=kind!=='screen';$('capture-system-audio').checked=kind==='screen' && !!prefs.share_audio;
    $('capture-system-audio').disabled=!soundAvailable;
    $('capture-options-hint').textContent='Targets depend on the source, device and connection. Compatibility encoding is limited to 15 FPS.';
    if(kind==='screen' && nativeScreen)$('capture-options-hint').textContent='The desktop portal lets you choose a screen or window. Native compatibility capture uses JPEG up to 15 FPS. Applying quality asks you to choose a source again.';
    if(kind==='screen' && !soundAvailable && !android)$('capture-options-hint').textContent+=' System sound capture is unavailable on this platform.';
    $('capture-options-error').textContent='';$('capture-start').textContent=captures.has(kind)?'Apply changes':kind==='camera'?'Start camera':'Choose screen or window…';
    window.OchatScreenShare?.prepare({kind,voice,editing:captures.has(kind),nativeScreen,soundAvailable,fullDisplayAvailable});
    $('portal-details')?.remove();
    api.show('capture-options-dialog');
    const choice=options;const button=$('capture-start');button.disabled=true;
    const dialog=$('capture-options-dialog');
    function dismiss(){
      // A stale close event may still be queued when a failed picker reopens.
      if(dialog.open&&options===choice)return;
      dialog.removeEventListener('close',dismiss);
      if(!choice.busy&&!choice.completed){choice.dismissed=true;releasePermission(choice);}
    }
    dialog.addEventListener('close',dismiss);
    preparePermission(choice).then(valid=>{if(valid)button.disabled=false;})
      .catch(error=>{if(!choice.dismissed && options===choice && ctx().generation===choice.generation)$('capture-options-error').textContent=t(String(error));});
  }
  function captureError(error,kind){
    if(ios){
      const fr=document.documentElement.lang.startsWith('fr');
      const reason=error?.message||String(error);
      if(reason==='Display capture not authorized by signing profile')return fr
        ?'Cette signature ne permet pas de partager tout l’écran. Choisissez « Ochat uniquement ».'
        :'This signing profile cannot share the entire screen. Choose “Ochat only”.';
      if(reason==='Display capture unavailable')return fr
        ?'Le partage de tout l’écran est indisponible sur cet iPhone. Choisissez « Ochat uniquement ».'
        :'Full screen sharing is unavailable on this iPhone. Choose “Ochat only”.';
      if(reason==='Capture permission denied'){
        if(kind==='camera')return fr?'Autorisez la caméra dans Réglages > Confidentialité et sécurité > Appareil photo > Ochat.':'Allow the camera in Settings > Privacy & Security > Camera > Ochat.';
        return fr?'Partage annulé. Vous pouvez réessayer.':'Screen sharing cancelled. Try again when ready.';
      }
      return fr?'Vidéo indisponible. Gardez Ochat ouvert et réessayez.':'Video unavailable. Keep Ochat open and try again.';
    }
    if(android && kind==='screen')return String(error);
    if(nativeScreen&&kind==='screen'){
      const failures={
        screen_portal_cancelled:['Selection cancelled. Choose a source to try again.','Sélection annulée. Choisissez une source pour réessayer.'],
        screen_portal_denied:['Screen sharing denied. Check your desktop permissions, then try again.','Partage refusé. Vérifiez les autorisations du bureau, puis réessayez.'],
        screen_portal_unavailable:['The desktop sharing service is unavailable. Check your desktop’s sharing settings and try again.','Service de partage indisponible. Vérifiez les réglages de partage du bureau, puis réessayez.'],
        screen_portal_unsupported:['This desktop does not support screen sharing. Try another desktop session.','Ce bureau ne permet pas le partage d’écran. Essayez une autre session de bureau.'],
        screen_portal_no_source:['No source selected. Open a window, then choose a source again.','Aucune source sélectionnée. Ouvrez une fenêtre, puis choisissez à nouveau une source.'],
        screen_portal_session:['Could not open the desktop picker. Try choosing a source again.','Ouverture du sélecteur impossible. Essayez de choisir une nouvelle source.'],
        screen_portal_pipeline:['The video service could not start. Check your desktop video components, then retry.','Démarrage du service vidéo impossible. Vérifiez les composants vidéo du bureau, puis réessayez.']
      };
      const code=error?.message||String(error);
      if(Object.hasOwn(failures,code)){
        const french=document.documentElement.lang.startsWith('fr');
        if(code!=='screen_portal_cancelled'&&code!=='screen_portal_no_source'){
          const details=document.createElement('details'),label=document.createElement('summary');
          details.id='portal-details';details.translate=false;
          label.textContent=french?'Détails techniques':'Technical details';
          const component=code==='screen_portal_pipeline'?'PipeWire · GStreamer · JPEG':'xdg-desktop-portal';
          details.append(label,component+' · '+code);
          $('capture-options-error').after(details);
        }
        return failures[code][french?1:0];
      }
    }
    switch(error?.name){
      case 'NotAllowedError':return /Mac/i.test(navigator.platform || '')
        ? `Capture was cancelled or access was denied. Check Ochat’s ${kind==='camera'?'camera':'screen recording'} access in System Settings > Privacy & Security, then try again.`
        : 'Capture was cancelled or access was denied. You can try again.';
      case 'NotFoundError':return kind==='camera'?'No camera was found. Connect a camera and try again.':'No screen capture source is available.';
      case 'NotReadableError':return kind==='camera'?'The camera could not be opened. Close other camera apps and try again.':'The system could not start screen capture. Check the desktop sharing service.';
      case 'OverconstrainedError':return 'This source does not support these capture settings. Try a lower resolution or frame rate.';
      case 'AbortError':return 'Capture was interrupted. You can try again.';
      case 'InvalidStateError':return 'Return to the main window and choose the capture source again.';
      default:return error?.message || String(error);
    }
  }
  function layoutStage(){
    layoutFrame=0;const stage=$('visual-stage');if(stage.hidden)return;
    const panel=stage.parentElement,panelStyle=getComputedStyle(panel);let occupied=0,count=0;
    for(const sibling of panel.children){
      if(sibling===stage||sibling.id==='timeline')continue;
      const style=getComputedStyle(sibling);if(style.display==='none'||['absolute','fixed'].includes(style.position))continue;
      occupied+=sibling.getBoundingClientRect().height+(parseFloat(style.marginTop)||0)+(parseFloat(style.marginBottom)||0);count++;
    }
    const budget=Math.max(0,panel.clientHeight-occupied-(parseFloat(panelStyle.paddingTop)||0)-(parseFloat(panelStyle.paddingBottom)||0)-(parseFloat(panelStyle.rowGap)||0)*count);
    const reserve=document.body.dataset.voiceView==='true'?0:Math.max(0,Math.min(120,budget-290));
    const padding=(parseFloat(getComputedStyle(stage).paddingTop)||0)+(parseFloat(getComputedStyle(stage).paddingBottom)||0);
    const full=document.body.dataset.voiceView==='true';
    const bound=full?budget:focusedCard?520:$('visual-grid').childElementCount>1?440:320;
    const height=collapsed?stage.querySelector('.visual-heading').getBoundingClientRect().height+padding+1:Math.min(bound,Math.max(0,budget-reserve));
    stage.style.setProperty('--stream-stage-height',Math.floor(height)+'px');
    window.OchatScreenStage?.layout();
  }
  function queueLayout(){if(!layoutFrame)layoutFrame=requestAnimationFrame(layoutStage);}
  function focusCard(card){
    focusedCard=focusedCard===card?null:card;
    for(const item of $('visual-grid').children){const active=item===focusedCard;item.classList.toggle('visual-focused',active);const button=item.querySelector('.visual-focus');if(button){button.textContent=active?'Show grid':'Focus';button.setAttribute('aria-pressed',String(active));}}
    $('visual-grid').classList.toggle('has-focus',!!focusedCard);if(focusedCard)$('visual-grid').scrollTop=0;stage();
  }
  function makeCard(name,kind,local,source){
    const card=document.createElement('figure');card.className='visual-card';card.dataset.kind=kind;card.dataset.watching=String(local);if(local)card.classList.add('local-'+kind);
    const surface=document.createElement('div');surface.className='visual-surface';
    const caption=document.createElement('figcaption'),label=document.createElement('span'),tools=document.createElement('span');tools.className='visual-card-tools';label.textContent=`${local?t('You'):name} · ${t(kind==='screen'?'Screen':'Camera')}`;
    const button=(text,fn)=>{const b=document.createElement('button');b.type='button';b.className='visual-expand';b.textContent=text;b.onclick=fn;tools.append(b);return b;};
    const popout=button('Pop out',()=>{const current=source();if(current)api.invoke('open_visual_viewer',{room:current.room,peer:local?ctx().voice?.id:current.peer,kind,session:current.control?.session || current.session,french:document.documentElement.lang.startsWith('fr')}).catch(api.toast);});
    if(android||ios)popout.remove();
    const expand=button('Expand',()=>window.OchatFullscreen.toggle(card).catch(api.toast));
    const focus=button('Focus',()=>focusCard(card));focus.classList.add('visual-focus');focus.setAttribute('aria-pressed','false');focus.disabled=!local;
    const qualityButton=local?button(t('Quality…'),()=>openOptions(kind)):null;
    const audio=kind==='screen'?button(local?t('Share sound'):'Sound off',()=>{if(local)requestAudio(source());}):null;
    if(audio && (!local || !soundAvailable))audio.disabled=true;
    if(audio && (android||ios) && local)audio.remove();
    caption.append(label,tools);card.append(surface,caption);$('visual-grid').append(card);card.streamLabel=label;
    const ui={card,surface,label,audio,focus,expand,popout,qualityButton};
    window.OchatScreenStage?.prepare(ui,local);
    return ui;
  }
  function updateCaption(c){
    const profile=c.control?.profile;c.label.textContent=`${t('You')} · ${t(c.kind==='screen'?'Screen':'Camera')}${profile?` · ${profile.height}p / ${profile.fps} FPS`:''}`;
    if(c.qualityButton)c.qualityButton.textContent=t('Quality…');
    if(c.audio){c.audio.textContent=t(c.audioBusy?'Starting sound…':c.audioActive?'Stop sound':'Share sound');c.audio.disabled=!!c.audioBusy || !soundAvailable;}
  }
  function requestAudio(c){
    if(!c||!c.control||c.audioBusy||!soundAvailable||!currentCapture(c))return;
    if(c.audioActive)return toggleAudio(c,false);
    const session=c.control.session,fr=document.documentElement.lang.startsWith('fr');
    confirm(fr?'Partager le son des applications ?':'Share app audio?',
      fr?'Les autres participants entendront aussi vos applications, même si votre micro est coupé.':'Participants will hear your other apps even with your microphone muted.',
      fr?'Partager le son':'Share sound',async()=>{
        if(currentCapture(c)&&c.control.session===session&&!c.audioActive)return toggleAudio(c,true);
      });
  }
  async function toggleAudio(c,enabled){
    if(c.kind!=='screen' || c.audioBusy || c.stopped)return;
    const parent=c.control;c.audioBusy=true;updateCaption(c);
    try{
      if(enabled){await api.invoke('start_system_audio',{room:c.room,parent});if(c.stopped || c.control.session!==parent.session){api.invoke('stop_system_audio',{room:c.room,parent}).catch(()=>{});return;}c.audioActive=true;}
      else{await api.invoke('stop_system_audio',{room:c.room,parent});if(c.control.session===parent.session)c.audioActive=false;}
      c.prefs.share_audio=enabled;savePreferences('screen',c.prefs,c.generation).catch(error=>{if(ctx().unlocked && c.generation===ctx().generation)api.toast(error);});
    }catch(error){c.audioActive=false;if(ctx().unlocked && c.generation===ctx().generation)api.toast(`System sound is not being shared: ${error}`);}
    finally{c.audioBusy=false;if(!c.stopped)updateCaption(c);}
  }
  function participant(voice,id,control){
    return voice.peers.find(peer=>peer.id===id&&peer.voice&&peer.online!==false &&
      (!voice.voice_channel||!peer.voice_channel||voice.voice_channel===peer.voice_channel) &&
      (!control.connection||control.connection===peer.voice_session));
  }
  function currentOffer(item){
    const c=ctx();
    return c.unlocked && c.generation===item.generation && c.voice?.room.id===item.room &&
      matches(c.voice,item.media) && voiceLease(c.voice)===item.lease && remote.get(item.peer+':'+item.kind)===item &&
      !!participant(c.voice,item.peer,item.control);
  }
  // Volume and subscription state use the same native command. Keep their order
  // so a delayed slider change cannot restart a stream after Stop watching.
  function sendWatch(item,enabled){
    const volume=item.volume;
    const send=()=>currentOffer(item)?api.invoke('watch_visual',{room:item.room,peer:item.peer,control:item.control,watching:enabled,volume}):undefined;
    const result=(item.pendingWatch||Promise.resolve()).then(send,send);
    item.pendingWatch=result;
    return result.finally(()=>{if(item.pendingWatch===result)item.pendingWatch=null;});
  }
  async function watch(item, enabled){
    if(item.busy || !currentOffer(item))return;
    const hadFocus=document.activeElement===item.watch;
    item.busy=true;item.watch.disabled=item.slider.disabled=true;if(item.mute)item.mute.disabled=true;
    item.watch.setAttribute('aria-busy','true');
    try{
      await sendWatch(item,enabled);
      if(!currentOffer(item))return;
      const first=enabled&&![...remote.values()].some(stream=>stream.watching);
      item.watching=enabled;item.card.dataset.watching=String(enabled);item.appliedVolume=item.volume;
      item.focus.disabled=item.expand.disabled=item.popout.disabled=!enabled;
      item.watch.textContent=enabled?'Stop watching':'Watch';
      item.renderer.clear(enabled?'Waiting for video…':'Choose Watch to receive this stream.');
      if(!enabled && (item.card.classList.contains('ochat-fullscreen')||document.fullscreenElement===item.card))window.OchatFullscreen?.exit().catch(api.toast);
      if((first&&item.kind==='screen'&&!focusedCard) || (!enabled&&focusedCard===item.card))focusCard(item.card);
      else stage();
    }catch(error){if(currentOffer(item))api.toast(error);}
    finally{
      item.busy=false;item.watch.disabled=item.slider.disabled=false;if(item.mute)item.mute.disabled=false;
      item.watch.removeAttribute('aria-busy');
      if(hadFocus&&currentOffer(item)&&document.activeElement===document.body)item.watch.focus({preventScroll:true});
    }
  }
  function offer(value){
    const voice=ctx().voice,control=value.control,key=value.peer+':'+control.kind;
    if(!['camera','screen'].includes(control.kind)||!matches(voice,control.media)||value.room!==voice.room.id)return;
    const peer=participant(voice,value.peer,control);
    if(!peer)return;
    let item=remote.get(key);
    if(item&&(!currentOffer(item)||item.control.connection!==control.connection)){
      item.renderer.dispose();item.card.remove();remote.delete(key);item=null;
    }
    if(!item){
      let current;
      const ui=makeCard(peer.name,control.kind,false,()=>current);
      ui.expand.disabled=ui.popout.disabled=true;
      const watchButton=document.createElement('button');watchButton.type='button';watchButton.className='visual-watch';watchButton.textContent='Watch';
      const initialVolume=control.kind==='screen'?1:(ctx().settings?.peer_volumes?.[value.peer] ?? 1);
      const volume=document.createElement('label');volume.className='stream-volume';volume.textContent=control.kind==='screen'?'Stream volume ':'Voice volume ';const slider=document.createElement('input');slider.type='range';slider.min=0;slider.max=200;slider.value=Math.round(initialVolume*100);slider.step=5;slider.setAttribute('aria-label',`${peer.name} ${control.kind==='screen'?'stream':'voice'} volume`);const output=document.createElement('output');output.textContent=slider.value+'%';volume.append(slider,output);
      ui.card.querySelector('.visual-card-tools').prepend(watchButton);ui.card.querySelector('figcaption').append(volume);
      item=current={...ui,generation:ctx().generation,lease:voiceLease(voice),peer:value.peer,room:value.room,kind:control.kind,session:control.session,media:control.media,control,volume:initialVolume,slider,output,watching:false,watch:watchButton,renderer:window.OchatVideoRenderer.create(ui.surface,{requestKeyframe:event=>api.invoke('request_visual_keyframe',{room:value.room,peer:value.peer,control:event.control}).catch(()=>{})})};
      item.renderer.clear('Choose Watch to receive this stream.');watchButton.onclick=()=>watch(item,!item.watching);
      slider.oninput=()=>{item.volume=Number(slider.value)/100;output.textContent=slider.value+'%';};
      item.appliedVolume=initialVolume;
      slider.onchange=async()=>{
        if(!currentOffer(item)||item.busy)return;
        const volume=item.volume;
        try{
          if(item.kind==='camera'){
            await api.invoke('set_peer_volume',{peer:item.peer,volume});
            if(currentOffer(item))api.refreshSettings({...ctx().settings,peer_volumes:{...ctx().settings?.peer_volumes,[item.peer]:volume}});
          }else if(item.watching)await sendWatch(item,true);
          item.appliedVolume=volume;
        }catch(error){
          if(!currentOffer(item))return;
          if(item.volume===volume){
            slider.value=Math.round(item.appliedVolume*100);
            slider.dispatchEvent(new Event('input'));
          }
          api.toast(error);
        }
      };
      window.OchatScreenStage?.prepareRemote(item);
      remote.set(key,item);
    }
    if(item.session!==control.session)item.renderer.clear(item.watching?'Resuming video…':'Choose Watch to receive this stream.');
    item.session=control.session;item.control=control;item.media=control.media;stage();
  }
  function stopNative(kind,request){
    return api.invoke(kind==='camera'?'stop_ios_camera':'stop_linux_screen',{request}).catch(()=>{});
  }
  function stop(kind,expected){
    if(expected && captures.get(kind)!==expected)return;
    const waiting=pending.get(kind);if(waiting){pending.delete(kind);waiting.closePreview?.();waiting.gallery?.stop();if(waiting.nativeRequest)stopNative(kind,waiting.nativeRequest);waiting.stream?.getTracks().forEach(t=>t.stop());if(waiting.video&&!waiting.gallery)waiting.video.srcObject=null;waiting.card?.remove();}
    const c=captures.get(kind);if(!c){sync();return;}
    captures.delete(kind);c.stopped=true;detachFrames(c);try{c.encoder?.close();}catch{}if(c.native){c.renderer?.dispose();stopNative(kind,c.request);}c.gallery?.stop();c.stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});if(c.video&&!c.gallery)c.video.srcObject=null;c.card.remove();
    if(c.control)api.invoke('stop_visual',{room:c.room,control:c.control}).catch(()=>{});sync();
  }
  function currentCapture(c){
    const context=ctx();
    return !c.stopped&&context.unlocked&&context.generation===c.generation&&captures.get(c.kind)===c&&
      matches(context.voice,c.media)&&voiceLease(context.voice)===c.lease&&context.voice.room?.id===c.room;
  }
  async function configure(c,prefs){
    if(c.audioBusy)throw Error('Wait for system sound to finish starting before changing quality.');
    c.reconfiguring=true;
    try{
      if(!c.gallery)try{await c.stream.getVideoTracks()[0].applyConstraints?.({width:{ideal:Math.round(prefs.height*16/9)},height:{ideal:prefs.height},frameRate:{ideal:prefs.fps,max:prefs.fps}});}catch{}
      if(!currentCapture(c))return false;
      const height=prefs.height;
      let fps=prefs.fps;
      const sourceWidth=c.gallery?c.video.width:c.video.videoWidth,sourceHeight=c.gallery?c.video.height:c.video.videoHeight;
      if(!sourceWidth||!sourceHeight)throw Error('Video source is not ready.');
      const higherResolution=c.gallery&&c.control&&c.source&&height>c.prefs.height;
      const maxScale=higherResolution?Math.max(1,Math.min(c.source.width/sourceWidth,c.source.height/sourceHeight)):1;
      const scale=Math.min(height/sourceHeight,(height*16/9)/sourceWidth,maxScale);
      const width=Math.max(2,Math.floor(sourceWidth*scale/2)*2),actualHeight=Math.max(2,Math.floor(sourceHeight*scale/2)*2);
      let codec='jpeg',encoderConfig;
      const bitrate=Math.round(width*actualHeight*(prefs.quality==='economy'?1.1:prefs.quality==='detail'?4:2.2)*Math.max(1,fps/30));
      // Some Android WebViews advertise VP8 but never produce a usable frame.
      if(!android && !prefs.compatibility && window.VideoEncoder && window.VideoFrame){
        encoderConfig={codec:'vp8',width,height:actualHeight,framerate:fps,bitrate:Math.max(150000,Math.min(24000000,bitrate)),latencyMode:'realtime'};
        try{if((await VideoEncoder.isConfigSupported(encoderConfig)).supported)codec='vp8';}catch{}
      }
      if(codec==='jpeg')fps=Math.min(fps,15);
      const profile={codec,width,height:actualHeight,fps};
      // The user may have stopped capture or changed calls during the codec probe.
      if(!currentCapture(c))return false;
      const previous=c.control;
      const control=await api.invoke('start_visual',{room:c.room,kind:c.kind,profile});
      if(!currentCapture(c)){api.invoke('stop_visual',{room:c.room,control}).catch(()=>{});return false;}
      const needsAudioConfirmation=!!previous&&!c.audioActive;
      detachFrames(c);
      try{c.encoder?.close();}catch{}
      c.encoder=null;
      c.control=control;c.control.profile ||= profile;c.prefs={...prefs};c.sequence=0;c.nextFrame=0;c.lastKey=0;c.forceKey=true;c.encoding=false;c.networkBusy=false;c.audioActive=false;
      c.lastInput=0;c.lastSerial=0;c.lastSource=0;c.lowRetry=0;
      c.jpegQuality=prefs.quality==='detail'?.84:prefs.quality==='economy'?.4:.65;
      c.rate={config:encoderConfig,limit:encoderConfig?.bitrate||bitrate,pressure:0,changed:0,healthy:0,scale:1};
      c.canvas.width=width;c.canvas.height=actualHeight;
      if(codec==='vp8'){
        const identity=control.session;
        c.encoder=new VideoEncoder({output(chunk){
          if(c.stopped || c.control.session!==identity)return;
          encoded(c,chunk,false);
        },error(error){if(!c.stopped&&c.control.session===identity){api.toast(`Video encoder stopped: ${error}. Try Compatibility mode.`);stop(c.kind,c);}}});
        c.encoder.configure({...encoderConfig,framerate:fps});
      }
      updateCaption(c);
      if(c.gallery)c.gallery.setRate(fps,height);
      attachFrames(c);
      if(c.kind==='screen' && prefs.share_audio){
        if(needsAudioConfirmation){c.prefs.share_audio=prefs.share_audio=false;requestAudio(c);}
        else toggleAudio(c,true);
      }
      return true;
    }finally{c.reconfiguring=false;}
  }
  // A second encoder is created only for a mixed group. Both streams use
  // identical dimensions, timestamps and key boundaries. Each receiver
  // gets just one version of a picture and can switch at a keyframe.
  function closeAlternate(c){
    try{c.alternate?.encoder.close();}catch{}
    c.alternate=null;
  }
  function alternate(c,hint,now){
    if(!c.encoder||c.kind!=='screen')return;
    if(!hint){
      if(c.alternate){closeAlternate(c);c.forceKey=true;}
      return;
    }
    if(now<c.lowRetry)return;
    const bitrate=Math.max(140000,Math.min(Math.round(c.rate.limit*.55),Math.round(hint)));
    if(c.alternate&&(now-c.alternate.changed<1700||Math.abs(c.alternate.bitrate-bitrate)<.2*c.alternate.bitrate))return;
    closeAlternate(c);
    const aux=c.alternate={bitrate,changed:now,misses:0};
    const disable=()=>{
      if(c.alternate!==aux)return;
      closeAlternate(c);c.lowRetry=performance.now()+8000;c.forceKey=true;
    };
    try{
      aux.encoder=new VideoEncoder({output:chunk=>{
        if(c.alternate===aux)encoded(c,chunk,true);
      },error:disable});
      aux.encoder.configure({...c.rate.config,bitrate});
      c.forceKey=true;
    }catch{disable();}
  }
  function finishPair(c,job){
    if(c.job!==job||!job.main)return;
    clearTimeout(job.timer);c.job=null;c.encoding=false;
    const main=job.main,key=main.type==='key';
    const low=job.low?.type===main.type && job.low.byteLength<=maxPacket?job.low:null;
    if(main.byteLength>maxPacket){c.forceKey=true;return;}
    if(key)c.lastKey=performance.now();
    if(c.alternate){
      if(low)c.alternate.misses=0;
      else if(++c.alternate.misses>=3){
        // A CPU-bound secondary stream must never stall the primary.
        closeAlternate(c);c.lowRetry=performance.now()+8000;c.forceKey=true;
      }
    }
    transmit(c,main,main.timestamp,key,low);
  }
  function encoded(c,chunk,low){
    const job=c.job;
    if(!job||chunk.timestamp!==job.stamp||c.stopped)return;
    if(low)job.low=chunk;else job.main=chunk;
    if(!job.main)return;
    if(!c.alternate||job.low)return finishPair(c,job);
    const budget=1000/c.control.profile.fps;
    const remaining=Math.min(budget*.32,budget*.8-(performance.now()-c.lastInput));
    if(remaining<=0)finishPair(c,job);
    else job.timer=setTimeout(()=>finishPair(c,job),remaining);
  }
  // Back off only when all active receivers are constrained. A slower receiver
  // has its own QUIC budget and must not slow down a healthy receiver.
  function feedback(c,stats){
    if(!stats)return;
    const rate=c.rate,now=performance.now();
    alternate(c,stats.viewers>1?stats.low_bitrate:null,now);
    if(!stats.viewers)return;
    if(stats.needs_keyframe)c.forceKey=true;
    const hint=Number(stats.suggested_bitrate)||0;
    const blocked=stats.congested>=stats.viewers;
    let target=rate.scale;
    if(blocked||hint>0){
      rate.healthy=0;
      rate.pressure+=blocked?1:0;
      if(rate.pressure>=4)target*=.75;
      if(hint>0)target=Math.min(target,hint/rate.limit);
    }else{
      rate.pressure=Math.max(0,rate.pressure-1);
      rate.healthy++;
      if(rate.healthy>=c.control.profile.fps*3)target=Math.min(1,target*1.12+.025);
    }
    target=Math.max(Math.min(1,160000/rate.limit),target);
    if((rate.changed && now-rate.changed<1100)||Math.abs(target-rate.scale)<.025)return;
    if(c.encoder){
      try{c.encoder.configure({...rate.config,bitrate:Math.round(rate.limit*target)});}
      catch{return;}
    }
    rate.scale=target;rate.changed=now;rate.healthy=rate.pressure=0;
  }
  function transmit(c,data,timestamp,key,low=null){
    if(c.stopped||c.reconfiguring||c.networkBusy){c.forceKey=true;return;}
    const control=c.control,sequence=++c.sequence;
    const meta=(metadataEncoder ||= new TextEncoder()).encode(JSON.stringify({
      room:c.room,control,sequence,timestamp:Math.round(timestamp),key,low_bytes:low?.byteLength||0
    }));
    // A single binary Tauri request avoids two base64 conversions and an
    // extra copy of each encoded packet. The prefix is local to this process.
    const packet=new Uint8Array(2+meta.length+data.byteLength+(low?.byteLength||0));
    new DataView(packet.buffer).setUint16(0,meta.length,true);
    packet.set(meta,2);
    const payload=packet.subarray(2+meta.length);
    if(data.copyTo)data.copyTo(payload);else payload.set(data);
    if(low)low.copyTo(payload.subarray(data.byteLength));
    c.networkBusy=true;
    const valid=()=>!c.stopped&&c.control===control&&ctx().generation===c.generation;
    let body=packet;
    if(android){
      // The WebView bridge uses JSON for Android IPC. Keep the same bounded
      // binary payload on the network, including both VP8 layers when present.
      const chunks=[];
      for(let i=0;i<packet.length;i+=0x4000){
        chunks.push(String.fromCharCode(...packet.subarray(i,i+0x4000)));
      }
      body={packet:btoa(chunks.join(''))};
    }
    api.invoke('send_visual_packet',body).then(stats=>{
      if(valid()&&!c.reconfiguring)feedback(c,stats);
    }).catch(error=>{
      if(valid()&&!c.reconfiguring){api.toast(`Sharing stopped: ${error}`);stop(c.kind,c);}
    }).finally(()=>{if(c.control===control)c.networkBusy=false;});
  }
  function detachFrames(c){
    clearTimeout(c.job?.timer);c.job=null;closeAlternate(c);
    c.gallery?.onFrame?.(null);
    if(c.frameCallback!=null)c.video?.cancelVideoFrameCallback?.(c.frameCallback);
    c.frameCallback=null;
  }
  function attachFrames(c){
    const control=c.control;
    if(c.gallery){
      c.gallery.onFrame?.((now,serial)=>{
        if(c.control===control)frame(c,'gallery',now,serial);
      });
    }else if(c.video.requestVideoFrameCallback){
      const onVideo=()=>{
        if(c.stopped||c.control!==control)return;
        c.frameCallback=c.video.requestVideoFrameCallback(onVideo);
        c.lastSource=performance.now();
        frame(c,'video',c.lastSource);
      };
      c.frameCallback=c.video.requestVideoFrameCallback(onVideo);
    }
  }
  async function sendJpeg(c,stamp){
    const control=c.control,{width,height,fps}=control.profile;
    const max=width<=960&&height<=540&&fps<=10?96*1024:maxPacket;
    try{
      // Encode off the UI thread, reducing the next frame's size under
      // congestion instead of queueing obsolete high-resolution stills.
      const scale=Math.max(.4,Math.sqrt(c.rate.scale));
      const w=Math.max(2,Math.floor(width*scale/2)*2),h=Math.max(2,Math.floor(height*scale/2)*2);
      if(c.canvas.width!==w||c.canvas.height!==h){c.canvas.width=w;c.canvas.height=h;}
      c.painter.drawImage(c.video,0,0,w,h);
      const live=()=>!c.stopped&&!c.reconfiguring&&c.control===control;
      let quality=c.jpegQuality*(.65+.35*c.rate.scale);
      while(live()){
        const blob=await new Promise(resolve=>c.canvas.toBlob(resolve,'image/jpeg',quality));
        if(!blob||!live())return;
        if(blob.size<=max){
          const bytes=new Uint8Array(await blob.arrayBuffer());
          if(live())transmit(c,bytes,stamp,true);
          return;
        }
        if(quality<=.1)return;
        quality=Math.max(.1,quality*.58);
      }
    }catch(error){if(!c.stopped&&c.control===control){stop(c.kind,c);api.toast(error);}}
    finally{if(c.control===control)c.encoding=false;}
  }
  function frame(c,source='initial',now=performance.now(),serial=c.gallery?.serial){
    if(c.native||c.stopped||c.reconfiguring||!c.control||c.networkBusy)return;
    const {width,height,fps}=c.control.profile,period=1000/fps;
    if(c.job?.main&&now-c.lastInput>period*.8){finishPair(c,c.job);return;}
    if(c.encoding){
      // A real-time encoder can discard an input without an output callback.
      if(!c.encoder||c.encoder.encodeQueueSize||now-c.lastInput<Math.max(120,period*3))return;
      c.forceKey=true;
    }
    if(!ctx().unlocked||ctx().generation!==c.generation||!matches(ctx().voice,c.media)){stop(c.kind,c);return;}
    if(!c.gallery&&c.video.readyState<2)return;
    if(source==='tick'){
      if(c.gallery?.onFrame&&!c.forceKey&&now-c.lastInput<1050)return;
      if(c.lastSource&&now-c.lastSource<period*2.5&&!c.forceKey)return;
    }
    if(now-c.lastInput<period*.45&&c.lastInput)return;
    if(c.gallery?.onFrame){
      if(serial===c.lastSerial&&!c.forceKey&&now-c.lastInput<1050)return;
      c.lastSerial=serial;
    }else{
      if(now+period*.24<c.nextFrame&&!c.forceKey)return;
      c.nextFrame=!c.nextFrame||now-c.nextFrame>period?now+period:c.nextFrame+period;
    }
    c.lastInput=now;c.encoding=true;
    const stamp=Math.round(now*1000);
    if(!c.encoder){c.forceKey=false;void sendJpeg(c,stamp);return;}
    const key=c.forceKey||now-c.lastKey>=2000;
    c.forceKey=false;
    let input;
    try{
      c.job={stamp};
      const direct=c.gallery&&c.video.width===width&&c.video.height===height;
      if(!direct)c.painter.drawImage(c.video,0,0,width,height);
      input=new VideoFrame(direct?c.video:c.canvas,{timestamp:stamp});
      if(c.alternate){
        try{c.alternate.encoder.encode(input,{keyFrame:key});}
        catch{closeAlternate(c);c.lowRetry=now+8000;}
      }
      c.encoder.encode(input,{keyFrame:key});
    }catch{
      c.job=null;c.encoding=false;c.forceKey=true;
    }finally{input?.close();}
  }
  function attachNative({kind,room,media,lease,request,control,prefs,fullDisplay}){
    let c;
    const ui=makeCard('You',kind,true,()=>c);
    c={...ui,native:true,request,room,media,lease,generation:ctx().generation,kind,control,prefs,fullDisplay,stopped:false};
    // Avoid feeding a live copy of Ochat back into its own screen stream.
    if(ios&&kind==='screen')ui.card.remove();
    else c.renderer=window.OchatVideoRenderer.create(ui.surface);
    captures.set(kind,c);pending.delete(kind);updateCaption(c);sync();
    return c;
  }
  function detachScreen(){
    const c=captures.get('screen');
    if(!c?.native||(!android&&!(ios&&c.fullDisplay)))return;
    captures.delete('screen');
    c.renderer?.dispose();
    c.card.remove();
  }
  function resumeScreen(screen){
    if(!screen||(!ios&&!android))return;
    const {room,lease,request,control,full_display:fullDisplay}=screen;
    const voice=ctx().voice;
    // The operating system already has consent. Rebuild only the controls,
    // never start a second capture or transfer it to a new call.
    if(!ctx().unlocked||!voice?.voice||voice.room?.id!==room||voiceLease(voice)!==lease||
        control?.kind!=='screen'||!control.active||!matches(voice,control.media)){
      stopNative('screen',request);
      return;
    }
    attachNative({kind:'screen',room,media:control.media,lease,request,control,prefs:preferences('screen'),fullDisplay});
    // A preview sent to the discarded WebView may still be awaiting an ACK.
    api.invoke('acknowledge_screen_preview',{request}).catch(()=>{});
  }
  async function startNative(prefs,choice){
    const {kind,room,media,lease}=choice;
    // Some WKWebView versions expose random bytes but omit randomUUID on
    // app-specific URL schemes. Keep the same v4 UUID format on both paths.
    const request=crypto.randomUUID?.() ?? (() => {
      const bytes=crypto.getRandomValues(new Uint8Array(16));
      bytes[6]=(bytes[6]&15)|64;
      bytes[8]=(bytes[8]&63)|128;
      const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
      return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
    })();
    const fullDisplay=ios && kind==='screen' && fullDisplayAvailable && $('ios-screen-scope')?.value==='display';
    const token={epoch,generation:ctx().generation,lease,nativeRequest:request,fullDisplay};
    pending.set(kind,token);sync();
    if(kind==='screen')token.preview=window.OchatSources?.portal(token,prefs,ctx().voice,api);
    try{
      const args={room,media,lease,request,prefs};
      if(fullDisplay)args.fullDisplay=true;
      const rear=kind==='camera'&&$('camera-facing')?.value==='rear';
      const control=kind==='camera'?await api.invoke('start_ios_camera',{...args,rear}):await api.invoke('start_linux_screen',args);
      if(pending.get(kind)!==token || epoch!==token.epoch || !ctx().unlocked || ctx().generation!==token.generation || voiceLease(ctx().voice)!==lease){
        stopNative(kind,request);return;
      }
      const c=attachNative({kind,room,media,lease,request,control,prefs,fullDisplay});
      savePreferences(kind,prefs,c.generation).catch(error=>{if(currentCapture(c))api.toast(error);});
    }catch(error){if(!token.cancelled&&pending.get(kind)===token)throw error;}
    finally{token.closePreview?.();token.preview?.dispose();if(pending.get(kind)===token){choice.changeSource=token.changeSource;pending.delete(kind);}sync();}
  }
  async function start(kind,prefs,choice){
    // Each change closes the previous local capture before requesting a fresh,
    // one-use grant. Retain quality and sound settings, never a native handle.
    try{
      do{
        choice.changeSource=false;
        await startAttempt(kind,prefs,choice);
        if(!choice.changeSource||options!==choice||!ctx().unlocked||ctx().generation!==choice.generation||voiceLease(ctx().voice)!==choice.lease)return;
        releasePermission(choice);
        // A standalone WebView picker requires another direct click.
        if(!nativeScreen&&!galleryAvailable){openOptions(kind,prefs);return;}
      }while(await preparePermission(choice));
    }finally{delete choice.selection;}
  }
  async function startAttempt(kind,prefs,choice){
    const context=ctx(),voice=context.voice;if(!context.unlocked || choice.generation!==context.generation || (!matches(voice,choice.media) || voiceLease(voice)!==choice.lease))throw Error('This call has ended.');
    if(kind==='screen'&&typeof window.OchatCalls?.confirmScreen!=='function')throw Error('Private preview unavailable');
    if(captures.has(kind)){const c=captures.get(kind);if(c.native){stop(kind,c);return startNative(prefs,choice);}if(await configure(c,prefs))savePreferences(kind,prefs,c.generation).catch(api.toast);return;}
    if(ios || kind==='screen' && nativeScreen)return startNative(prefs,choice);
    const method=kind==='camera'?'getUserMedia':'getDisplayMedia';
    const gallery=kind==='screen'&&galleryAvailable&&window.OchatSources;
    if(!gallery&&!navigator.mediaDevices?.[method])throw Error('Capture is unavailable in this system webview.');
    const token={epoch,generation:context.generation,lease:choice.lease};pending.set(kind,token);sync();
    try{
      // Keep the OS source chooser directly inside the Start button gesture.
      const system=()=>navigator.mediaDevices[method](kind==='camera'?{video:{width:{ideal:Math.round(prefs.height*16/9)},height:{ideal:prefs.height},frameRate:{ideal:prefs.fps,max:prefs.fps}},audio:false}:{video:{frameRate:{ideal:prefs.fps,max:prefs.fps}},audio:false});
      const valid=()=>pending.get(kind)===token && epoch===token.epoch && ctx().unlocked && ctx().generation===token.generation && matches(ctx().voice,choice.media) && voiceLease(ctx().voice)===choice.lease;
      const picked=gallery?await gallery.pick(token,choice,api,navigator.mediaDevices?.[method]?system:null):{stream:system()};
      if(!picked)return;
      if(picked.expired)throw Error('Reopen screen sharing settings to choose a source');
      const stream=token.stream=await picked.stream;
      if(!valid()){stream?.getTracks().forEach(t=>t.stop());return;}
      let video;
      if(picked.source){
        const ended=error=>{
          if(valid()){token.closePreview?.();api.toast(error);}
          else if(token.capture&&captures.get(kind)===token.capture){stop(kind,token.capture);api.toast(error);}
        };
        token.gallery=await gallery.open(token,picked.source,api,ended,prefs);
        video=token.gallery.canvas;
        if(!valid())return;
      }else{
        video=document.createElement('video');video.muted=video.autoplay=video.playsInline=true;video.srcObject=stream;
      }
      token.video=video;
      if(kind==='screen'){
        window.OchatScreenShare?.preview(video,prefs,voice,picked.selection?.name);
        const confirmed=await window.OchatCalls.confirmScreen(video,token,prefs);
        if(!confirmed || !valid()){
          if(token.changeSource&&valid()){choice.changeSource=true;choice.selection=picked.selection;}
          stream?.getTracks().forEach(t=>t.stop());if(stream)video.srcObject=null;return;
        }
      }
      let c;const ui=makeCard('You',kind,true,()=>c);token.card=ui.card;ui.surface.append(video);stage();
      if(stream)await video.play();if(!valid()){stream?.getTracks().forEach(t=>t.stop());if(stream)video.srcObject=null;ui.card.remove();return;}
      const canvas=document.createElement('canvas');c={...ui,video,stream,gallery:token.gallery,canvas,painter:canvas.getContext('2d',{alpha:false}),kind,room:choice.room,media:choice.media,generation:token.generation,lease:token.lease,stopped:false,prefs};
      if(picked.source)c.source={width:picked.source.width,height:picked.source.height};
      token.capture=c;captures.set(kind,c);pending.delete(kind);
      stream?.getVideoTracks().forEach(track=>track.onended=()=>stop(kind,c));
      if(!await configure(c,prefs))return;
      await savePreferences(kind,prefs,c.generation);sync();frame(c);
    }catch(error){const c=captures.get(kind);if(c && c===token.capture)stop(kind);else{token.stream?.getTracks().forEach(t=>t.stop());if(token.video)token.video.srcObject=null;token.card?.remove();}throw error;}
    finally{
      if(token.nativeRequest&&!token.capture){
        if(token.gallery)token.gallery.stop();
        else api.invoke('stop_linux_screen',{request:token.nativeRequest}).catch(()=>{});
      }
      if(pending.get(kind)===token)pending.delete(kind);sync();
    }
  }
  function stage(){
    const c=ctx(),voice=c.voice;
    const activeMedia=voice?.voice?mediaId(voice):null;if(activeMedia!==soundMedia){audioStates.clear();soundMedia=activeMedia;}
    for(const [key,item] of remote)if(!currentOffer(item)){
      item.renderer.dispose();item.card.remove();remote.delete(key);if(item.kind==='screen')audioStates.delete(item.peer);
    }
    if(focusedCard&&!focusedCard.isConnected){focusedCard=null;$('visual-grid').classList.remove('has-focus');}
    const hidden=!c.unlocked || !$('visual-grid').children.length;
    if(hidden)collapsed=false;
    $('visual-stage').hidden=hidden;
    document.body.dataset.visualActive=String(!hidden);
    document.body.dataset.streamFocused=String(!!focusedCard&&!collapsed);
    $('visual-grid').hidden=collapsed;
    if(!window.OchatScreenStage)$('collapse-video').textContent=collapsed?'Show video':'Hide video';
    $('collapse-video').setAttribute('aria-expanded',String(!collapsed));
    if(window.OchatScreenStage)window.OchatScreenStage.sync({voice,remote,audioStates,focusedCard,collapsed,hidden,
      background:voice?.room&&voice.room.id!==c.room?c.roomTitle(voice.room.id):''});
    else $('visual-room-name').textContent=focusedCard?.streamLabel?.textContent || (voice?c.roomTitle(voice.room.id):'');
    queueLayout();
  }
  function sync(){
    if(options && $('capture-options-dialog').open && (!matches(ctx().voice,options.media) || voiceLease(ctx().voice)!==options.lease)){
      options=null;
      $('capture-options-dialog').close();
    }
    if(!api)return;for(const [kind,token]of [...pending])if(!ctx().unlocked || voiceLease(ctx().voice)!==token.lease)stop(kind);for(const [kind,c] of captures)if(!ctx().unlocked || (!matches(ctx().voice,c.media) || voiceLease(ctx().voice)!==c.lease))stop(kind);
    for(const kind of ['camera','screen']){const active=captures.has(kind),waiting=pending.has(kind);$(kind+'-button').disabled=!ctx().unlocked || !ctx().voice?.voice;$(kind+'-button').setAttribute('aria-pressed',String(active));$(kind+'-button').textContent=waiting?'Cancel capture…':active?(kind==='camera'?'Stop camera':'Stop sharing'):(kind==='camera'?'Camera':'Share screen…');}
    stage();
  }
  function event(value){
    const context=ctx(),voice=context.voice;if(!context.unlocked)return;
    if(value.type==='native_screen_frame'||value.type==='native_camera_frame'){
      const camera=value.type==='native_camera_frame',kind=camera?'camera':'screen';
      const c=captures.get(kind),waiting=pending.get(kind);
      if(value.preview&&waiting?.nativeRequest===value.request&&voiceLease(voice)===waiting.lease)waiting.preview?.frame(value.data);
      else if(c?.native && c.request===value.request && matches(voice,c.media) && voiceLease(voice)===c.lease)c.renderer?.packet({...value,type:'visual_packet'});
      api.invoke(camera?'acknowledge_camera_preview':'acknowledge_screen_preview',{request:value.request}).catch(()=>{});return;
    }
    if(value.type==='native_screen_stopped'||value.type==='native_camera_stopped'){
      const kind=value.type==='native_camera_stopped'?'camera':'screen',c=captures.get(kind);
      if(c?.native && c.request===value.request){stop(kind,c);api.toast(kind==='camera'?uiCopy('Camera stopped.','Caméra arrêtée.'):'Screen sharing ended.');}
      else if(pending.get(kind)?.nativeRequest===value.request)stop(kind);
      return;
    }
    if(value.type==='visual_available'){offer(value);return;}
    if(value.type==='visual_keyframe'){const c=captures.get(value.control.kind);if(c?.control?.session===value.control.session&&c.room===value.room)c.forceKey=true;return;}
    if(value.type==='visual_tick'){
      for(const c of captures.values())if(c.room===value.room && c.media===value.media){
        c.gallery?.wake?.();
        frame(c,'tick');
      }
      return;
    }
    if(value.type==='system_audio_state'){if(value.room!==voice?.room.id || !voice?.voice)return;audioStates.set(value.peer,value.active);if(value.peer===voice?.id){const c=captures.get('screen');if(c){c.audioActive=value.active;updateCaption(c);}}for(const item of remote.values())if(item.peer===value.peer && item.audio)item.audio.textContent=value.active?'Sound shared':'Sound off';stage();return;}
    const control=value.control,kind=value.kind || control?.kind,session=value.session || control?.session,media=value.media || control?.media,key=value.peer+':'+kind;
    const old=remote.get(key);
    if(value.type==='visual_stopped'){if(old?.session===session&&old.room===value.room){old.renderer.dispose();old.card.remove();remote.delete(key);if(kind==='screen')audioStates.delete(value.peer);}stage();return;}
    if(!['camera','screen'].includes(kind) || value.room!==voice?.room.id || !matches(voice,media) || !voice.peers.some(p=>p.id===value.peer && p.voice && p.visual_media))return;
    // Only an announcement may replace the active encoding session. A late
    // packet must never roll back the decoder or resurrect a previous source.
    if(!old?.watching || !currentOffer(old) || old.session!==session || old.media!==media)return;
    old.renderer.packet(value);
  }
  function reset(){window.OchatFullscreen?.exit().catch(api.toast);epoch++;if(layoutFrame)cancelAnimationFrame(layoutFrame);layoutFrame=0;for(const kind of [...pending.keys(),...captures.keys()])stop(kind);for(const item of remote.values()){item.renderer.dispose();item.card.remove();}remote.clear();audioStates.clear();options=null;collapsed=false;focusedCard=null;$('visual-grid').classList.remove('has-focus');$('capture-options-dialog').close();$('visual-grid').replaceChildren();$('visual-stage').hidden=true;document.body.dataset.visualActive='false';document.body.dataset.streamFocused='false';window.OchatScreenStage?.reset();}
  const geometry=typeof ResizeObserver==='function'?new ResizeObserver(queueLayout):null;
  for(const id of ['conversation-panel','voice-bar','composer','reply-draft','typing-status']){
    const target=$(id);if(target)geometry?.observe(target);
  }
  if(android||ios)document.addEventListener('visibilitychange',()=>{
    if(!document.hidden){
      // The native bridge discards incoming video frames while iOS hides the
      // WebView. Resume only streams the user was already watching.
      if(ios)for(const item of remote.values()){
        if(item.watching&&currentOffer(item)){
          api.invoke('request_visual_keyframe',{room:item.room,peer:item.peer,control:item.control}).catch(()=>{});
        }
      }
      return;
    }
    if(captures.has('camera')||pending.has('camera'))stop('camera');
    const screen=captures.get('screen')||pending.get('screen');
    // The full-display picker can temporarily cover WKWebView. Native code
    // cancels on an actual background transition before consent.
    if(ios&&screen&&!screen.fullDisplay)stop('screen');
  });
  window.addEventListener('resize',queueLayout);
  window.addEventListener('ochat-language',()=>{
    if(!api||!captures.size)return;
    for(const capture of captures.values())updateCaption(capture);
    stage();
  });
  function protectScreen(){
    if((!ios&&!android)||(!pending.has('screen')&&!captures.has('screen')))return;
    stop('screen');
    api.toast(uiCopy('Screen sharing stopped for privacy.','Partage arrêté pour protéger vos informations.'));
  }
  window.OchatMedia={sync,event,reset,openOptions,stop,protectScreen,detachScreen,resumeScreen,getLocalScreen:()=>captures.get('screen'),observeLayout:node=>geometry?.observe(node),
    init(callbacks){api=callbacks;window.addEventListener('ochat-fullscreen-error',event=>api.toast(event.detail));api.invoke('screen_capture_capabilities').then(value=>{nativeScreen=!!value?.native;galleryAvailable=!!value?.gallery;fullDisplayAvailable=ios&&!!value?.full_display;}).catch(()=>{});api.invoke('system_audio_capabilities').then(value=>soundAvailable=!!value?.available).catch(()=>{});
      for(const kind of ['camera','screen'])$(kind+'-button').onclick=()=>captures.has(kind)||pending.has(kind)?stop(kind):openOptions(kind);
      $('collapse-video').onclick=()=>{collapsed=!collapsed;stage();};
      $('capture-options-form').onsubmit=async event=>{event.preventDefault();const choice=options,button=$('capture-start');if(!choice||choice.dismissed||button.disabled)return;choice.newCapture=!captures.has(choice.kind);choice.busy=true;choice.completed=false;button.disabled=true;$('capture-options-error').textContent='';
        const prefs={height:Number($('capture-resolution').value),fps:Number($('capture-fps').value),quality:$('capture-quality').value,compatibility:$('capture-compatibility').checked,share_audio:choice.kind==='screen' && !$('capture-system-audio').disabled && $('capture-system-audio').checked};
        // Release the modal before invoking the OS picker, within the same user gesture.
        choice.pickerOpen=true;$('capture-options-dialog').close();
        try{await start(choice.kind,prefs,choice);choice.completed=true;}
        catch(error){if(options===choice && ctx().unlocked && ctx().generation===choice.generation && voiceLease(ctx().voice)===choice.lease && matches(ctx().voice,choice.media)){
          openOptions(choice.kind,prefs);$('capture-options-error').textContent=t(captureError(error,choice.kind));
        }}
        finally{releasePermission(choice);choice.busy=false;choice.pickerOpen=false;if(options===choice)button.disabled=false;}
      };$('capture-options-dialog').addEventListener('close',()=>{if(options?.busy && !options.pickerOpen && !options.completed && options.newCapture)stop(options.kind);});setInterval(stage,1000);sync();
    }
  };
})();
