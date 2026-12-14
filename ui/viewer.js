(() => {
  const tauri=window.__TAURI__,surface=document.getElementById('viewer-surface'),status=document.getElementById('viewer-status');
  const messages={
    'Fullscreen':'Plein écran','Always on top':'Toujours au premier plan',
    'Selected live video':'Vidéo sélectionnée','Live shared video':'Vidéo partagée en direct',
    'Waiting for the next frame…':'En attente de la prochaine image…','Encrypted live video':'Vidéo chiffrée en direct',
    'Waiting for video…':'En attente de la vidéo…','Resuming video…':'Reprise de la vidéo…',
    'Could not display this frame.':'Image illisible.','Video paused or sharing ended.':'Vidéo en pause ou partage terminé.',
    'Sharing ended.':'Partage terminé.','Close this window and open the viewer again from the call.':'Fermez cette fenêtre et rouvrez la visionneuse depuis l’appel.',
    'Fullscreen is unavailable. You can resize this window instead.':'Plein écran indisponible. Vous pouvez redimensionner cette fenêtre.',
    'Could not exit fullscreen. Try the window controls.':'Impossible de quitter le plein écran. Utilisez les commandes de la fenêtre.',
    'Could not change the window position preference.':'Impossible de modifier la position de la fenêtre.',
    'VP8 decoding is unavailable. Ask the sender to use Compatibility mode.':'Le décodage VP8 est indisponible. Demandez à la personne qui diffuse d’activer le mode de compatibilité.'
  };
  let french=navigator.language.startsWith('fr');
  const t=message=>french?messages[message]||message:message;
  let target=null,lastFrame=null,closed=false,watchdog;
  const setStatus=message=>{if(status.textContent!==t(message))status.textContent=t(message);};
  const renderer=window.OchatVideoRenderer.create(surface,{
    translate:t,
    presented(){if(!closed){lastFrame=performance.now();setStatus('Encrypted live video');}},
    unreadable(){if(!closed)setStatus('Could not display this frame.');},
    requestKeyframe(event){
      if(target)tauri.core.invoke('request_visual_keyframe',{room:target.room,peer:target.peer,control:event.control}).catch(()=>{});
    }
  });
  function localize(){
    document.documentElement.lang=french?'fr':'en';
    document.getElementById('viewer-fullscreen').textContent=t('Fullscreen');
    const pin=document.getElementById('viewer-pin-label');
    if(pin)pin.textContent=t('Always on top');
    surface.setAttribute('aria-label',t('Selected live video'));
    const image=surface.querySelector('img');
    if(image)image.alt=t('Live shared video');
  }
  localize();
  function configure(value){
    const changed=!target || target.token!==value.token || target.room!==value.room ||
      target.peer!==value.peer || target.session!==value.session || target.kind!==value.kind || target.media!==value.media;
    target=value;
    french=value.french??french;
    localize();
    document.getElementById('viewer-title').textContent=value.title;
    document.documentElement.dataset.theme=value.theme;
    if(changed){
      renderer.clear();
      setStatus('Waiting for the next frame…');
      lastFrame=performance.now();
    }
  }
  async function boot(){
    const channel=new tauri.core.Channel();
    channel.onmessage=event=>{
      if(closed)return;
      if(event.kind==='status'){configure(event.payload);return;}
      const payload=event.payload;
      if(event.kind!=='frame' || !target || payload?.token!==target.token || !payload.packet)return;
      renderer.packet(payload.packet);
    };
    const initial=await tauri.core.invoke('visual_viewer_status',{channel});
    if(closed)return;
    if(!target)configure(initial);
    document.getElementById('viewer-fullscreen').onclick=()=>window.OchatFullscreen.toggle(surface).catch(()=>{setStatus('Fullscreen is unavailable. You can resize this window instead.');});
    window.addEventListener('ochat-fullscreen-error',()=>{setStatus('Could not exit fullscreen. Try the window controls.');});
    document.getElementById('viewer-on-top').onchange=async event=>{
      try{await tauri.window.getCurrentWindow().setAlwaysOnTop(event.target.checked);}
      catch{event.target.checked=!event.target.checked;setStatus('Could not change the window position preference.');}
    };
    watchdog=setInterval(()=>{
      if(lastFrame!==null && performance.now()-lastFrame>3000){
        renderer.clear('Video paused or sharing ended.');
        lastFrame=null;setStatus('Waiting for video…');
      }
    },1000);
  }
  window.addEventListener('beforeunload',()=>{
    closed=true;clearInterval(watchdog);renderer.dispose();target=null;
  });
  boot().catch(()=>{
    if(closed)return;
    closed=true;target=null;
    renderer.clear('Sharing ended.');
    setStatus('Close this window and open the viewer again from the call.');
  });
})();
