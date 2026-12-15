/* One live list per space. A compact drawer can browse the other list
   without switching the active conversation or reading its messages. */
(() => {
  Object.assign(window.OchatFR,{
    'Conversation spaces':'Espaces de discussion','Groups':'Groupes','Contacts':'Contacts',
    'Friends and direct messages':'Amis et messages privés','Unread direct messages':'Messages privés non lus',
    'View contacts and friend requests':'Voir les contacts et les demandes d’amis',
    'No direct messages yet':'Aucun message privé pour le moment',
    'Choose a friend to start a conversation.':'Choisissez un ami pour démarrer une conversation.',
    'No groups yet':'Aucun groupe pour le moment',
    'Create a group':'Créer un groupe','Join a group':'Rejoindre un groupe',
    'Create a group or enter an invitation to join one.':'Créez un groupe ou utilisez une invitation pour en rejoindre un.',
    'Choose a group to view its channels.':'Choisissez un groupe pour voir ses salons.',
    'Invite one person':'Inviter une personne'
  });
  const $=id=>document.getElementById(id);
  const body=document.body,nav=$('navigation-dialog'),list=$('navigation-rooms');
  const people=$('friends-button'),groups=el('button','','Groups');
  const t=value=>window.OchatI18n?.t(value) ?? value;
  const tabs=el('nav','spaces-tabs');
  tabs.setAttribute('aria-label','Conversation spaces');
  groups.id='spaces-groups';groups.type='button';
  groups.setAttribute('aria-controls','room-conversation-tabs');
  people.title='Friends and direct messages';
  people.setAttribute('aria-controls','navigation-friends private-conversation-tabs');
  groups.append(el('span','spaces-count'));
  tabs.append(groups,people);
  nav.querySelector('.panel-heading').after(tabs);

  const directory=el('button','','Contacts');
  directory.id='spaces-directory';directory.type='button';
  directory.title='View contacts and friend requests';
  directory.setAttribute('aria-controls','navigation-friends');
  directory.append(el('span','spaces-count'));
  const directHeading=el('div','spaces-direct-heading');
  directHeading.append(el('span','','Direct messages'));
  const invite=el('button','','+');
  invite.id='spaces-direct-add';invite.type='button';invite.title='Invite one person';
  invite.setAttribute('aria-label',invite.title);
  invite.onclick=()=>$('new-direct-chat').click();
  directHeading.append(invite);
  const emptyDirect=el('div','spaces-empty');
  emptyDirect.id='spaces-empty-direct';
  emptyDirect.append(el('strong','','No direct messages yet'),el('p','','Choose a friend to start a conversation.'));
  const emptyGroups=el('div','spaces-empty');
  emptyGroups.id='spaces-empty-groups';
  const welcome=el('section','spaces-welcome');
  welcome.id='spaces-welcome';welcome.hidden=true;
  welcome.append(el('h1','','Groups'),el('p','','Create a group or enter an invitation to join one.'));
  emptyGroups.append(el('strong','','No groups yet'));
  for(const node of [welcome,emptyGroups]){
    const create=el('button','primary','Create a group'),join=el('button','secondary','Join a group');
    create.type=join.type='button';
    create.onclick=()=>$('new-room').click();join.onclick=()=>$('join-button').click();
    const actions=el('div','spaces-actions');actions.append(create,join);node.append(actions);
  }
  list.append(directory,directHeading,emptyDirect,emptyGroups,welcome);
  const prompt=el('p','spaces-prompt','Choose a group to view its channels.');
  list.append(prompt);

  let lastGroup=null,lastDirect=null,preview=null;
  const scroll={groups:0,friends:0};
  const compact=()=>innerWidth<900 && nav.open;
  const available=room=>!conversationLayout.preferences?.[room.id]?.archived;
  // Only live peers from this group count. Neither the saved member list nor a
  // friend's presence in another room is evidence of a current connection here.
  function groupPresence(room){
    const entry=$('conversation-tab-'+room.id)?.closest('.room-conversation');
    if(!entry)return;
    const snapshot=snapshotFor(room.id);
    const live=!!snapshot && snapshot.connected!==false;
    const people=live?(snapshot.peers||[]).filter(p=>
      p.id!==snapshot.id && p.online!==false && p.availability!=='invisible' && p.availability!=='offline'
    ).map(({id,name,avatar_hash})=>({id,name,avatar_hash})):[];
    const fr=document.documentElement.lang.startsWith('fr');
    const key=JSON.stringify([live,fr,people]);
    if(entry._presenceKey===key)return;
    entry._presenceKey=key;
    people.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
    let panel=entry.querySelector('.group-presence');
    if(!people.length){
      const empty=el('span','group-presence group-presence-empty',live?
        (fr?'Aucun autre membre en ligne':'No other members online'):
        (fr?'Présence indisponible':'Presence unavailable'));
      empty.translate=false;
      entry._tab.setAttribute('aria-description',empty.textContent);
      if(panel)panel.replaceWith(empty);else entry.append(empty);
      return;
    }
    if(!panel?.matches('details')){
      const details=el('details','group-presence');
      details.translate=false;
      const summary=el('summary','group-presence-summary');
      summary.append(el('strong',''),el('span',''));
      details.append(summary,el('ul','group-presence-people'));
      details.addEventListener('toggle',()=>renderPeople(details));
      details.addEventListener('keydown',event=>{
        if(event.key==='Escape' && details.open){
          event.preventDefault();event.stopPropagation();details.open=false;
          summary.focus({preventScroll:true});
        }
      });
      if(panel)panel.replaceWith(details);else entry.append(details);
      panel=details;
    }
    const summary=panel.firstElementChild;
    const count=people.length;
    const names=people.slice(0,2).map(p=>p.name).join(', ');
    const label=fr?count+(count===1?' autre membre en ligne':' autres membres en ligne'):
      count+(count===1?' other member online':' other members online');
    summary.title=label;
    summary.setAttribute('aria-label',label+' · '+names);
    entry._tab.setAttribute('aria-description',summary.getAttribute('aria-label'));
    summary.firstElementChild.textContent=String(count);
    panel._caption=names+(count>2?' +'+(count-2):'');
    panel._people=people;
    renderPeople(panel);
  }
  function renderPeople(panel){
    const caption=panel.firstElementChild.lastElementChild;
    caption.dir='auto';
    caption.textContent=panel.open?(document.documentElement.lang.startsWith('fr')?'en ligne':'online'):panel._caption;
    const list=panel.lastElementChild;
    if(!panel.isConnected||!panel.open){list.replaceChildren();return;}
    list.replaceChildren(...panel._people.map(person=>{
      const row=el('li',''),avatar=el('span','avatar'),name=el('span','',person.name);
      avatar.setAttribute('aria-hidden','true');
      profileAvatar(avatar,person.name,person.avatar_hash);
      name.dir='auto';name.title=person.name;
      row.append(avatar,name);return row;
    }));
  }
  const activeSpace=()=>{
    if(body.dataset.navigationSection==='friends')return 'friends';
    if(body.dataset.navigationSection==='groups')return 'groups';
    return conversationContext(selectedRoom).direct?'friends':'groups';
  };
  function remember(id){
    if(!id)return;
    if(conversationContext(id).direct)lastDirect=id;
    else lastGroup=id;
  }
  function badge(button,count){
    const chip=button.querySelector('.spaces-count');
    chip.hidden=!count;
    const label=count>99?'99+':count?String(count):'';
    if(chip.textContent!==label)chip.textContent=label;
    button.classList.toggle('has-count',!!count);
    button.classList.toggle('has-large-count',count>99);
  }
  function sync(rooms=allRooms()){
    if(!unlocked)return;
    if(!compact())preview=null;
    const active=activeSpace(),space=preview || active;
    const changed=space!==body.dataset.space;
    if(changed){
      if(body.dataset.space)scroll[body.dataset.space]=list.scrollTop;
      body.dataset.space=space;
    }
    const home=$('home-content');
    if(home && welcome.parentElement!==home)home.append(welcome);
    welcome.hidden=body.dataset.navigationSection!=='groups';
    const requests=friends.filter(friend=>friend.status==='incoming').length;
    let groupUnread=0,privateUnread=0,hasGroups=false,hasDirect=false;
    for(const room of rooms){
      if(!available(room))continue;
      const count=unread.get(room.id) || 0;
      if(room.capacity===2){privateUnread+=count;hasDirect=true;}
      else {groupUnread+=count;hasGroups=true;groupPresence(room);}
    }
    const total=privateUnread+requests;
    const label=total?'Friends ('+total+')':'Friends';
    if(people.textContent!==t(label))people.textContent=label;
    people.setAttribute('aria-description',t('Unread direct messages')+' '+privateUnread+' · '+t('Pending requests')+' '+requests);
    badge(groups,groupUnread);badge(directory,requests);
    people.setAttribute('aria-pressed',String(space==='friends'));
    groups.setAttribute('aria-pressed',String(space==='groups'));
    $('rail-home').setAttribute('aria-pressed',String(active==='friends'));
    directory.setAttribute('aria-pressed',String(body.dataset.navigationSection==='friends'));
    directory.hidden=directHeading.hidden=space!=='friends';
    emptyDirect.hidden=space!=='friends' || hasDirect || !!$('private-conversation-tabs').querySelector('.contact-shortcut');
    emptyGroups.hidden=space!=='groups' || hasGroups || (!compact() && !welcome.hidden);
    prompt.hidden=space!=='groups' || !hasGroups || active==='groups' && body.dataset.navigationSection==='rooms';
    if(changed){
      list.scrollTop=scroll[space];
      if(space===active && body.dataset.navigationSection==='rooms'){
        const selected=$('conversation-tab-'+selectedRoom);
        if(selected && list.contains(selected))selected.scrollIntoView({block:'nearest'});
      }
    }
  }
  function section(value){
    preview=null;
    if(value==='friends')lastDirect=null;
    sync();
  }
  function reset(){
    lastGroup=lastDirect=preview=null;scroll.groups=scroll.friends=0;
    delete body.dataset.space;
    badge(groups,0);badge(directory,0);
    welcome.hidden=directory.hidden=directHeading.hidden=emptyGroups.hidden=emptyDirect.hidden=prompt.hidden=true;
  }
  function directoryPage(){
    const keyboard=document.activeElement?.matches(':focus-visible');
    refreshFriendsFromNavigation();
    setNavigationSection('friends');
    closePanel('navigation-dialog',false);
    if(keyboard)$('friends-search')?.focus({preventScroll:true});
  }
  function resume(room){
    if(selectedRoom===room.id && loadedRoom===room.id && pendingSelection===null){
      setNavigationSection('rooms');render();reportView();scheduleRead();return;
    }
    selectRoom(room.id).catch(toast);
  }
  function openFriends(event){
    if(!unlocked)return;
    // The invitation flow and the rail Home shortcut also call this button.
    // They explicitly request the contacts page, not the last private chat.
    if(compact() && event.isTrusted){
      preview='friends';refreshFriendsFromNavigation();sync();return;
    }
    const previous=event.isTrusted && activeSpace()!=='friends' && lastDirect &&
      allRooms().find(room=>room.id===lastDirect && available(room));
    if(previous)resume(previous);
    else directoryPage();
  }
  groups.onclick=()=>{
    if(!unlocked)return;
    if(compact()){preview='groups';sync();return;}
    const choices=allRooms().filter(room=>room.capacity!==2 && available(room));
    const room=choices.find(room=>room.id===selectedRoom) || choices.find(room=>room.id===lastGroup) || choices[0];
    if(room)resume(room);
    else setNavigationSection('groups');
  };
  directory.onclick=directoryPage;
  tabs.addEventListener('keydown',event=>{
    if(event.altKey || event.ctrlKey || event.metaKey)return;
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();
    (event.key==='Home'?groups:event.key==='End'?people:event.target===groups?people:groups).focus();
  });
  nav.addEventListener('close',()=>{if(!nav.open && preview){preview=null;sync();}});
  window.addEventListener('resize',()=>{if(preview && !compact())sync();});
  window.addEventListener('ochat-language',()=>sync());
  window.OchatSpaces={sync,reset,section,remember,openFriends};
  if(unlocked)sync();else reset();
})();
