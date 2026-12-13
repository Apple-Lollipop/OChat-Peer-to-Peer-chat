/* No access to chat history, names, source titles, or the general event bus. */
(() => {
  const {invoke}=window.__TAURI__.core;
  const $=id=>document.getElementById(id);
  let live, pending=false, timer, collapse;
  const act=action=>live&&invoke('share_toolbar_action',{session:live.session,action}).catch(()=>refresh());
  function update(data){
    live=data;
    if(!live)return;
    const {seconds,count,audio,audioAvailable,french,protected:protectedWindow}=live;
    document.documentElement.lang=french?'fr':'en';
    $('open').querySelector('time').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    $('viewers').querySelector('span').textContent=count>99?'99+':count;
    $('stop').querySelector('span').textContent=french?'Arrêter':'Stop';
    $('audio').disabled=!audioAvailable;
    $('audio').setAttribute('aria-pressed',String(audio));
    for(const [id,fr,en] of [
      ['open','Partage en direct · Ouvrir Ochat','Live screen sharing · Open Ochat'],
      ['viewers','Spectateurs du partage','Screen viewers'],
      ['audio',audio?'Couper le son des applications':'Partager le son des applications',audio?'Stop app audio':'Share app audio'],
      ['stop','Arrêter le partage','Stop sharing']
    ]){
      $(id).title=french?fr:en;
      $(id).setAttribute('aria-label',$(id).title+(id==='viewers'?' · '+count:''));
    }
    $('open').classList.toggle('visible-in-share',protectedWindow===false);
    if(protectedWindow===false){
      $('open').title+=french?' · Barre potentiellement visible':' · Toolbar may be visible';
      $('open').setAttribute('aria-label',$('open').title);
    }
  }
  async function refresh(){
    if(pending)return;
    pending=true;clearTimeout(timer);
    try{update(await invoke('share_toolbar_status'));}
    catch{live=null;}
    finally{pending=false;if(!document.hidden)timer=setTimeout(refresh,850);}
  }
  for(const button of document.querySelectorAll('button'))button.onclick=()=>act(button.id);
  const expand=()=>{clearTimeout(collapse);if(innerWidth<270)act('expand');};
  function compact(){clearTimeout(collapse);collapse=setTimeout(()=>{if(!document.body.matches(':hover')&&!document.querySelector(':focus-visible'))act('compact');},1450);}
  document.addEventListener('visibilitychange',()=>{refresh();compact();});
  document.addEventListener('focusin',expand);
  document.addEventListener('focusout',compact);
  document.body.addEventListener('pointerenter',expand);
  document.body.addEventListener('pointerleave',compact);
  refresh();compact();
})();
