/* One set of profile buttons follows the selected channel between chat and
   the full voice view. Inspecting a channel never opens the microphone. */
(() => {
  const $ = id => document.getElementById(id);
  const t = label => window.OchatI18n?.t(label) ?? label;
  Object.assign(window.OchatFR ||= {}, {
    'Microphone devices and levels':'Périphériques et niveaux du micro',
    'Output devices and levels':'Périphériques et niveaux de sortie',
    'Active voice session':'Session vocale active','Voice session duration':'Durée de la session vocale',
    'End your call before testing':'Terminez l’appel avant de tester le micro',
    'Start a local microphone test':'Démarrer un test local du micro',
    'Processed microphone level':'Niveau du micro après traitement',
    'Show voice participants':'Afficher les participants du salon vocal',
    'Hide voice participants':'Masquer les participants du salon vocal',
    'Search participants':'Rechercher un participant', 'Find…':'Chercher…',
    'Participants':'Participants',
    'No matching participants':'Aucun participant trouvé',
    'Nobody in voice.':'Personne dans le salon vocal.',
    'Close voice preview':'Fermer l’aperçu du salon vocal',
    'Open voice view':'Agrandir le salon vocal',
    'Use the arrow keys to browse participants.':'Parcourez les participants avec les flèches du clavier.',
    'Speaking':'En train de parler', 'Silent':'Ne parle pas',
    'Microphone muted. Deafened':'Micro et son coupés'
  });

  const icon = path => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+path+'"/></svg>';
  const peopleIcon = icon('M14 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4a3.5 3.5 0 0 1 0 7m1 3a5 5 0 0 1 5 5v1');
  const soundIcon = icon('M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4');
  const fold = value => value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  const setText = (node,value) => {if(node.textContent!==value)node.textContent=value;};
  function label(button,value){
    button.title=value;
    button.setAttribute('aria-label',value);
  }
  let panel, view, back, grid, search, toggle, preview, current, data, expanded;
  let focusPeer, visible = [];

  function init() {
    view=$('voice-channel-view');
    grid=$('voice-channel-participants');
    back=view.querySelector('button');
    $('voice-channel-title').hidden=true;
    panel=document.createElement('section');
    panel.id='voice-roster-panel';
    panel.hidden=true;
    panel.setAttribute('aria-labelledby','roster-name');
    panel.innerHTML=`
      <div class="roster-head">
        <button id="roster-toggle" type="button" aria-controls="voice-channel-participants">
          ${peopleIcon}<span id="roster-name" translate="no"></span><span id="roster-size"></span>
          ${icon('m6 9 6 6 6-6')}
        </button>
        <span id="roster-speakers" role="group" tabindex="0" translate="no">${soundIcon}<span></span><b></b></span>
        <input id="roster-search" type="search" autocomplete="off" spellcheck="false">
        <button id="roster-join" type="button"></button>
        <button id="roster-expand" type="button">${icon('M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6')}</button>
        <button id="roster-close" type="button">${icon('m6 6 12 12M6 18 18 6')}</button>
      </div>
      <p id="roster-empty" role="status"></p>`;
    view.before(panel);
    const speakers=$('roster-speakers'),names=document.createElement('div');
    names.id='speaker-names';names.translate=false;names.hidden=true;names.setAttribute('aria-hidden','true');
    panel.append(names);
    const showNames=()=>{names.hidden=!speakers.title;};
    speakers.addEventListener('focus',showNames);
    speakers.addEventListener('mouseenter',showNames);
    speakers.addEventListener('blur',()=>names.hidden=true);
    speakers.addEventListener('mouseleave',()=>names.hidden=document.activeElement!==speakers);
    speakers.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!names.hidden){names.hidden=true;event.stopPropagation();event.preventDefault();}
    });
    window.OchatMedia?.observeLayout?.(panel);
    window.OchatMedia?.observeLayout?.(view);
    toggle=$('roster-toggle');
    search=$('roster-search');
    back.className='roster-back';
    panel.firstElementChild.prepend(back);
    panel.append(grid);
    grid.className='roster-scroll';
    grid.setAttribute('role','group');
    grid.setAttribute('aria-labelledby','roster-name');
    toggle.onclick=() => {
      if(preview){dismiss();return;}
      expanded=!expanded;
      render();
    };
    $('roster-close').onclick=dismiss;
    $('roster-join').onclick=() => current.main.click();
    $('roster-expand').onclick=() => {current.main.click();back.focus();};
    search.oninput=filter;
    panel.addEventListener('keydown',onKey);
    grid.addEventListener('focusin',event=>{
      const row=event.target.closest('.channel-person');
      if(!row)return;
      focusPeer=row.dataset.peer;
      for(const person of visible)person.tabIndex=person===row?0:-1;
    });
  }

  function dismiss() {
    const trigger=current.rosterButton;
    preview=null;
    render();
    (trigger.getClientRects().length?trigger:$('navigation-toggle')).focus({preventScroll:true});
  }
  function inspect(row) {
    if(innerWidth<900)closePanel('navigation-dialog',false);
    if(row===current && preview){dismiss();return;}
    preview=row===data.active?null:row;
    if(!preview)expanded=true;
    render();
    (visible.find(p=>p.tabIndex===0)||$('roster-join')).focus({preventScroll:true});
  }

  // Keep the full set of profile buttons in the existing panel. The shortcut
  // shows at most two names, independent of filters or scrolling in that panel.
  function syncGlance(row) {
    const count=row.people.childElementCount;
    if(!count || row===data.active) {
      row.glance?.remove();
      row.glance=null;
      row.rosterButton.removeAttribute('aria-description');
      return;
    }
    if(!row.glance) {
      const shortcut=document.createElement('button');
      shortcut.type='button';
      shortcut.className='channel-glance';
      shortcut.translate=false;
      shortcut.tabIndex=-1; // The adjacent counter is the keyboard entry to the same action.
      shortcut.setAttribute('aria-controls','voice-roster-panel');
      shortcut.innerHTML='<span class="glance-avatars" aria-hidden="true"></span><span class="glance-names"></span><span class="glance-more"></span>';
      shortcut.onclick=()=>inspect(row);
      row.append(shortcut);
      row.glance=shortcut;
    }
    const [avatars,names,extra]=row.glance.children;
    const people=[];
    for(let i=0;i<Math.min(2,count);i++) {
      const person=row.people.children[i];
      const name=person.label.textContent;
      people.push(name);
      let avatar=avatars.children[i];
      if(!avatar) {
        avatar=document.createElement('span');
        avatar.className='avatar';
        avatars.append(avatar);
      }
      profileAvatar(avatar,name,person.avatar.dataset.avatarHash);
      avatar.dataset.speaking=person.dataset.voiceSpeaking;
    }
    while(avatars.childElementCount>people.length)avatars.lastChild.remove();
    setText(names,people.join(', '));
    setText(extra,count>people.length?'+'+(count-people.length):'');
    const description=people.join(', ')+(extra.textContent?' '+extra.textContent:'');
    const trigger=row.rosterButton;
    trigger.setAttribute('aria-description',description);
    label(row.glance,trigger.title+' · '+description);
    row.glance.setAttribute('aria-expanded',trigger.getAttribute('aria-expanded'));
  }

  // The number and waveform occupy the same space regardless of the group size.
  function syncCounter(row) {
    if(!row.rosterButton){
      const button=document.createElement('button');
      button.type='button';
      button.className='channel-roster-button';
      button.setAttribute('aria-controls','voice-roster-panel');
      button.innerHTML=peopleIcon+soundIcon+'<span></span>';
      button.onclick=()=>inspect(row);
      row.edit.before(button);
      row.rosterButton=button;
    }
    const button=row.rosterButton;
    const count=String(row.people.childElementCount);
    setText(button.lastElementChild,count);
    button.classList.toggle('has-speaker',!!row.people.querySelector('[data-voice-speaking=true]'));
    const open=row===current && !grid.hidden;
    button.setAttribute('aria-expanded',String(open));
    label(button,[t(preview===row?'Close voice preview':'Show voice participants'),row.label.textContent,count].join(' · '));
    syncGlance(row);
  }

  function filter() {
    const needle=fold(search.value.trim());
    visible=[];
    for(const person of current.people.children){
      const found=!needle||fold(person.label.title+' '+person.label.textContent).includes(needle);
      person.hidden=!found;
      if(found)visible.push(person);
    }
    const first=visible.find(person=>person.dataset.peer===focusPeer)||visible[0];
    for(const person of visible)person.tabIndex=person===first?0:-1;
    const empty=$('roster-empty');
    empty.hidden=grid.hidden||!!visible.length;
    setText(empty,t(needle?'No matching participants':'Nobody in voice.'));
    const total=current.people.childElementCount;
    setText($('roster-size'),needle?visible.length+'/'+total:String(total));
  }

  function onKey(event) {
    if(event.ctrlKey||event.metaKey||event.altKey)return;
    const key=event.key;
    if(key==='Escape'){
      event.preventDefault();
      event.stopPropagation();
      if(search.value){search.value='';filter();search.focus();}
      else if(preview)dismiss();
      else if(data.full)back.click();
      else{expanded=false;render();toggle.focus();}
      return;
    }
    if(!visible.length)return;
    if(event.target===search && key==='ArrowDown'){
      event.preventDefault();visible[0].focus();return;
    }
    const index=visible.indexOf(event.target);
    if(index<0||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(key))return;
    const columns=getComputedStyle(current.people).gridTemplateColumns.split(' ').length;
    const destination={ArrowLeft:index-1, ArrowRight:index+1, ArrowUp:index-columns,
      ArrowDown:index+columns, Home:0, End:visible.length-1}[key];
    event.preventDefault();
    visible[Math.max(0,Math.min(destination,visible.length-1))].focus();
  }

  function attach(row) {
    if(current===row)return;
    // Keep the original keyed nodes. Their click handlers, badges and profile
    // anchors survive changes in speaking state and mode.
    if(current)current.append(current.people);
    current=row;
    search.value='';
    focusPeer=null;
    visible=[];
    if(row)grid.append(row.people);
    grid.scrollTop=0;
  }
  function describe(person) {
    const source=window.OchatScreenStage?.decorate(person,current===data.active);
    const speaking=person.dataset.voiceSpeaking==='true';
    const description=[person.label.title,speaking?t('Speaking'):null,source,person.voiceLatency].filter(Boolean).join(' · ');
    person.title=description;
    person.setAttribute('aria-label',description);
  }
  function refreshSources(){
    if(current)for(const person of current.people.children)describe(person);
  }
  function render() {
    const {rows,active,full,self}=data;
    attach(preview||active);
    const open=!!preview||full||expanded;
    grid.hidden=!open;
    for(const row of rows)syncCounter(row);
    panel.hidden=!current;
    if(!current)return;
    if(full && panel.parentElement!==view)view.append(panel);
    if(!full && panel.parentElement===view)view.before(panel);
    const count=current.people.childElementCount;
    const name=current.label.textContent;
    grid.setAttribute('aria-description',t('Use the arrow keys to browse participants.'));
    panel.classList.toggle('roster-preview',!!preview);
    setText($('roster-name'),full&&!preview?t('Participants'):name);
    toggle.disabled=full&&!preview;
    toggle.setAttribute('aria-expanded',String(open));
    label(toggle,t(preview?'Close voice preview':full?'Participants':open?'Hide voice participants':'Show voice participants')+' · '+name+' · '+count);
    const join=$('roster-join');
    join.hidden=!preview;
    join.disabled=current.main.disabled;
    setText(join,t('Join voice'));
    $('roster-close').hidden=!preview;
    label($('roster-close'),t('Close voice preview'));
    $('roster-expand').hidden=!!preview||full;
    label($('roster-expand'),t('Open voice view'));
    back.hidden=!full||!!preview;
    search.hidden=!open||(count<9&&!search.value&&document.activeElement!==search);
    search.placeholder=t('Find…');
    search.setAttribute('aria-label',t('Search participants'));
    const speakers=[];
    for(const person of current.people.children){
      if(person.dataset.peer===self)setText(person.label,t('You'));
      const speaking=person.dataset.voiceSpeaking==='true';
      if(speaking)speakers.push(person.label.textContent);
      describe(person);
    }
    const activity=$('roster-speakers');
    activity.hidden=!speakers.length;
    activity.title=speakers.length?t('Speaking')+' · '+speakers.join(', '):'';
    activity.setAttribute('aria-label',activity.title);
    setText($('speaker-names'),activity.title);
    if(!speakers.length)$('speaker-names').hidden=true;
    const speakerText=activity.querySelector('span');
    if(activity.summaryTitle!==activity.title||activity.summaryWidth!==innerWidth){
      activity.summaryTitle=activity.title;activity.summaryWidth=innerWidth;
      setText(speakerText,speakers.slice(0,2).join(', '));
      setText(activity.lastElementChild,speakers.length>2?'+'+(speakers.length-2):'');
      if(speakers.length>1&&speakerText.scrollWidth>speakerText.clientWidth){
        setText(speakerText,speakers[0]);
        setText(activity.lastElementChild,'+'+(speakers.length-1));
      }
    }
    filter();
  }

  function sync(snapshot,entries,full) {
    if(!panel)init();
    if(data?.room!==snapshot.room.id)reset();
    const rows=snapshot.channels.filter(channel=>channel.kind==='voice').map(channel=>entries.get(channel.id));
    const active=snapshot.voice?entries.get(snapshot.voice_channel):null;
    if(data?.active!==active||data?.full!==full||!rows.includes(preview))preview=null;
    if(data?.active!==active)expanded=innerHeight>=650 && document.body.dataset.visualActive!=='true';
    data={room:snapshot.room.id,self:snapshot.id,rows,active,full};
    render();
  }

  function reset() {
    if(!panel)return;
    attach(null);
    data=preview=null;
    panel.hidden=true;
    for(const id of ['roster-name','roster-size','voice-channel-title'])$(id).textContent='';
    $('roster-speakers').querySelector('span').textContent='';
    $('roster-speakers').lastElementChild.textContent='';
    $('speaker-names').hidden=true;$('speaker-names').textContent='';
    $('roster-speakers').removeAttribute('aria-label');
    $('roster-speakers').summaryTitle=null;
    $('roster-speakers').title='';
    toggle.removeAttribute('title');
    toggle.removeAttribute('aria-label');
  }
  window.addEventListener('ochat-language',()=>{if(data)render();});
  window.OchatVoiceRoster={sync,reset,refreshSources};
})();
