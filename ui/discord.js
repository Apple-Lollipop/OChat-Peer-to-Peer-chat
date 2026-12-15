/* Move the live controls between the dock and drawer without losing focus. */
(() => {
  let connected = false;
  const byId = id => document.getElementById(id);
  function relocate(node, parent, before = null) {
    if (!node || !parent || node.parentElement === parent) return;
    const focus = document.activeElement;
    parent.insertBefore(node, before);
    if (focus && node.contains(focus) && focus.isConnected) focus.focus({ preventScroll:true });
  }
  function layout() {
    const wide = window.innerWidth >= 900;
    const rail = wide && document.body.dataset.roomRail === 'true';
    const rooms = byId('navigation-rooms');
    relocate(byId('conversation-tabs'), rail ? byId('conversation-rail') : rooms, rail ? byId('rail-create').parentElement : rooms.firstElementChild);
    const dock = wide && document.body.dataset.workspaceFocus !== 'true';
    relocate(byId('voice-bar'), byId(dock ? 'sidebar-footer' : 'conversation-panel'), byId(dock ? 'account-controls' : 'reply-draft'));
    document.body.dataset.shellLayout = wide ? 'desktop' : 'compact';
  }
  function modernLayout(context, modern) {
    document.body.classList.toggle('channel-navigation',modern);
    if(!modern)return;
    let home=byId('home-content'),direct=byId('home-direct-tabs');
    if(!home){home=document.createElement('section');home.id='home-content';home.className='home-content';byId('conversation-panel').prepend(home);}
    if(!direct){direct=document.createElement('nav');direct.id='home-direct-tabs';direct.setAttribute('role','tablist');direct.setAttribute('aria-label','Direct messages');direct.setAttribute('aria-orientation','vertical');byId('navigation-rooms').append(direct);}
    relocate(byId('private-tab-category'),direct);
    const section=document.body.dataset.navigationSection;
    const isHome=section==='friends' || section==='groups';
    document.body.dataset.homeOpen=String(isHome);
    home.hidden=!isHome;direct.hidden=false;
    relocate(byId('navigation-friends'),home);byId('navigation-friends').hidden=section!=='friends';
    // The sidebar remains usable while Friends occupies the main content area.
    if(isHome)byId('navigation-rooms').hidden=false;
  }
  function reset() {
    window.OchatSpaces?.reset();
    delete document.body.dataset.homeOpen;document.body.classList.remove('channel-navigation');
    if(byId('home-content'))byId('home-content').hidden=true;
    if(byId('home-direct-tabs'))byId('home-direct-tabs').hidden=true;
    relocate(byId('navigation-friends'),byId('navigation-dialog'));byId('navigation-friends').hidden=true;
    relocate(byId('private-tab-category'),byId('conversation-tabs'),byId('room-tab-category'));
    document.body.dataset.conversationKind = 'none';
    byId('sidebar-room-name').textContent = 'Chat';
    byId('sidebar-channel-tools').hidden = true;
    byId('sidebar-voice').textContent = 'Join voice';byId('sidebar-voice').removeAttribute('title');
    for (const id of ['rail-home','rail-create','rail-join','sidebar-chat','sidebar-files','sidebar-invite','sidebar-emojis','sidebar-voice']) byId(id).disabled = true;
  }
  window.OchatDiscord = Object.freeze({
    init() {
      if (connected) return;
      connected = true;
      const forward = (id, target) => byId(id).addEventListener('click', () => { if (!byId(target).disabled) byId(target).click(); });
      forward('rail-home','friends-button');
      byId('rail-home').addEventListener('click',()=>{if(window.innerWidth<900 && byId('navigation-dialog').open)byId('navigation-dialog').close();});
      forward('rail-create','new-room');
      forward('rail-join','join-button');
      forward('sidebar-files','shared-items-button');
      forward('sidebar-invite','invite-button');
      forward('sidebar-emojis','shared-emojis-button');
      forward('sidebar-voice','voice-button');
      byId('sidebar-chat').addEventListener('click', () => { if (!byId('message').disabled) byId('message').focus(); });
      window.addEventListener('resize', layout);
      layout();reset();
    },
    sync(context, unlocked, modern=false) {
      layout();
      if (!unlocked) { reset();return; }
      modernLayout(context,modern);
      const kind = !context.room ? 'none' : context.direct ? 'direct' : 'room';
      document.body.dataset.conversationKind = kind;
      byId('sidebar-room-name').textContent = context.title || 'Chat';
      byId('sidebar-channel-tools').hidden = kind !== 'room';
      for (const id of ['rail-home','rail-create','rail-join','sidebar-chat']) byId(id).disabled = false;
      for (const [id,target] of [['sidebar-files','shared-items-button'],['sidebar-invite','invite-button'],['sidebar-emojis','shared-emojis-button'],['sidebar-voice','voice-button']]) byId(id).disabled = byId(target).disabled;
      byId('sidebar-voice').textContent = byId('voice-button').hidden ? 'Voice connected' : byId('voice-button').textContent;
      byId('sidebar-voice').title = byId('voice-button').title;
      byId('rail-home').setAttribute('aria-pressed', byId('friends-button').getAttribute('aria-pressed') || 'false');
    },
    reset,
    layout
  });
})();

/* Owner-managed channels share a room's identity, members and emoji library. */
(() => {
  let api, snapshot, panel, dialog, editing=null, opener=null, busy=false, voicePane, openVoice=false, displayedRoom=null;
  const rows=new Map(), unread=new Map();
  const $=id=>document.getElementById(id);
  function element(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;}
  function button(label,callback,cls='text-button'){const node=element('button',cls,label);node.type='button';node.onclick=callback;return node;}
  function valid(context){const current=api.context();return current.unlocked && current.generation===context.generation && current.room===context.room;}
  function updateTimers(){for(const [id,row]of rows){const started=snapshot?.voice_clocks?.[id];if(!row.clock)continue;row.clock.hidden=!started;if(started){const seconds=Math.max(0,Math.floor((Date.now()-started)/1000)),minutes=Math.floor(seconds/60);row.clock.textContent=String(minutes).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');}}}
  function canManageChannels(){return !!(snapshot?.permissions?.channels??(snapshot?.room?.owner===snapshot?.id));}
  const channelText=(en,fr)=>document.documentElement.lang==='fr'?fr:en;
  function channelActions(){
    const locked=busy||!!editing?.pending;
    const input=$('channel-name'),item=editing?.channel;
    const siblings=(snapshot?.channels||[]).filter(c=>c.kind===editing?.kind),index=siblings.findIndex(c=>c.id===item?.id);
    const dirty=item&&input.value!==item.name;
    input.readOnly=locked;
    $('channel-delete').disabled=locked;
    $('channel-save').disabled=locked;
    $('channel-move-up').disabled=locked||dirty||index<=0;
    $('channel-move-down').disabled=locked||dirty||index<0||index>=siblings.length-1;
    $('channel-retry-move').hidden=!editing?.pending;
    $('channel-retry-move').disabled=busy;
  }
  function openEditor(channel,kind,source){
    const context=api.context();if(!context.unlocked || !canManageChannels())return;
    editing={channel,kind,context};opener=source;
    $('channel-editor-title').textContent=channel?'Edit channel':'Create channel';
    $('channel-name').value=channel?.name || '';$('channel-editor-error').textContent='';
    $('channel-delete').hidden=!channel;$('channel-kind').value=kind;$('channel-kind').disabled=!!channel;
    $('channel-name').removeAttribute('aria-invalid');
    $('channel-move-up').hidden=$('channel-move-down').hidden=!channel;
    channelActions();
    dialog.showModal();$('channel-name').focus();
  }
  async function save(event){
    event.preventDefault();if(busy || !editing)return;
    const choice=editing;if(!valid(choice.context)||!canManageChannels()){dialog.close();return;}
    if(choice.pending)return;
    const name=$('channel-name').value.trim();
    if(!name){
      $('channel-editor-error').textContent=channelText('Enter a channel name. Spaces alone are not enough.','Saisissez un nom de salon. Les espaces seuls ne suffisent pas.');
      $('channel-name').setAttribute('aria-invalid','true');$('channel-name').focus();return;
    }
    busy=true;channelActions();
    try{
      if(choice.channel)await api.invoke('edit_channel',{room:choice.context.room,channel:choice.channel.id,name,order:choice.channel.order,deleted:false});
      else await api.invoke('create_channel',{room:choice.context.room,name,kind:$('channel-kind').value});
      if(valid(choice.context)){dialog.close();await api.refresh();}
    }catch(error){if(valid(choice.context))$('channel-editor-error').textContent=String(error);}
    finally{busy=false;channelActions();}
  }
  async function reorder(channel,direction){
    if(busy)return;
    const context=api.context(), list=(snapshot?.channels || []).filter(c=>c.kind===channel.kind);
    const index=list.findIndex(c=>c.id===channel.id),other=list[index+direction];if(!other || !valid(context)||!canManageChannels())return;
    // Assign distinct positions to both neighbours, including imported equal orders.
    const first=direction<0?channel:other,second=direction<0?other:channel,base=Math.min(index,index+direction);
    await applyMove({context,channel,steps:[[first,base],[second,base+1]],done:0},editing);
  }
  async function applyMove(plan,choice){
    const {context,channel,steps}=plan;
    if(busy||!valid(context)||!canManageChannels())return;
    busy=true;channelActions();
    try{
      while(plan.done<steps.length){
        if(!valid(context)||!canManageChannels())return;
        const [item,order]=steps[plan.done];
        const latest=snapshot.channels.find(c=>c.id===item.id&&c.kind===item.kind);
        if(!latest)throw Error('Channel unavailable');
        await api.invoke('edit_channel',{room:context.room,channel:item.id,name:latest.name,order,deleted:false});
        plan.done++;
      }
      if(!valid(context))return;
      await api.refresh();
      if(choice&&choice===editing&&valid(context))dialog.close();
    }catch{
      if(!valid(context))return;
      let refreshed=false;
      try{await api.refresh();refreshed=true;}catch{}
      if(!valid(context)||(choice&&choice!==editing))return;
      if(plan.done===steps.length&&refreshed){if(choice)dialog.close();return;}
      const notice=plan.done===steps.length
        ?channelText('Move saved. Retry to reload the list.','Déplacement enregistré. Réessayez pour actualiser la liste.')
        :plan.done?channelText('One position changed. Retry to finish moving both channels.','Une position a changé. Réessayez pour terminer le déplacement des deux salons.')
        :channelText('Could not move the channel. Retry or cancel.','Déplacement du salon impossible. Réessayez ou annulez.');
      if(!choice&&!editing&&canManageChannels())openEditor(channel,channel.kind,rows.get(channel.id)?.main);
      if(!dialog.open||editing?.channel?.id!==channel.id||!canManageChannels()){api.toast(notice);return;}
      editing.pending=plan;
      $('channel-retry-move').textContent=channelText('Retry move','Réessayer le déplacement');
      $('channel-editor-error').textContent=notice;
    }finally{
      busy=false;channelActions();
      if(dialog.open&&editing?.pending===plan)$('channel-retry-move').focus();
    }
  }
  function init(callbacks){
    api=callbacks;panel=element('section','room-channels');panel.id='room-channels';panel.hidden=true;panel.setAttribute('aria-label','Room channels');
    $('sidebar-channel-tools').before(panel);
    voicePane=element('section','voice-channel-view');voicePane.id='voice-channel-view';voicePane.hidden=true;
    const voiceTitle=element('h2');voiceTitle.id='voice-channel-title';const voicePeople=element('div','voice-channel-participants');voicePeople.id='voice-channel-participants';
    const back=button('Open text chat',()=>{
      openVoice=false;document.body.dataset.voiceView='false';
      const channel=snapshot?.channels?.find(c=>c.kind==='text'&&c.id===snapshot.text_channel) || snapshot?.channels?.find(c=>c.kind==='text');
      if(channel)api.selectText(channel.id).catch(api.toast);
    });
    voicePane.append(voiceTitle,voicePeople,back);
    $('timeline').before(voicePane);
    dialog=element('dialog','channel-editor');dialog.id='channel-editor-dialog';
    const form=element('form');form.id='channel-editor-form';form.onsubmit=save;
    const heading=element('h2','', 'Create channel');heading.id='channel-editor-title';dialog.setAttribute('aria-labelledby',heading.id);
    const label=element('label','','Name');label.htmlFor='channel-name';const input=element('input');input.id='channel-name';input.required=true;input.maxLength=48;input.autocomplete='off';
    const typeLabel=element('label','','Type');typeLabel.htmlFor='channel-kind';const type=element('select');type.id='channel-kind';for(const [value,text]of [['text','Text channel'],['voice','Voice channel']]){if(window.OchatMobile?.textOnly && value==='voice')continue;const option=element('option','',text);option.value=value;type.append(option);}
    const error=element('p','field-error');error.id='channel-editor-error';error.setAttribute('role','alert');
    const moveUp=button('Move up',()=>{if(editing?.channel&&valid(editing.context))return reorder(editing.channel,-1);});moveUp.id='channel-move-up';
    const moveDown=button('Move down',()=>{if(editing?.channel&&valid(editing.context))return reorder(editing.channel,1);});moveDown.id='channel-move-down';
    const retry=button(channelText('Retry move','Réessayer le déplacement'),()=>{if(editing?.pending)return applyMove(editing.pending,editing);},'primary');
    retry.id='channel-retry-move';retry.hidden=true;input.setAttribute('aria-describedby',error.id);
    input.oninput=()=>{if(input.value.trim()){input.removeAttribute('aria-invalid');error.textContent='';}channelActions();};
    const remove=button('Delete channel',()=>{
      const choice=editing;if(!choice?.channel || !valid(choice.context))return;dialog.close();
      api.confirm('Delete '+choice.channel.name+'?', 'This permanently deletes this channel and its history for every member when they reconnect. Downloaded files and exported copies remain independent.', 'Delete channel',async()=>{
        if(!valid(choice.context)||!canManageChannels())return;
        await api.invoke('edit_channel',{room:choice.context.room,channel:choice.channel.id,name:choice.channel.name,order:choice.channel.order,deleted:true});
        if(valid(choice.context))await api.refresh();
      });
    },'text-button danger');remove.id='channel-delete';
    const actions=element('div','dialog-actions'),cancel=button('Cancel',()=>dialog.close()),submit=element('button','primary','Save');submit.type='submit';submit.id='channel-save';actions.append(cancel,submit);
    form.append(heading,label,input,typeLabel,type,error,retry,moveUp,moveDown,remove,actions);dialog.append(form);document.body.append(dialog);
    dialog.addEventListener('close',()=>{input.value='';editing=null;if(opener?.isConnected)opener.focus({preventScroll:true});opener=null;});
  }
  function syncParticipants(row,channel,next){
    const peers=next.peers.filter(peer=>peer.voice && peer.online!==false && peer.voice_channel===channel.id);
    if(next.voice && next.voice_channel===channel.id){
      peers.unshift({id:next.id,name:next.name,avatar_hash:next.avatar_hash,tor_enabled:api.context().tor_enabled,
        route:'self',speaking:next.speaking,muted:next.muted,deafened:next.deafened});
    }
    const existing=new Map([...row.people.children].map(node=>[node.dataset.peer,node]));
    for(const peer of peers){
      let person=existing.get(peer.id);
      if(!person){
        person=button('',()=>{},'channel-person');
        person.dataset.peer=peer.id;
        person.avatar=element('span','avatar');
        person.label=element('span','channel-person-name');
        person.dot=element('span','speaking-dot');
        person.append(person.avatar,person.label,person.dot);
      }
      existing.delete(peer.id);
      const name=peer.id===next.id?(window.OchatI18n?.t('You')||'You'):peer.name;
      if(person.label.textContent!==name)person.label.textContent=name;
      person.label.title=peer.name;
      person.voiceLatency=Number.isFinite(peer.latency_ms)&&peer.latency_ms>0?Math.round(peer.latency_ms)+' ms':null;
      person.title=peer.name;
      person.setAttribute('aria-label',peer.name);
      api.avatar?.(person.avatar,peer);
      const speaking=!!peer.speaking&&!peer.muted&&!peer.deafened;
      person.dataset.voiceSpeaking=String(speaking);
      person.dot.classList.toggle('speaking',speaking);
      person.dot.setAttribute('aria-label',speaking?'Speaking':'Silent');
      person.onclick=()=>api.profile(peer);
      window.OchatCommunity?.badge(person,{...peer,online:true});
      if(person.parentElement!==row.people)row.people.append(person);
    }
    for(const stale of existing.values()){
      if(document.activeElement===stale)(stale.nextElementSibling||stale.previousElementSibling||row.rosterButton)?.focus({preventScroll:true});
      stale.remove();
    }
    row.people.hidden=!peers.length;
  }
  function sync(next,unlocked){
    if(!api || !panel)return;snapshot=next;if(editing&&!canManageChannels())dialog.close();
    if(displayedRoom!==next?.room?.id){openVoice=false;displayedRoom=next?.room?.id;}
    const enabled=unlocked && next?.room?.capacity!==2 && Array.isArray(next?.channels);
    panel.hidden=!enabled;document.body.classList.toggle('channels-enabled',enabled);
    if(!enabled){window.OchatVoiceRoster?.reset();if(voicePane)voicePane.hidden=true;document.body.dataset.voiceView='false';return;}
    if(!next.voice)openVoice=false;
    const voiceView=openVoice && next.voice;voicePane.hidden=!voiceView;document.body.dataset.voiceView=String(voiceView);
    if(voiceView){
      const channel=next.channels.find(c=>c.id===next.voice_channel);$('voice-channel-title').textContent=channel?.name || 'Voice';$('room-title').textContent=channel?.name || 'Voice';
    }
    const owner=next.permissions?.channels??(next.room.owner===next.id),keys=new Set();
    for(const kind of ['text','voice']){
      if(window.OchatMobile?.textOnly && kind==='voice')continue;
      let section=panel.querySelector('[data-kind="'+kind+'"]');
      if(!section){section=element('section','channel-section');section.dataset.kind=kind;const heading=element('div','channel-category',kind==='text'?'Text channels':'Voice channels');const add=button('+',()=>openEditor(null,kind,add),'channel-add');add.setAttribute('aria-label','Create '+kind+' channel');heading.append(add);const list=element('div','channel-entries');section.append(heading,list);panel.append(section);}
      section.querySelector('.channel-add').hidden=!owner;
      section.querySelector('.channel-add').disabled=next.connected===false;
      const list=section.querySelector('.channel-entries');
      for(const channel of next.channels.filter(c=>c.kind===kind)){
        keys.add(channel.id);let row=rows.get(channel.id);
        if(!row){
          row=element('div','channel-entry');row.dataset.channel=channel.id;
          row.main=button('',()=>{},'channel-shortcut channel-select');row.icon=element('span','channel-symbol');row.icon.setAttribute('aria-hidden','true');row.label=element('span','channel-name');row.badge=element('span','channel-unread');row.clock=element('span','channel-clock');row.clock.setAttribute('role','timer');row.clock.setAttribute('aria-label','Voice duration');row.main.append(row.icon,row.label,row.badge,row.clock);
          row.edit=button('•••',()=>{},'channel-manage');row.people=element('div','channel-people');row.append(row.main,row.edit,row.people);rows.set(channel.id,row);
        }
        row.label.textContent=channel.name;
        if(kind==='text')row.icon.textContent='#';else if(!row.icon.firstChild)row.icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M11 4 6 8H3v8h3l5 4V4Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>';
        row.main.setAttribute('aria-label',kind==='text'?'Open text channel '+channel.name:(next.voice_channel===channel.id?'Open':'Join')+' voice channel '+channel.name);
        row.main.setAttribute('aria-pressed',String(kind==='text'?next.text_channel===channel.id:next.voice && next.voice_channel===channel.id));
        row.main.classList.toggle('selected',kind==='text'?next.text_channel===channel.id:next.voice && next.voice_channel===channel.id);row.main.classList.toggle('voice-connected',kind==='voice' && !!next.voice && next.voice_channel===channel.id);
        row.badge.textContent=unread.get(channel.id)||'';
        row.main.onclick=async()=>{
          if(row.main.disabled)return;const context=api.context();row.main.disabled=true;
          try{if(innerWidth<900)$('navigation-dialog').close();
          if(kind==='text'){openVoice=false;document.body.dataset.voiceView='false';await api.selectText(channel.id);unread.delete(channel.id);sync(snapshot,true);}else{const voice=api.context().voice;if(voice?.room?.id===next.room.id && voice.voice_channel===channel.id){openVoice=true;sync(snapshot,true);return;}api.releaseTalk?.();if(!await window.OchatCalls.join(next.room.id,channel.id,channel.name))return;if(valid(context)){await api.refresh();}}}
          catch(error){if(valid(context))api.toast(error);}finally{row.main.disabled=false;}
        };
        row.edit.hidden=!owner;row.edit.setAttribute('aria-label','Manage '+channel.name);row.edit.onclick=()=>openEditor(channel,kind,row.edit);
        row.edit.disabled=next.connected===false;
        row.main.disabled=kind==='voice' && next.connected===false;
        if(row.main.disabled)row.main.title='Reconnect to this room to join voice';else row.main.removeAttribute('title');
        row.onkeydown=event=>{if(owner && event.altKey && ['ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();reorder(channel,event.key==='ArrowUp'?-1:1);}};
        if(kind==='voice')syncParticipants(row,channel,next);
        if(row.parentElement!==list)list.append(row);
        // Reorder existing nodes without replacing focused buttons or voice indicators.
        const expected=next.channels.filter(c=>c.kind===kind).indexOf(channel);if(list.children[expected]!==row)list.insertBefore(row,list.children[expected]||null);
      }
    }
    for(const [id,row]of rows)if(!keys.has(id)){row.remove();rows.delete(id);}
    if(!window.OchatMobile?.textOnly)window.OchatVoiceRoster?.sync(next,rows,voiceView);
    updateTimers();
  }
  function reset(){window.OchatVoiceRoster?.reset();snapshot=null;openVoice=false;displayedRoom=null;delete document.body.dataset.voiceView;rows.clear();unread.clear();panel?.replaceChildren();if(panel)panel.hidden=true;if(voicePane)voicePane.hidden=true;$('voice-channel-participants')?.replaceChildren();dialog?.close();document.body.classList.remove('channels-enabled');}
  window.OchatChannels={init,sync,reset,updateTimers,refresh:()=>api?.refresh(),setUnread(counts,channels){for(const channel of channels || []){if(counts?.[channel.id])unread.set(channel.id,counts[channel.id]);else unread.delete(channel.id);}if(snapshot && api?.context().unlocked)sync(snapshot,true);},message(event){if(event.peer!==snapshot?.id && event.channel && (event.channel!==snapshot?.text_channel || document.body.dataset.homeOpen==='true' || document.body.dataset.voiceView==='true')){unread.set(event.channel,(unread.get(event.channel)||0)+1);if(snapshot && api?.context().unlocked)sync(snapshot,true);}}};
})();
