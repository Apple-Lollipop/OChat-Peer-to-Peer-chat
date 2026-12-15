/* Lightweight local previews. The native mixer owns every live cue. */
(() => {
  const $=id=>document.getElementById(id);
  const t=value=>window.OchatI18n?.t(value) ?? value;
  Object.assign(window.OchatFR,{
    'Voice channel joined':'Entrée en vocal','Voice channel left':'Sortie du vocal',
    'Screen sharing started':'Début d’un partage d’écran',
    'Preview joining sound':'Écouter le son d’entrée','Preview leaving sound':'Écouter le son de sortie',
    'Preview screen sharing sound':'Écouter le son de partage',
    'Applies to you and others in the same call.':'Ces sons concernent vos actions et celles des autres participants au même appel.',
    'Sound volume is at zero.':'Le volume des sons est à zéro.',
    'Could not play the preview. Check your audio output.':'Lecture impossible. Vérifiez la sortie audio.'
  });
  const volume=$('sound-volume');
  const tones=[
    ['join','voice-join-sound','Preview joining sound'],
    ['leave','voice-leave-sound','Preview leaving sound'],
    ['screen','screen-share-sound','Preview screen sharing sound']
  ];
  for(const [cue,id,label] of tones){
    const row=document.createElement('div'),action=document.createElement('button');
    const toggle=$(id).closest('label');
    row.className='call-tone-row';
    toggle.before(row);
    action.type='button';
    action.title=label;
    action.setAttribute('aria-label',label);
    action.dataset.previewCue=cue;
    action.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 5.4v13.2q0 1.7 1.6.8l10.6-6.5q1.5-.9 0-1.8L8.6 4.6Q7 3.7 7 5.4Z"/></svg>';
    action.onclick=async()=>{
      if(!unlocked || !$('settings-dialog').open)return;
      const gain=Number(volume.value)/100;
      if(!gain){toast(t('Sound volume is at zero.'));return;}
      const generation=sessionGeneration;
      try{
        await invoke('preview_call_sound',{cue,volume:gain});
      }catch{
        if(generation===sessionGeneration && $('settings-dialog').open)toast(t('Could not play the preview. Check your audio output.'));
      }
    };
    row.append(toggle,action);
  }
  const cueHint=document.createElement('p');
  cueHint.className='field-hint';
  cueHint.textContent='Applies to you and others in the same call.';
  $('screen-share-sound').closest('.call-tone-row').after(cueHint);

  Object.assign(window.OchatFR,{
    'Share my screen':'Partager mon écran','Stream quality':'Qualité du partage',
    'Where to share':'Destination','Data saver':'Économie','Sharp text':'Détails',
    'Customize quality':'Personnaliser la qualité','Choose source…':'Choisir la source…',
    'Pick a screen or window, then check the private preview.':'Choisissez une fenêtre ou un écran, puis vérifiez l’aperçu privé.',
    'Select a screen or window in the system dialog to start sharing.':'Choisissez un écran ou une fenêtre dans le sélecteur système pour lancer le partage.',
    'Share app audio':'Partager le son des applications',
    'Includes all other apps, even when your mic is muted. Excludes Ochat and call audio.':'Toutes les autres applications, même si le micro est coupé. Ochat et l’appel sont exclus.',
    'System audio is unavailable on this device.':'Le son des applications est indisponible sur cet appareil.',
    'Compatibility mode':'Mode de compatibilité',
    'JPEG encoding, up to 15 FPS.':'Encodage JPEG, jusqu’à 15 images/s.',
    'Screen preview':'Aperçu du partage','Display':'Écran entier','Window':'Fenêtre','Browser tab':'Onglet',
    'Only you can see this preview.':'Cet aperçu est visible uniquement par vous.',
    'App audio off':'Son des applications coupé','App audio on':'Son des applications activé',
    'Start sharing now':'Démarrer le partage','Capture target':'Qualité demandée',
    'Camera quality':'Qualité de la caméra','Custom':'Personnalisé',
    'Capture was cancelled or access was denied. You can try again.':'Sélection annulée ou accès refusé. Vous pouvez réessayer.',
    'No screen capture source is available.':'Aucune source disponible pour le partage.',
    'Capture was interrupted. You can try again.':'La capture a été interrompue. Vous pouvez réessayer.',
    'The system could not start screen capture. Check the desktop sharing service.':'Le système n’a pas pu démarrer la capture. Vérifiez le service de partage du bureau.',
    'This source does not support these capture settings. Try a lower resolution or frame rate.':'Cette source ne prend pas en charge ces réglages. Réduisez la résolution ou la fréquence.',
    'Low bandwidth':'Débit réduit','Fine detail':'Détails fins',
    'Applying changes opens the system picker again.':'Appliquer ces changements rouvrira le sélecteur système.'
  });
  const form=$('capture-options-form'),dialog=$('capture-options-dialog'),title=$('capture-options-title');
  const advanced=document.createElement('details'),presets=document.createElement('div');
  const resolution=$('capture-resolution'),fps=$('capture-fps'),quality=$('capture-quality');
  const compatibility=$('capture-compatibility'),compatRow=compatibility.closest('label');
  const sound=$('capture-system-audio'),soundRow=$('capture-audio-row');
  const hint=$('capture-options-hint'),error=$('capture-options-error');
  const previewDialog=$('screen-preview');
  const paths={
    screen:'M4 4h16a1 1 0 0 1 1 1v11H3V5a1 1 0 0 1 1-1ZM12 16v4m-4 0h8M9 10l3-3 3 3m-3-3v6',
    camera:'M3 5h12v14H3zM15 10l6-3v10l-6-3',
    economy:'M4 18v-3m5 3v-6m5 6V9m5 9V5',
    balanced:'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
    detail:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M12 7l1.5 3.5L17 12l-3.5 1.5L12 17l-1.5-3.5L7 12l3.5-1.5z',
    audio:'M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6M19 6q6 6 0 12',
    compatibility:'M4 4h16v16H4zM8 9h8M8 13h8M8 17h4',
    check:'M5 12l4 4L19 6', lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3'
  };
  const svg=key=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[key]+'"/></svg>';
  const element=(tag,cls,...children)=>{
    const node=document.createElement(tag);node.className=cls;node.append(...children);return node;
  };
  const heading=(headingNode,icon)=>{
    const mark=element('span','cast-icon');
    mark.innerHTML=svg(icon);
    const name=element('p','cast-target');
    name.setAttribute('translate','no');
    name.setAttribute('aria-label','Where to share');
    const box=element('div','cast-heading',mark,element('div','cast-heading-text',headingNode,name));
    return {box,name,mark};
  };
  const head=heading(title,'screen');
  dialog.prepend(head.box);
  dialog.setAttribute('aria-labelledby',title.id);
  const profiles=[
    ['economy','Data saver',540,15],['balanced','Balanced',720,30],['detail','Sharp text',1080,30]
  ];
  presets.id='capture-presets';
  presets.setAttribute('role','group');
  presets.setAttribute('aria-label','Stream quality');
  for(const [id,label,height,rate] of profiles){
    const button=element('button','cast-preset');
    button.type='button';button.dataset.preset=id;
    button.innerHTML=svg(id)+'<span class="cast-check">'+svg('check')+'</span>';
    button.append(element('strong','',label),element('small','',height+'p · '+rate+' FPS'));
    button.onclick=()=>{
      resolution.value=String(height);fps.value=String(rate);quality.value=id;
      delete fps.dataset.preferred;
      refresh();
    };
    presets.append(button);
  }
  advanced.id='capture-custom';
  const summary=element('summary','',element('span','','Customize quality'),element('output','cast-summary'));
  const controls=element('div','cast-fields');
  for(const input of [resolution,fps,quality]){
    const label=form.querySelector('label[for="'+input.id+'"]');
    controls.append(element('div','cast-field',label,input));
    input.addEventListener('change',refresh);
  }
  quality.querySelector('[value=economy]').textContent='Low bandwidth';
  quality.querySelector('[value=detail]').textContent='Fine detail';
  advanced.append(summary,controls);
  function option(row,type,label,help){
    const span=row.querySelector('span');
    span.replaceChildren(element('strong','',label),element('small','',help));
    row.classList.add('cast-option');
    row.insertAdjacentHTML('afterbegin',svg(type));
  }
  option(soundRow,'audio','Share app audio','');
  option(compatRow,'compatibility','Compatibility mode','JPEG encoding, up to 15 FPS.');
  compatibility.addEventListener('change',refresh);
  const footer=form.querySelector('.dialog-actions');
  const body=element('div','cast-body',hint,presets,advanced,soundRow,compatRow);
  form.prepend(body);
  form.append(error,footer);
  const ios=!!window.OchatMobile?.ios;
  const mobile=!!window.OchatAndroid||ios;
  let facing,scope;
  if(ios){
    const row=element('div','cast-field'),label=element('label','','Camera');
    facing=element('select','');facing.id='camera-facing';label.htmlFor=facing.id;
    facing.append(new Option('Front','front'),new Option('Rear','rear'));
    row.append(label,facing);body.prepend(row);
    scope=element('select','');scope.id='ios-screen-scope';
    const sourceLabel=element('label','');
    sourceLabel.htmlFor=scope.id;
    scope.setAttribute('aria-describedby',hint.id);
    scope.append(new Option('Ochat','app'),new Option('','display'));
    scope.onchange=screenScope;
    body.prepend(element('div','cast-field',sourceLabel,scope));
    $('preview-change').hidden=true;
    Object.assign(window.OchatFR,{'Front':'Avant','Rear':'Arrière'});
  }
  function screenScope(){
    const fr=document.documentElement.lang.startsWith('fr');
    const entire=scope.value==='display';
    hint.hidden=false;
    hint.textContent=entire
      ? (fr?'Après confirmation, les autres apps et vos notifications peuvent être visibles. Le partage continue en arrière-plan, sans le son système.'
        :'After confirmation, other apps and notifications may be visible. Sharing continues in the background without device audio.')
      : (fr?'Seul Ochat sera visible, sans le son des applications. Quitter Ochat arrête ce partage.'
        :'Only Ochat is visible, without app audio. Leaving Ochat stops this share.');
    $('capture-start').textContent=entire?(fr?'Choisir avec iOS':'Choose with iOS'):(fr?'Voir l’aperçu':'Preview');
  }
  const maxFps=()=>mobile && native ? 10 : 15;
  function rateLabel(height,rate,compatible){
    return height+'p · '+(compatible?Math.min(maxFps(),rate):rate)+' FPS';
  }
  let native=false;
  fps.addEventListener('change',()=>{delete fps.dataset.preferred;});
  function refresh(){
    const compatible=native || compatibility.checked;
    if(compatible && Number(fps.value)>maxFps()){
      fps.dataset.preferred=fps.value;
      fps.value=String(maxFps());
    }else if(!compatible && fps.dataset.preferred){
      fps.value=fps.dataset.preferred;
      delete fps.dataset.preferred;
    }
    for(const [id,,height,rate] of profiles){
      const card=presets.querySelector('[data-preset="'+id+'"]');
      const selected=Number(resolution.value)===height && Number(fps.value)===(compatible?Math.min(maxFps(),rate):rate) && quality.value===id;
      card.setAttribute('aria-pressed',String(selected));
      card.querySelector('small').textContent=rateLabel(height,rate,compatible);
    }
    const selected=presets.querySelector('[aria-pressed=true]');
    summary.querySelector('output').textContent=(selected?'':t('Custom')+' · ')+rateLabel(resolution.value,fps.value,compatible);
    for(const item of fps.options)item.disabled=compatible && Number(item.value)>maxFps();
  }
  function destination(voice){
    const channel=voice.channels?.find(c=>c.id===voice.voice_channel);
    const room=conversationContext(voice.room.id).title || voice.room.name;
    return [room,channel?.name].filter(Boolean).join('  ·  ');
  }
  function prepare({kind,voice,editing,nativeScreen,soundAvailable,fullDisplayAvailable}){
    const screen=kind==='screen';
    native=screen && nativeScreen;
    delete fps.dataset.preferred;
    dialog.dataset.captureKind=kind;
    head.mark.innerHTML=svg(kind);
    head.name.textContent=destination(voice);
    title.textContent=t(screen?(editing?'Stream quality':'Share my screen'):'Camera quality');
    if(screen && !editing)$('capture-start').textContent=t('Choose source…');
    hint.hidden=!screen || (editing && !native);
    hint.textContent=t(native&&editing?'Applying changes opens the system picker again.':'Pick a screen or window, then check the private preview.');
    presets.hidden=!screen;
    soundRow.querySelector('small').textContent=t(soundAvailable?
      'Includes all other apps, even when your mic is muted. Excludes Ochat and call audio.':
      'System audio is unavailable on this device.');
    if(!soundAvailable)sound.checked=false;
    compatibility.disabled=native || mobile;
    if(native || mobile)compatibility.checked=true;
    if(mobile){
      // MediaProjection uses a bounded JPEG stream. Camera quality is separate.
      presets.hidden=true;
      compatRow.hidden=screen;
      for(const item of resolution.options)item.disabled=screen && Number(item.value)>720;
      if(screen && Number(resolution.value)>720)resolution.value='720';
      if(screen)hint.textContent=document.documentElement.lang.startsWith('fr')
        ? 'Vérifiez l’aperçu privé avant de partager. Si les notifications sont autorisées, vous pouvez arrêter le partage depuis la notification Android. Maximum 720p à 10 images/s, sans le son système.'
        : 'Check the private preview first. If notifications are allowed, you can stop sharing from the Android notification. Up to 720p at 10 FPS without device audio.';
      if(ios){
        const french=document.documentElement.lang.startsWith('fr');
        facing.parentElement.hidden=screen;
        scope.parentElement.hidden=!screen||!fullDisplayAvailable;
        if(!screen&&!editing)facing.value='front';
        compatRow.hidden=soundRow.hidden=true;
        if(screen){
          // A new share never inherits permission to show other applications.
          scope.value='app';
          scope.parentElement.querySelector('label').textContent=french?'Contenu partagé':'Share';
          scope.options[0].textContent=french?'Ochat uniquement':'Ochat only';
          scope.options[1].textContent=french?'Tout l’écran':'Entire screen';
          screenScope();
        }
      }
    }
    refresh();
    advanced.open=mobile || !screen || !presets.querySelector('[aria-pressed=true]');
    body.scrollTop=0;
  }
  const previewHead=heading($('preview-title'),'lock');
  previewDialog.prepend(previewHead.box);
  const facts=element('div','cast-facts');
  facts.setAttribute('aria-label','Capture target');
  const source=element('span',''),target=element('span',''),soundState=element('span','');
  facts.append(source,target,soundState);
  previewDialog.querySelector('.preview-slot').after(facts);
  $('preview-confirm').textContent='Start sharing now';
  source.className='preview-source';source.translate=false;source.dir='auto';
  function clearSource(){
    source.textContent='';source.removeAttribute('title');
    facts.setAttribute('aria-label',t('Capture target'));
  }
  function preview(video,prefs,voice,sourceName){
    const track=video.srcObject?.getVideoTracks()[0];
    const surface=video.dataset.displaySurface||track?.getSettings?.().displaySurface;
    previewHead.name.textContent=destination(voice);
    $('preview-title').textContent=t('Screen preview');
    if(ios){
      const fr=document.documentElement.lang.startsWith('fr');
      const entire=scope.value==='display';
      $('preview-confirm').textContent=entire?(fr?'Partager tout l’écran':'Share entire screen'):(fr?'Partager Ochat':'Share Ochat');
      previewDialog.querySelector('.field-hint').textContent=entire
        ? (fr?'Aperçu privé. Après confirmation, les autres apps et notifications peuvent aussi être visibles.'
          :'Private preview. After confirmation other apps and notifications may also be visible.')
        : (fr?'Aperçu privé. Seul Ochat sera visible.':'Private preview. Only Ochat will be visible.');
    }
    const type=t(({window:'Window',monitor:'Display',browser:'Browser tab'})[surface] || 'Screen sharing');
    const name=sourceName||track?.label;
    source.title=source.textContent=name&&type!==name?(surface==='monitor'?name:type+' · '+name):type;
    facts.setAttribute('aria-label',source.textContent);
    target.textContent=rateLabel(prefs.height,prefs.fps,prefs.compatibility);
    soundState.textContent=t(prefs.share_audio?'App audio on':'App audio off');
    soundState.classList.toggle('has-audio',prefs.share_audio);
  }
  for(const [panel,header] of [[dialog,head],[previewDialog,previewHead]]){
    panel.addEventListener('close',()=>{if(!panel.open)header.name.textContent='';});
  }
  window.OchatScreenShare={prepare,preview,clearSource};
})();
