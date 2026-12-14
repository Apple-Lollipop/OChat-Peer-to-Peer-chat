/* Small, local feedback shared by the composer and modal dialogs. */
(() => {
  const $ = id => document.getElementById(id);
  const t = text => window.OchatI18n?.t(text) ?? text;
  Object.assign(window.OchatFR,{
    'Edit room':'Modifier le groupe','Edit conversation':'Modifier la conversation',
    'Room name':'Nom du groupe','Local nickname':'Surnom local','Enter a room name':'Saisir un nom de groupe',
    'Enter a nickname':'Saisir un surnom','Restore original name':'Rétablir le nom d’origine',
    'Original name · {name}':'Nom d’origine · {name}','Only visible to you.':'Visible uniquement par vous.',
    'Use up to 80 characters without control characters.':'Utilisez 80 caractères maximum, sans caractères de contrôle.',
    'Could not save these changes. Please try again.':'Impossible d’enregistrer ces modifications. Réessayez.',
    'Changes saved.':'Modifications enregistrées.','Dismiss notification':'Fermer la notification',
    'Could not complete this action. Please try again.':'Impossible de terminer cette action. Réessayez.',
    'Could not connect. Check your connection and try again.':'Connexion impossible. Vérifiez votre réseau et réessayez.',
    'Could not save the conversation layout.':'Impossible d’enregistrer la disposition des conversations.',
    'Could not access this file. Check its location and permissions.':'Fichier inaccessible. Vérifiez son emplacement et ses autorisations.',
    'Check your audio devices in Audio settings.':'Vérifiez vos périphériques dans les réglages audio.',
    'Screen sharing stopped. Try Compatibility mode.':'Le partage d’écran s’est arrêté. Essayez le mode de compatibilité.',
    'System audio is not being shared.':'Le son du système n’est pas partagé.',
    'You left the room.':'Vous avez quitté le groupe.','{name} left the room.':'{name} a quitté le groupe.',
    '{count} departures':'{count} départs',
    '{one} is typing…':'{one} est en train d’écrire…',
    '{one} and {two} are typing…':'{one} et {two} écrivent…',
    '{one} and {count} others are typing…':'{one} et {count} autres écrivent…',
    'Audio levels':'Niveaux audio','Playback':'Lecture','Participants':'Participants',
    'Technical details':'Détails techniques','Selected device unavailable':'Périphérique indisponible',
    'Refresh devices':'Actualiser les périphériques','Run local echo check…':'Tester l’écho sur cet appareil…',
    'Playing a quiet test tone and checking your microphone locally. Stay quiet for a few seconds.':'Un son discret est émis pour tester votre microphone sur cet appareil. Gardez le silence quelques secondes.',
    'Possible acoustic echo detected. Try headphones, lower speaker volume, and keep echo cancellation enabled.':'Écho possible. Essayez un casque ou réduisez le volume des haut-parleurs et laissez l’annulation d’écho activée.',
    'The microphone was quiet. Verify the input and output devices.':'Aucun son détecté. Vérifiez le microphone et la sortie audio.',
    'No clear echo detected in this short check. A real call is still the best confirmation.':'Aucun écho net détecté pendant le test. Un appel vous permettra de le confirmer.',
    'Check complete.':'Test terminé.',
    'Opening this panel never starts your microphone. Latency describes the connection, not an acoustic test or a packet-loss measurement.':'Ce panneau n’active pas le micro. La latence mesure le délai de connexion. La perte de paquets et l’écho sont évalués séparément.',
    'No active voice session':'Aucun appel en cours','Not measured':'Non mesurée',
    'Waiting for participants':'En attente de participants','Measuring connection…':'Mesure de la connexion…',
    'Packet loss detected':'Perte de paquets détectée','High latency':'Latence élevée',
    'Moderate latency':'Latence modérée','Low latency':'Faible latence',
    'Join a voice room or accept a call first.':'Rejoignez un salon vocal ou acceptez un appel.',
    'Your selected microphone is unavailable. Choose a microphone in Audio settings.':'Micro indisponible. Choisissez un autre micro dans les réglages audio.',
    'Your selected output is unavailable. Choose speakers or headphones in Audio settings.':'Sortie indisponible. Choisissez un casque ou des haut-parleurs dans les réglages audio.',
    'Turn sound back on to hear the call.':'Réactivez le son pour entendre l’appel.',
    'Your microphone is muted. Unmute in the voice dock.':'Micro coupé. Réactivez-le dans la barre d’appel.',
    'Listening volume is zero. Increase it in Audio settings.':'Volume d’écoute à zéro. Augmentez-le dans les réglages audio.',
    'Microphone volume is zero. Increase it in Audio settings.':'Volume du micro à zéro. Augmentez-le dans les réglages audio.',
    'Microphone clipping detected. Lower microphone volume in Audio settings.':'Le micro sature. Baissez son volume dans les réglages audio.',
    'Pause large transfers or try a more stable connection.':'Suspendez les transferts volumineux ou essayez une connexion plus stable.',
    'No other participant has joined voice.':'Vous êtes seul dans le salon vocal.',
    'Hold your push-to-talk button to transmit.':'Maintenez votre touche de parole pour parler.',
    'Waiting for latency measurements.':'En attente des mesures de latence.',
    'Route unavailable':'Trajet inconnu','Relayed':'Via un relais','Tor → relay':'Tor → relais',
    'Processing':'Traitement','Transmission':'Transmission','Stopped':'Arrêtée','Muted':'Micro coupé',
    'Push-to-talk · transmitting':'Appuyer pour parler · émission',
    'Push-to-talk · hold to transmit':'Appuyer pour parler · maintenez la touche',
    'Open microphone':'Micro ouvert','Automatic gain':'Gain automatique',
    'Voice packets':'Paquets audio','encoded':'encodés','queued for sending':'en attente d’envoi',
    'received':'reçus','rejected':'rejetés','send errors':'erreurs d’envoi',
    'decoded frames':'trames décodées','decode errors':'erreurs de décodage',
    'receive queue drops':'pertes en réception','samples queued for output':'échantillons en attente de lecture',
    'late packets':'paquets en retard','concealed frames':'trames compensées','buffer target':'tampon cible',
    'queued':'en attente','rebuffer events':'remplissages du tampon','overflow drops':'pertes par dépassement',
    'Waiting for voice packets':'En attente de paquets audio','recent missing packets':'de paquets manquants récemment',
    'Microphone saturation':'Saturation du micro','clipped audio blocks':'blocs audio saturés','No clipping detected':'Aucune saturation détectée',
    'Current device':'Périphérique actuel','End the current call or voice session first.':'Quittez d’abord votre appel ou salon vocal en cours.',
    'Could not load audio devices. The current settings will be used.':'Liste des périphériques indisponible. Les réglages actuels seront utilisés.',
    'Select an available device to continue.':'Sélectionnez un périphérique disponible pour continuer.',
    'The other participant must be online':'Votre contact doit être en ligne',
    'Public identity copied.':'Identité publique copiée.','Message copied.':'Message copié.',
    'Invitation copied.':'Invitation copiée.','Image sent.':'Image envoyée.',
    'Sending image…':'Envoi de l’image…','Room permissions saved.':'Autorisations du groupe enregistrées.',
    'This attachment was deleted or is unavailable on this device.':'Cette pièce jointe a été supprimée ou est indisponible sur cet appareil.',
    'The original message is unavailable on this device.':'Le message d’origine est indisponible sur cet appareil.'
  });

  // One live region, with decoration excluded from speech and names inserted literally.
  const status=$('typing-status');
  status.translate=false;
  status.setAttribute('aria-atomic','true');
  let displayed='',fade;
  function typing(names) {
    const key=names.length?JSON.stringify([document.documentElement.lang,selectedRoom,...names]):'';
    if(key===displayed)return;
    displayed=key;
    clearTimeout(fade);
    status.classList.toggle('has-typing',!!names.length);
    if(!names.length){
      fade=setTimeout(()=>status.replaceChildren(),matchMedia('(prefers-reduced-motion: reduce)').matches?0:150);
      return;
    }
    const dots=el('span','typing-dots');
    dots.setAttribute('aria-hidden','true');
    dots.append(el('i'),el('i'),el('i'));
    const template=t(names.length===1?'{one} is typing…':names.length===2?'{one} and {two} are typing…':'{one} and {count} others are typing…');
    const words=el('span','typing-words');
    for(const word of template.split(/(\{one\}|\{two\}|\{count\})/)) {
      if(word==='{count}')words.append(String(names.length-1));
      else if(word==='{one}' || word==='{two}')words.append(el('bdi','',names[word==='{one}'?0:1]));
      else words.append(word);
    }
    status.replaceChildren(dots,words);
  }
  window.addEventListener('ochat-language',()=>{
    if(unlocked && state)typing(isActiveRoom()?state.peers.filter(p=>p.typing && p.online!==false && p.id!==state.id)
      .sort((a,b)=>a.id.localeCompare(b.id)).map(p=>p.name):[]);
  });

  const host=$('toast'), composer=$('composer');
  const duration={success:2500,info:3500,warning:5000,error:7000};
  const cards=new Map();
  const paths={
    success:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7',
    info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 16v-5m0-4h.01',
    warning:'M10 4a2.3 2.3 0 0 1 4 0l8 14a2 2 0 0 1-2 3H4a2 2 0 0 1-2-3zM12 9v4m0 4h.01',
    error:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 8l8 8m0-8-8 8'
  };
  host.removeAttribute('role');
  host.translate=false;
  // Do not display native error chains, paths, addresses, tokens or invitation data.
  function safeMessage(value){
    const text=String(value?.message ?? value ?? '').trim();
    if(/^Could not save conversation order:/i.test(text))return 'Could not save the conversation layout.';
    if(/^(Video encoder stopped|Sharing stopped):/i.test(text))return 'Screen sharing stopped. Try Compatibility mode.';
    if(/^System sound is not being shared:/i.test(text))return 'System audio is not being shared.';
    const unsafe=!text || text.length>240 ||
      /[\x00-\x1f\\]|(?:\S+:\/\/|www\.|\b\d{1,3}(?:\.\d{1,3}){3}\b|\/(?:[\w.-]+\/)+|@\w+\.)|[a-z\d_-]{28,}|[0-9a-f]{12,}|\b(?:panic|stacktrace|exception|anyhow|sqlite|os error|failed to invoke|tauri|cargo run)\b|\b(?:recovery(?: key)?|key|token|password|secret|seed|passphrase|authorization|webhook|invitation|bearer)\s*[:=]|(?:\b[a-z]+\s+){11,}[a-z]+\s*$/i.test(text);
    if(!unsafe)return text;
    if(/microphone|audio|speaker/i.test(text))return 'Check your audio devices in Audio settings.';
    if(/network|timeout|connection|socket/i.test(text))return 'Could not connect. Check your connection and try again.';
    if(/\bfile\b|permission denied/i.test(text))return 'Could not access this file. Check its location and permissions.';
    return 'Could not complete this action. Please try again.';
  }
  function severity(text,value){
    if(value instanceof Error || /could not|failed|cannot|error|unable|impossible|erreur|échou|refusé/i.test(text))return 'error';
    if(/unavailable|reconnect|unreachable|offline|no answer|declined|busy|not reachable|not being shared|first\.|indisponible|hors ligne/i.test(text))return 'warning';
    if(/copied|saved|sent|delivered|imported|updated|verified|deleted|changed|copié|enregistré|envoyé|supprimé/i.test(text))return 'success';
    return 'info';
  }
  function place(){
    if(host.hidden)return;
    const modal=document.querySelector('.app-header')?.closest('dialog:modal') || [...document.querySelectorAll('dialog:modal')].at(-1);
    // Do not move an earlier settings notice over a new crop/confirmation dialog.
    const origin=host.closest('dialog[open]');
    if(origin&&origin!==modal&&host.classList.contains('inline-feedback')&&
       [...cards.values()].every(card=>card.origin===origin))return;
    const parent=modal || document.body;
    if(host.parentElement!==parent){
      if(host.matches(':popover-open'))host.hidePopover();
      parent.append(host);
    }
    // Never float a feedback card over account or settings controls.
    // These dialogs can scroll or shrink their content to reserve a live row.
    const inline=modal?.matches('#settings-dialog,#auth-dialog,#room-management');
    host.classList.toggle('inline-feedback',!!inline);
    if(inline){
      if(host.matches(':popover-open'))host.hidePopover();
      host.removeAttribute('popover');
      host.style.removeProperty('width');
      host.style.removeProperty('left');
      host.style.removeProperty('bottom');
      return;
    }
    if(host.showPopover && !host.matches(':popover-open')){
      host.setAttribute('popover','manual');
      try{host.showPopover();}catch{host.removeAttribute('popover');}
    }
    const box=(modal || composer).getBoundingClientRect();
    const center=box.width?box.left+box.width/2:innerWidth/2;
    const width=Math.min(innerWidth-24,428,box.width?Math.max(300,box.width-(modal?24:0)):428);
    host.style.width=width+'px';
    host.style.left=Math.max(12,Math.min(innerWidth-width-12,center-width/2))+'px';
    const footer=modal?.querySelector('footer:not([hidden]),.dialog-actions:not([hidden])');
    const anchor=modal?Math.min(box.bottom,footer?.getBoundingClientRect().top || box.bottom):box.top;
    host.style.bottom=(anchor>0?Math.min(innerHeight*.46,innerHeight-anchor+10):16)+'px';
  }
  function dismiss(card){
    if(cards.get(card.key)!==card)return;
    clearTimeout(card.timer);
    cards.delete(card.key);
    card.node.remove();
    if(cards.size)return;
    if(host.matches(':popover-open'))host.hidePopover();
    host.hidden=true;
    host.removeAttribute('popover');
    if(host.parentElement!==document.body)document.body.append(host);
  }
  function pause(card){
    if(!card.timer)return;
    clearTimeout(card.timer);card.timer=null;
    card.remaining=Math.max(0,card.remaining-(performance.now()-card.started));
  }
  function resume(card){
    if(card.timer || card.node.matches(':hover,:focus-within') || !card.node.isConnected)return;
    card.started=performance.now();
    card.timer=setTimeout(()=>dismiss(card),card.remaining);
  }
  function notify(value,kind){
    const message=safeMessage(value);
    const type=Object.hasOwn(duration,kind)?kind:severity(message,value);
    const key=t(message);
    const existing=cards.get(key);
    if(existing){
      pause(existing);
      existing.remaining=duration[type];
      resume(existing);
      return ()=>dismiss(existing);
    }
    if(cards.size>=3)dismiss(cards.values().next().value);
    const node=el('div','notification-card');
    node.dataset.kind=type;
    node.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[type]+'"/></svg>';
    const label=el('span','',key);
    label.setAttribute('role',type==='error'?'alert':'status');
    const close=el('button','notification-close','×');
    close.type='button';
    close.setAttribute('aria-label',t('Dismiss notification'));
    const card={key,node,remaining:duration[type],origin:document.querySelector('.app-header')?.closest('dialog:modal') || [...document.querySelectorAll('dialog:modal')].at(-1)};
    close.onclick=()=>dismiss(card);
    for(const event of ['pointerenter','focusin'])node.addEventListener(event,()=>pause(card));
    for(const event of ['pointerleave','focusout'])node.addEventListener(event,()=>queueMicrotask(()=>resume(card)));
    node.append(label,close);
    cards.set(key,card);
    host.append(node); host.hidden=false;
    place();resume(card);
    return ()=>dismiss(card);
  }
  new MutationObserver(place).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
  new ResizeObserver(place).observe(composer);
  window.addEventListener('resize',place);
  function reset(){
    for(const card of cards.values())dismiss(card);
    displayed='';clearTimeout(fade);status.classList.remove('has-typing');status.replaceChildren();
  }
  window.OchatInteractions={typing,notify,reset};
})();
