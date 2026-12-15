/* The sender alone can inspect subscriptions. A viewer who opens a second
   window or adjusts volume is still one participant. */
(() => {
  // The floating audience toolbar and viewer list are desktop commands.
  if (window.OchatMobile) return;
  const $=id=>document.getElementById(id);
  const local=()=>window.OchatMedia?.getLocalScreen();
  const fr=()=>document.documentElement.lang.startsWith('fr');
  const tr=(a,b)=>fr()?a:b;
  const button=document.createElement('button');
  button.id='share-audience-button';button.type='button';button.hidden=true;
  button.setAttribute('aria-controls','share-audience');button.setAttribute('aria-expanded','false');
  button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><strong></strong><span></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  button.translate=false;
  $('collapse-video').before(button);
  const pane=document.createElement('section');
  pane.id='share-audience';pane.tabIndex=-1;pane.hidden=true;pane.translate=false;
  pane.setAttribute('aria-labelledby','audience-heading');
  pane.innerHTML='<h3 id="audience-heading"></h3><p id="audience-warning" role="status" hidden></p><div class="audience-list" tabindex="0"></div>';
  document.body.append(pane);
  const list=pane.lastElementChild;
  let current=null,serial=0;
  function place(){
    if(pane.hidden)return;
    const rect=button.getBoundingClientRect();
    pane.style.left=Math.max(10,Math.min(innerWidth-pane.offsetWidth-10,rect.right-pane.offsetWidth))+'px';
    const below=rect.bottom+7;
    pane.style.top=Math.max(41,Math.min(innerHeight-12-pane.offsetHeight,below))+'px';
  }
  function close(focus=false){
    pane.hidden=true;button.setAttribute('aria-expanded','false');
    list.replaceChildren();if(focus&&!button.hidden)button.focus({preventScroll:true});
  }
  function createViewer(){
    const row=document.createElement('div'),avatar=document.createElement('span'),text=document.createElement('span');
    avatar.className='audience-avatar';avatar.setAttribute('aria-hidden','true');
    // profileAvatar replaces its contents when a photo or name changes.
    // Keep the presence indicator outside that node.
    avatar.append(document.createElement('span'));
    text.dir='auto';row.append(avatar,text);
    return row;
  }
  function updateViewer(row,id){
    const person=current.people.get(id);
    const name=person?.name||tr('Nom en attente','Name pending')+' '+(current.ids.indexOf(id)+1);
    const avatar=row.firstElementChild,text=row.lastElementChild;
    if(text.title!==name){text.textContent=name;text.title=name;}
    // The global presence pass looks in the selected conversation. This
    // avatar belongs to the sharing room even while another chat is open.
    profileAvatar(avatar.firstElementChild,name,person?.avatar_hash);
    if(person){
      const status=person.online===false||person.availability==='invisible'?'offline':person.availability;
      window.OchatPresence?.paintStatus(avatar,status);
    }
  }
  function updatePeople(){
    // Viewer subscriptions and voice snapshots arrive independently. Retain
    // identity only for IDs still confirmed in this sharing session.
    const peers=new Map((current.voice.peers||[]).map(p=>[p.id,p]));
    const people=new Map();
    for(const id of current.ids){
      const person=peers.get(id)||current.people.get(id);
      if(person)people.set(id,person);
    }
    current.people=people;
  }
  function paint(){
    if(!current)return;
    const count=current.ids.length;
    const label=count===1?tr('spectateur','viewer'):tr('spectateurs','viewers');
    const number=current.loaded?String(count):'…';
    const warning=current.failed?(current.loaded?
      tr('Dernière liste confirmée à ','Last confirmed list at ')+current.confirmed.toLocaleTimeString(fr()?'fr':'en')+tr('. Mise à jour indisponible.','. Update unavailable.'):
      tr('Liste des spectateurs indisponible. Nouvelle tentative en cours.','Viewer list unavailable. Retrying.')):'';
    const accessible=number+' '+label+(warning?' · '+warning:'');
    const notice=$('audience-warning');
    if(notice.textContent!==warning)notice.textContent=warning;
    notice.hidden=!warning;
    button.classList.toggle('audience-stale',!!warning);
    if(button.title!==accessible){
      button.querySelector('strong').textContent=number;
      button.querySelector('span').textContent=label;
      button.title=accessible;
      button.setAttribute('aria-label',button.title);
    }
    if(pane.hidden)return;
    const heading=tr('Spectateurs du partage','Screen viewers')+' · '+number;
    if($('audience-heading').textContent!==heading)$('audience-heading').textContent=heading;
    if(count){
      syncKeyed(list,current.ids,id=>id,createViewer,updateViewer);
    }else{
      const message=current.failed?'':current.loaded?tr('Personne ne regarde pour le moment.','No one is watching yet.'):tr('Mise à jour…','Updating…');
      if(!list.querySelector('p'))list.replaceChildren(document.createElement('p'));
      if(list.firstElementChild.textContent!==message)list.firstElementChild.textContent=message;
    }
    place();
  }
  function open(){
    if(!current)return;
    button.setAttribute('aria-expanded','true');pane.hidden=false;paint();pane.focus({preventScroll:true});
  }
  button.onclick=()=>pane.hidden?open():close(true);
  document.addEventListener('pointerdown',e=>{if(!pane.hidden&&!pane.contains(e.target)&&!button.contains(e.target))close();},true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!pane.hidden){e.preventDefault();e.stopPropagation();close(true);}},true);
  document.addEventListener('focusin',e=>{if(!pane.hidden&&!pane.contains(e.target)&&e.target!==button)close();});
  window.addEventListener('resize',place);
  function reset(){
    if(!current)return;
    const session=current.session;current=null;serial++;
    button.hidden=true;close();
    invoke('end_share_toolbar',{session}).catch(()=>{});
  }
  async function refresh(){
    const s=current;
    if(!s||!unlocked)return;
    if(s.pending){s.dirty=true;return;}
    s.pending=true;s.last=Date.now();
    const id=++serial;
    const floating=!document.hasFocus()||document.hidden;
    try{
      const capture=local();
      const request=capture?.request||capture?.gallery?.request||null;
      const data=await invoke('screen_audience',{room:s.room,session:s.session,request,french:fr(),floating});
      if(!unlocked||current!==s||id!==serial)return;
      if(!Array.isArray(data?.ids))throw Error('Missing audience');
      s.failed=false;s.confirmed=new Date();
      s.ids=[...new Set(data.ids)];s.loaded=true;updatePeople();paint();
      if(floating&&!s.warned&&(data.available===false||data.protected===false)){
        s.warned=true;
        toast(data.available===false?
          tr('Mini-barre indisponible. Arrêtez le partage depuis Ochat.','Toolbar unavailable. Stop sharing in Ochat.'):
          tr('La mini-barre peut apparaître dans le partage.','The toolbar may be visible in your share.'),'warning');
      }
    }catch{
      // Only a successful empty response (or session reset) means everyone left.
      // Retry on the next voice update without blanking the last confirmed list.
      if(current===s&&unlocked){s.failed=true;paint();}
    }
    finally{s.pending=false;if(s.dirty&&current===s){s.dirty=false;refresh();}}
  }
  function roster(voice){
    return (voice.peers||[]).filter(p=>p.voice).map(p=>[p.id,p.voice_channel,p.voice_session].join('/')).sort().join(',');
  }
  function sync(voice){
    const c=local();
    if(!unlocked||!voice?.voice||!c?.control||c.stopped){reset();return;}
    const session=c.control.session;
    if(current?.session!==session){
      const previous=current;
      current={session,room:c.room,voice,ids:[],people:new Map(),roster:roster(voice),loaded:false,sound:c.audioActive};
      if(previous?.room!==c.room)close();
      button.hidden=false;paint();refresh();return;
    }
    let changed=false;
    if(current.voice!==voice){
      const next=roster(voice);
      changed=current.roster!==next;
      current.roster=next;current.voice=voice;
      updatePeople();
      if(!pane.hidden)paint();
    }
    if(changed||current.sound!==c.audioActive||Date.now()-current.last>4500){
      current.sound=c.audioActive;refresh();
    }
  }
  function event(value){
    const capture=local();
    if(!current||value.session!==current.session||!capture||capture.control?.session!==current.session)return;
    if(value.type==='screen_viewers_changed'){refresh();return;}
    if(value.action==='stop'){window.OchatMedia.stop('screen',capture);return;}
    if(value.action==='viewers'){open();return;}
    if(value.action==='audio'&&capture.audio&&!capture.audio.disabled)capture.audio.click();
  }
  for(const name of ['focus','blur','ochat-language'])window.addEventListener(name,()=>{if(current)refresh();});
  document.addEventListener('visibilitychange',refresh);
  window.OchatAudience={sync,event,reset};
})();
