/* Display-only additions to OchatMedia. Subscriptions, volume changes and
   fullscreen requests are still owned by the original, user-operated buttons. */
(() => {
  const $=id=>document.getElementById(id);
  const t=source=>window.OchatI18n?.t(source)??source;
  Object.assign(window.OchatFR ||= {},{
    'Choose a stream':'Choisir une diffusion','Chat':'Discussion','Video':'Vidéo',
    'Live video and screen sharing':'Vidéo et partage d’écran en direct',
    'Live streams':'Diffusions en direct','Screen':'Écran','Watch':'Regarder',
    'Stop watching':'Arrêter de regarder','Stop all streams':'Arrêter tous les visionnages',
    'Show all streams':'Voir toutes les diffusions','Focus on stream':'Isoler ce flux',
    'Pop out':'Ouvrir dans une fenêtre','Fullscreen':'Plein écran','Exit fullscreen':'Quitter le plein écran',
    'Screen volume':'Volume du partage','Voice volume':'Volume de la voix',
    'Mute stream':'Couper le son du partage','Unmute stream':'Réactiver le son du partage',
    'Mute voice':'Couper la voix','Unmute voice':'Réactiver la voix',
    'With audio':'Avec son','No shared audio':'Sans son partagé','No audio':'Sans son',
    'Sharing screen':'Écran partagé','Camera on':'Caméra active',
    'Watching':'Visionnage en cours','Available streams':'Diffusions disponibles',
    'Hidden video keeps playing, including its audio.':'La lecture et le son continuent lorsque la vidéo est masquée.',
    'Waiting for video…':'En attente de la vidéo…','Resuming video…':'Reprise de la vidéo…',
    'Live shared video':'Vidéo partagée en direct',
    'VP8 decoding is unavailable. Ask the sender to use Compatibility mode.':'Le décodage VP8 est indisponible. Demandez à la personne qui diffuse d’activer le mode de compatibilité.'
  });
  const stage=$('visual-stage'),grid=$('visual-grid'),heading=stage.querySelector('.visual-heading');
  const title=$('visual-room-name'),collapse=$('collapse-video'),summary=heading.querySelector('span');
  const icons={
    screen:'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 18v3m-4 0h8M8 11l4-4 4 4m-4-4v8',
    camera:'M5 5h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm11 5 6-4v12l-6-4',
    fullscreen:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
    close:'M8 3v5H3m13-5v5h5M8 21v-5H3m13 5v-5h5',
    popout:'M11 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M14 3h7v7m0-7L10 14',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    focus:'M3 4h18v16H3zM7 8h10v8H7z',
    watch:'M7 4v16l13-8z',stop:'M5 5h14v14H5z',
    up:'m5 15 7-7 7 7',down:'m5 9 7 7 7-7',
    volume:'M11 4 6 8H3v8h3l5 4V4zm4 4a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
    mute:'M11 4 6 8H3v8h3l5 4V4zm5 5 6 6m0-6-6 6',
    silent:'M11 4 6 8H3v8h3l5 4V4zm5 8h5',
    lock:'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3'
  };
  const icon=key=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[key]+'"/></svg>';
  function text(el,value){if(el.textContent!==value)el.textContent=value;}
  function command(button,key,label,caption=''){
    button.translate=false;
    button.title=label;
    button.setAttribute('aria-label',label);
    if(!button.firstElementChild||button.dataset.glyph!==key){
      button.innerHTML=icon(key)+'<span></span>';
      button.dataset.glyph=key;
    }
    text(button.lastElementChild,caption);
  }
  function tool(name){
    const button=document.createElement('button');
    button.type='button';button.className=name;collapse.before(button);
    return button;
  }
  const sources=new Map();
  let context=null,sourceSignature='';
  const all=tool('stage-all'),stopAll=tool('stage-stop');
  const narrow=matchMedia('(max-width:899px) and (max-height:650px)');
  const picker=document.createElement('select');
  picker.className='stage-picker';picker.hidden=true;picker.translate=false;
  title.before(picker);
  let page=null;
  picker.onchange=()=>{
    page=grid.children[picker.selectedIndex];
    if(context?.focusedCard)context.focusedCard.controls.focus.click();
    else if(context)sync(context);
    picker.focus({preventScroll:true});
  };
  narrow.addEventListener('change',()=>{if(context)sync(context);});
  function compactView(cards,playing){
    const compact=narrow.matches&&playing;
    const paged=compact&&cards.length>1&&!context.collapsed;
    document.body.dataset.compactVideo=String(compact&&!context.collapsed);
    picker.hidden=!paged;
    title.hidden=paged;
    if(!playing)page=null;
    else if(!cards.includes(page))page=cards.find(card=>card.dataset.watching==='true');
    if(context.focusedCard)page=context.focusedCard;
    if(paged){
      picker.setAttribute('aria-label',t('Choose a stream'));
      cards.forEach((card,index)=>{
        const label=card.streamTitle||card.streamLabel.textContent;
        const entry=picker.options[index]||picker.appendChild(document.createElement('option'));
        text(entry,label+(card.dataset.watching==='true'?'':' · '+t('Watch')));
      });
      picker.options.length=cards.length;
      picker.selectedIndex=cards.indexOf(page);
    }
    for(const card of cards)card.classList.toggle('stage-offpage',paged&&page!==card);
    return compact;
  }
  const badge=document.createElement('span');
  badge.className='stage-badge';
  title.translate=false;
  title.before(badge);
  summary.className='stage-summary';
  summary.translate=false;
  heading.setAttribute('role','group');
  all.onclick=()=>{
    const focus=context?.focusedCard?.querySelector('.visual-focus');
    if(focus){focus.click();focus.focus({preventScroll:true});}
  };
  stopAll.onclick=()=>{
    for(const item of context?.remote.values()||[])if(item.watching&&!item.busy)item.watch.click();
    collapse.focus({preventScroll:true});
  };
  stage.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||window.OchatFullscreen?.active()||!context?.focusedCard||context.collapsed)return;
    event.preventDefault();event.stopPropagation();all.click();
  });

  function prepare(ui,local){
    const {card,expand,popout,focus}=ui;
    card.dataset.local=String(local);
    expand.classList.add('stage-expand');
    popout.classList.add('stage-popout');
    ui.label.translate=false;
    card.controls={expand,popout,focus};
    if(local)return;
    ui.label.className='stage-identity';
    ui.label.innerHTML=icon(card.dataset.kind)+'<strong></strong><small></small>';
  }
  function prepareRemote(item){
    const {card,slider,output}=item;
    const volume=slider.parentElement;
    volume.replaceChildren(slider,output);
    const mute=item.audio||document.createElement('button');
    mute.type='button';mute.className='stage-mute';
    mute.disabled=false;
    item.mute=mute;
    volume.before(mute);
    mute.onclick=()=>{
      if(item.busy)return;
      if(item.volume>0)item.previousVolume=slider.value;
      slider.value=item.volume>0?'0':(item.previousVolume||'100');
      slider.dispatchEvent(new Event('input'));
      slider.dispatchEvent(new Event('change'));
    };
    slider.addEventListener('input',()=>{if(context)paintVolume(item);});
    card.dataset.peer=item.peer;
  }
  function paintVolume(item){
    const {card,slider,mute,volume}=item;
    const sound=context.audioStates.get(item.peer),screen=item.kind==='screen';
    const label=screen?t('Screen volume'):t('Voice volume');
    const status=screen&&!sound?t('No shared audio'):Math.round(volume*100)+'%';
    slider.setAttribute('aria-label',label+' · '+item.name);
    slider.setAttribute('aria-valuetext',Math.round(volume*100)+'%');
    slider.title=label+' · '+status;
    const action=screen?(volume?'Mute stream':'Unmute stream'):(volume?'Mute voice':'Unmute voice');
    command(mute,!volume?'mute':screen&&!sound?'silent':'volume',[t(action),item.name,status].join(' · '));
    mute.setAttribute('aria-pressed',String(!volume));
    card.dataset.sound=String(!!sound);
  }
  function paintRemote(item,peer){
    const {card,label,kind,watch,watching,control}=item;
    const name=item.name=peer?.name||item.name||'';
    const type=t(kind==='screen'?'Screen':'Camera');
    const quality=control.profile?.height?control.profile.height+'p':'';
    const audio=kind==='screen'?t(context.audioStates.get(item.peer)?'With audio':'No audio'):'';
    const caption=[name,type].join(' · ');
    const details=[type,quality,audio].filter(Boolean).join(' · ');
    card.streamTitle=caption;
    text(label.querySelector('strong'),name);
    text(label.querySelector('small'),details);
    label.title=name+' · '+details;
    card.setAttribute('aria-label',label.title);
    const image=card.querySelector('.video-image');
    if(image)image.alt=t('Live shared video')+' · '+name;
    const action=t(watching?'Stop watching':'Watch');
    command(watch,watching?'stop':'watch',action+' · '+caption,action);
    paintVolume(item);
  }
  function paintControls(card,focused){
    if(!card.controls)return;
    const {expand,popout,focus}=card.controls;
    const suffix=' · '+(card.streamTitle||card.streamLabel.textContent);
    const full=document.fullscreenElement===card||card.classList.contains('ochat-fullscreen');
    command(expand,full?'close':'fullscreen',t(full?'Exit fullscreen':'Fullscreen')+suffix);
    command(popout,'popout',t('Pop out')+suffix);
    command(focus,focused?'grid':'focus',t(focused?'Show all streams':'Focus on stream')+suffix);
  }

  function sync(next){
    window.OchatAudience?.sync(next.voice);
    if(next.hidden){reset();return;}
    context=next;
    const {voice,remote,focusedCard,collapsed,background}=next;
    const cards=[...grid.children];
    const watching=[...remote.values()].filter(item=>item.watching);
    const playing=cards.some(card=>card.dataset.watching==='true');
    const mode=collapsed?'collapsed':!playing?'offers':focusedCard?'focus':'grid';
    document.body.dataset.stageMode=mode;
    stage.dataset.mode=mode;
    stage.dataset.single=String(cards.length===1&&!background);
    stage.setAttribute('aria-label',t('Live video and screen sharing'));
    sources.clear();
    for(const item of remote.values())paintRemote(item,voice?.peers.find(peer=>peer.id===item.peer));
    for(const card of cards){
      const peer=card.dataset.peer||voice?.id;
      if(!sources.has(peer))sources.set(peer,new Set());
      sources.get(peer).add(card.dataset.kind);
      paintControls(card,card===focusedCard);
    }
    const signature=[...sources].map(([peer,kinds])=>peer+':'+[...kinds].join(',')).join('|');
    if(signature!==sourceSignature){sourceSignature=signature;window.OchatVoiceRoster?.refreshSources();}
    const selected=focusedCard||(cards.length===1?cards[0]:null);
    const caption=selected?.streamTitle||selected?.streamLabel?.textContent;
    const titleText=caption||[t(playing?'Live streams':'Available streams'),cards.length].join(' · ');
    text(title,background?background+' · '+titleText:titleText);
    title.title=title.textContent;
    if(badge.dataset.kind!==selected?.dataset.kind||!badge.firstChild){
      badge.dataset.kind=selected?.dataset.kind||'grid';
      badge.innerHTML=icon(badge.dataset.kind);
    }
    const compact=compactView(cards,playing);
    all.hidden=compact||!focusedCard||collapsed||cards.length<2;
    command(all,'grid',t('Show all streams'),String(cards.length));
    stopAll.hidden=!collapsed||!watching.length;
    command(stopAll,'stop',t('Stop all streams'),t('Stop watching'));
    const switchView=compact?t(collapsed?'Video':'Chat'):'';
    command(collapse,collapsed?'down':'up',switchView||t(collapsed?'Show video':'Hide video'),switchView);
    const continues=collapsed&&watching.length;
    const hint=t(continues?'Hidden video keeps playing, including its audio.':'Encrypted live video');
    heading.setAttribute('aria-label',hint);
    summary.title=hint;
    if(continues){
      text(summary,t('Watching')+' · '+watching.length);
      collapse.title+=' · '+hint;
    }else if(!summary.firstElementChild){
      summary.innerHTML=icon('lock');
    }
    layout();
  }
  function layout(){
    if(!context||context.collapsed)return;
    const cards=[...grid.children];
    const count=cards.length;
    const width=grid.clientWidth;
    const minimum=cards.some(card=>card.dataset.local==='true')?690:438;
    const columns=!picker.hidden||stage.dataset.mode!=='grid'?1:Math.max(1,Math.min(count,width>=910&&count>4?3:width>=minimum?2:1));
    const active=cards.filter(card=>card.dataset.watching==='true');
    const offers=cards.filter(card=>card.dataset.watching==='false');
    // Let an incomplete row fill the width. Offers only need the space for
    // their identity and Watch action, never a placeholder-sized video.
    for(const group of [active,offers]){
      for(const [index,card] of group.entries()){
        const span=!index&&group.length%columns?columns-group.length%columns+1:1;
        card.style.gridColumn=span>1?'span '+span:'';
      }
    }
    grid.style.setProperty('--stage-columns',columns);
    grid.style.setProperty('--stage-rows',picker.hidden?Math.max(1,Math.ceil(active.length/columns)):1);
  }
  function decorate(person,active){
    const kinds=active&&sources.get(person.dataset.peer);
    let status=person.querySelector('.stage-source');
    if(!kinds){status?.remove();return '';}
    if(!status){
      status=document.createElement('span');status.className='stage-source';status.setAttribute('aria-hidden','true');
      person.label.after(status);
    }
    const kind=kinds.has('screen')?'screen':'camera';
    if(status.dataset.kind!==kind){status.innerHTML=icon(kind);status.dataset.kind=kind;}
    return status.title=[...kinds].map(key=>t(key==='screen'?'Sharing screen':'Camera on')).join(' · ');
  }
  function reset(){
    window.OchatAudience?.reset();
    if(!context)return;
    context=null;sourceSignature='';sources.clear();window.OchatVoiceRoster?.refreshSources();
    delete document.body.dataset.stageMode;delete document.body.dataset.compactVideo;
    page=null;picker.hidden=true;picker.replaceChildren();title.hidden=false;
    title.textContent='';title.removeAttribute('title');summary.replaceChildren();
    stopAll.hidden=all.hidden=true;
  }
  window.addEventListener('ochat-language',()=>{
    for(const node of grid.querySelectorAll('.video-status[data-message]'))text(node,t(node.dataset.message));
    if(context)sync(context);
  });
  document.addEventListener('fullscreenchange',()=>{if(context)sync(context);});
  window.OchatScreenStage={prepare,prepareRemote,sync,reset,layout,decorate};
})();
