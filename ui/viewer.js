(() => {
  const tauri=window.__TAURI__,surface=document.getElementById('viewer-surface'),status=document.getElementById('viewer-status');
  const renderer=window.OchatVideoRenderer.create(surface,{requestKeyframe:event=>{
    if(target)tauri.core.invoke('request_visual_keyframe',{room:target.room,peer:target.peer,control:event.control}).catch(()=>{});
  }});
  let target=null,lastFrame=null,closed=false,watchdog;
  const setStatus=message=>{if(status.textContent!==message)status.textContent=message;};
  function configure(value){
    const changed=!target || target.token!==value.token || target.room!==value.room ||
      target.peer!==value.peer || target.session!==value.session || target.kind!==value.kind || target.media!==value.media;
    target=value;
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
      lastFrame=performance.now();
      setStatus('Encrypted live video');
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
