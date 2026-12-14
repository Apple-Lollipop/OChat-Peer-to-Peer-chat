/* No access to chat history, names, source titles, or the general event bus. */
(() => {
  const {invoke}=window.__TAURI__.core;
  const $=id=>document.getElementById(id);
  let live, pending=false, timer, collapse, stopFailure;
  const notice=$('toolbar-status');
  function warn(ended=false){
    const french=live?.french??document.documentElement.lang.startsWith('fr');
    const message=ended?(french?'Partage terminé':'Sharing ended'):
      stopFailure?(french?'Arrêt non confirmé. Arrêtez dans Ochat.':'Stop not confirmed. Stop in Ochat.'):
      french?'État inconnu. Vérifiez dans Ochat.':'Status unavailable. Check Ochat.';
    if(notice.textContent!==message)notice.textContent=message;
    notice.hidden=false;
    $('stop').hidden=!live;
  }
  async function act(action){
    if(!live||(!notice.hidden&&action!=='stop'))return;
    const session=live.session;
    try{
      // The native handler rejects a stop for any other session, even during a read failure.
      await invoke('share_toolbar_action',{session,action});
      if(action==='stop'&&live?.session===session){stopFailure=null;refresh();}
    }catch{
      if(live?.session!==session)return;
      if(action==='stop'){stopFailure=session;warn();}
      else refresh();
    }
  }
  function update(data){
    live=data;
    if(!live){stopFailure=null;warn(true);return;}
    if(stopFailure===live.session){warn();return;}
    stopFailure=null;
    notice.hidden=true;
    $('stop').hidden=false;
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
    catch{warn();}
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
  document.documentElement.lang=navigator.language.startsWith('fr')?'fr':'en';
  warn();refresh();compact();
})();
