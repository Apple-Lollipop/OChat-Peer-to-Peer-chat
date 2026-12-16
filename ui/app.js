'use strict';
const $ = id => document.getElementById(id);
const tauri = window.__TAURI__;
let emojiScope = 'room', emojiLoadGeneration = 0;
const chosenDraftEmojis=new Map();
let unlocked = false, state = null, settings = null, rooms = [], selectedRoom = null;
const archivedChannelViews=new Map(),archivedTextChannels=new Map();
function selectedChannel(room=selectedRoom) { const snapshot=snapshotFor(room);if(snapshot && 'text_channel' in snapshot)return snapshot.text_channel || null;return snapshot?.room?.capacity===2?null:archivedTextChannels.get(room) || null; }
function channelContextFor(room=selectedRoom){const live=snapshotFor(room);if(live)return live;const channels=archivedChannelViews.get(room),saved=rooms.find(r=>r.id===room);return channels && saved?{id:state?.id,name:state?.name,room:saved,channels,text_channel:selectedChannel(room),peers:[],members:roomMembers.get(room)||[],voice:false,connected:false}:null;}
function draftKey(room=selectedRoom,channel=selectedChannel(room)) { return channel?room+'/'+channel:room || 'new'; }
function eventChannel(event) {return event.channel || event.offer?.channel || null;}
function inSelectedChannel(event) {return event.room===selectedRoom && (!selectedChannel() || eventChannel(event)===selectedChannel() || (!eventChannel(event) && state?.channels?.find(c=>c.id===selectedChannel())?.name==='general'));}
// The field belongs to its last displayed room/channel, even if a newer
// snapshot or an archived channel view has already changed selectedChannel().
let composerScope=null, selectionRevision=0, pendingSelection=null;
function syncComposerDraft() {
  const scope=draftKey(),field=$('message');
  if(scope===composerScope)return;
  if(composerScope!==null){
    if(field.value)drafts.set(composerScope,field.value);
    else drafts.delete(composerScope);
  }
  composerScope=scope;
  $('rich-text-toolbar')?.classList.remove('formatting-expanded');
  window.OchatChatRefresh?.closeAdd(false);
  field.value=drafts.get(scope) || '';
  field.style.height='auto';
  if(field.value)field.style.height=`${Math.min(field.scrollHeight,130)}px`;
  closeMentions();
}
function roomScope(key,room){return key===room || key.startsWith(room+'/');}
function clearRoomScopes(room,maps){
  for(const map of maps)for(const key of map.keys())if(roomScope(key,room))map.delete(key);
}
// Native State events and IPC replies can arrive in either order. Commit a
// selection once, only after the operation succeeds, and let newer intent win.
async function changeSelection(operation) {
  if(!unlocked)return false;
  const revision=++selectionRevision,session=sessionGeneration;
  pendingSelection=revision;
  const current=()=>unlocked && session===sessionGeneration && revision===selectionRevision;
  try{
    const result=await operation(current);
    return current() && result!==false;
  }catch(error){if(current())throw error;return false;}
  finally{if(pendingSelection===revision)pendingSelection=null;}
}
function activateConversation(id,snapshot,channel) {
  closeMessageMenu(false);
  composerScope??=draftKey();
  clearTimeout(readTimer);readTimer=null;
  historyLoading=true;
  stopTyping();
  if(snapshot?.room?.id===id){
    state=snapshot;roomSnapshots.set(id,snapshot);
    roomMembers.set(id,snapshot.members || snapshot.peers);
    if(snapshot.text_channel)archivedTextChannels.set(id,snapshot.text_channel);
  }else if(channel){
    archivedTextChannels.set(id,channel);
  }
  selectedRoom=id;
  window.OchatSpaces?.remember(id);
  syncComposerDraft();
  membersKey='';
  pendingSelection=null;
  reportView();
  render();
}
async function selectTextChannel(channel) {
  const room=selectedRoom;
  if(!room)return false;
  return changeSelection(async current=>{
    await invoke('set_typing',{active:false,room,channel:selectedChannel()});
    if(!current() || selectedRoom!==room)return false;
    const next=await invoke('select_text_channel',{room,channel});
    if(!current() || selectedRoom!==room || deletedRooms.has(room))return false;
    activateConversation(room,next,channel);
    await loadRoom(room);
    if(current())$('message').focus();
  });
}

let emojiEntries = [], editingEmoji = null, recoveryRequired = false, accountExists = false;
let creatingDirect = false;
let friends = [], friendGeneration = 0;
const friendRetries = new Set();
let friendRequestPending = false;
let toastTimer, typingTimer, typingPulse, audioPoll, confirmCallback, cursor = [0, 0];
let historyTimeline=null,imageRequestToken=null,historyWindow=null;
let membersKey = '', roomsKey = '', loadedRoom = null, historyGeneration = 0, sessionGeneration = 0, assetGeneration = 0;
const assets = new Map(), assetLoads = new Map(), drafts = new Map(), liveOffers = new Map(), shownMessages = new Set();
const roomSnapshots = new Map(), roomMembers = new Map(), unread = new Map();
const pendingRoomMembers=new Set();
const deletedRooms = new Set();
let conversationLayout={order:[],pinned:[]}, savedLayout={order:[],pinned:[]}, layoutQueue=Promise.resolve(), layoutRevision=0;
const attentionRooms=new Set(), seenLiveMessages=new Set();
let tabDrag=null, tabScrollFrame=null;
const previewCache=new Map();
let previewEpoch=0;
const previewObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){previewObserver.unobserve(entry.target);if(unlocked && settings?.link_previews===true && settings?.link_preview_consent===true)entry.target._load?.();}
},{root:$('timeline'),rootMargin:'100px'}):null;
let friendsRenderKey='',lastTabSelection=null;
const panelOpeners=new Map();
const dialogReturnFocus=new Map();
const replyDrafts = new Map(), messageCache = new Map();
function cacheMessage(key,event) {
  messageCache.delete(key);
  messageCache.set(key,event);
  if(messageCache.size>1000)messageCache.delete(messageCache.keys().next().value);
}
let talkRoom = null, talkTimer = null, talkSource = null, searchGeneration = 0, searchOffset = 0, searchRoom = null, notificationRoom = null;
let talkSequence=Date.now()*1000;
const readMarkers = new Map(), selectedMentions = new Map();
let detailsModal=false, navigationModal=true, restoreDetailsOnWide=false, detailsClosingForResize=false;
let inspectedPeer=null, inspectedRoom=null;
let readTimer = null, viewTimer = null, mentionOptions = [], mentionIndex = 0, mentionRange = null, historyLoading = false, pointerAttentionUntil = 0;
function atBottom() { const timeline=$('timeline');return timeline.scrollHeight-timeline.scrollTop-timeline.clientHeight<60; }
function latestMessageVisible() { const timeline=$('timeline'),rows=timeline.querySelectorAll('.message[data-message-id]'),last=rows[rows.length-1];return !!last && last.getBoundingClientRect().top<timeline.getBoundingClientRect().bottom; }
function pointerAttention() {return Date.now()<pointerAttentionUntil;}
/* Clicking non-focusable content does not always give the webview document focus, so a recent click in the conversation counts as attention too. */
function windowAttentive() {return document.visibilityState!=='hidden' && (document.hasFocus() || pointerAttention());}
function readingRoom() {return unlocked && !historyWindow?.after && document.body.dataset.homeOpen!=='true' && document.body.dataset.voiceView!=='true' && !!selectedRoom && !historyLoading && !hasBlockingDialog() && windowAttentive() && (atBottom() || (pointerAttention() && latestMessageVisible()));}
function reportView() {if(!tauri)return;invoke('chat_view',{room:unlocked?selectedRoom:null,channel:selectedChannel(),reading:readingRoom()}).catch(()=>{});}
function scheduleRead() {queueRead(2000);}
function readOnPointer(event) {
  pointerAttentionUntil=Date.now()+3000;
  // Removing the unread divider between touch-down and click moves the
  // intended target under the finger. Complete the gesture before marking.
  if(event?.pointerType==='touch' && event.type==='pointerdown'){
    clearTimeout(readTimer);readTimer=null;
    return;
  }
  if(unread.has(selectedRoom) || attentionRooms.has(selectedRoom) || $('timeline').querySelector('.message.unread'))queueRead(0);
}
function queueRead(delay) {
  acknowledgeConversation();
  clearTimeout(viewTimer);viewTimer=setTimeout(reportView,100);
  if(!readingRoom())return;
  if(readTimer){if(delay)return;clearTimeout(readTimer);}
  const room=selectedRoom,scope=draftKey(),channel=selectedChannel(),generation=sessionGeneration;
  readTimer=setTimeout(async()=>{
    readTimer=null;if(!readingRoom() || scope!==draftKey() || generation!==sessionGeneration)return;
    const rows=[...$('timeline').querySelectorAll('.message[data-message-id]')];if(!rows.length)return;
    const through=Math.max(...rows.map(row=>Number(row.dataset.timestamp)));
    const ids=rows.filter(row=>Number(row.dataset.timestamp)===through).map(row=>row.dataset.messageId);
    try {const marker=await invoke('mark_read',{room,channel,through,ids});if(!unlocked || generation!==sessionGeneration || scope!==draftKey())return;readMarkers.set(scope,marker);rows.forEach(row=>row.classList.remove('unread'));$('timeline').querySelector('.unread-divider')?.remove();const remaining=$('timeline').querySelectorAll('.message.unread').length;if(remaining)unread.set(room,remaining);else unread.delete(room);roomsKey='';renderRooms();if(channel){const counts=await invoke('unread_counts');if(unlocked && generation===sessionGeneration && counts && typeof counts==='object'){for(const id of Object.keys(counts))unread.set(id,counts[id]);if(!counts[room])unread.delete(room);roomsKey='';renderRooms();}const view=await invoke('channel_view',{room});if(unlocked && generation===sessionGeneration && scope===draftKey() && Array.isArray(view?.channels))window.OchatChannels?.setUnread(view.unread || {},view.channels);}}catch{}
  },delay);
}
function isUnread(event) {if(event.peer===state?.id)return false;const marker=readMarkers.get(draftKey(event.room || selectedRoom,eventChannel(event) || selectedChannel(event.room || selectedRoom)));return !marker || event.timestamp>marker.through || (event.timestamp===marker.through && !marker.ids.includes(event.id));}
function mentionCandidates() {const members=(state?.members || state?.peers || []);return members.map(peer=>({...peer,token:members.filter(p=>p.name===peer.name).length>1?`${peer.name}#${peer.id.slice(0,8)}`:peer.name}));}
function closeMentions() {$('mention-picker').hidden=true;mentionOptions=[];mentionRange=null;}
function renderMentionPicker() {
  const picker=$('mention-picker');picker.replaceChildren();
  mentionOptions.forEach((peer,index)=>{const button=el('button',`mention-option${index===mentionIndex?' selected':''}`);button.type='button';button.setAttribute('role','option');button.setAttribute('aria-selected',String(index===mentionIndex));button.append(el('strong','',peer.name),el('small','',`${peer.online===false?'Offline':'Online'}${peer.token!==peer.name?' · '+peer.id.slice(0,8):''}`));button.onmousedown=event=>event.preventDefault();button.onclick=()=>chooseMention(index);picker.append(button);});picker.hidden=!mentionOptions.length;positionMentions();
}
function updateMentions() {
  const field=$('message'),before=field.value.slice(0,field.selectionStart),match=/(?:^|\s)@([^@\n]*)$/.exec(before);
  if(!isActiveRoom() || !match || match[1].length>64){closeMentions();return;}
  const query=match[1].toLocaleLowerCase();mentionOptions=mentionCandidates().filter(peer=>peer.name.toLocaleLowerCase().includes(query) || peer.token.toLocaleLowerCase().includes(query)).slice(0,8);mentionIndex=0;mentionRange=[before.lastIndexOf('@'),field.selectionStart];renderMentionPicker();
}
function chooseMention(index) {const peer=mentionOptions[index],range=mentionRange;if(!peer || !range)return;let mentions=selectedMentions.get(draftKey());if(!mentions){mentions=new Map();selectedMentions.set(draftKey(),mentions);}mentions.set(peer.token,{peer:peer.id,name:peer.token});$('message').setRangeText(`@${peer.token} `,range[0],range[1],'end');closeMentions();$('message').focus();onInput();}
function mentionBoundary(text,index,length) {const before=text.slice(0,index).at(-1),after=[...text.slice(index+length)][0];return (!before || /\s|[([{\"']/.test(before)) && (!after || !/[\p{L}\p{N}_#]/u.test(after));}
function containsMention(text,name) {const token=`@${name}`;let start=0,index;while((index=text.indexOf(token,start))>=0){if(mentionBoundary(text,index,token.length))return true;start=index+token.length;}return false;}
function mentionsForDraft(text) {const mentions=new Map(selectedMentions.get(draftKey()) || []);for(const peer of mentionCandidates()) if(containsMention(text,peer.token))mentions.set(peer.token,{peer:peer.id,name:peer.token});return [...mentions.values()].filter(mention=>containsMention(text,mention.name));}
function appendMentionText(container,text,mentions) {
  let index=0;const tokens=mentions.map(m=>({token:`@${m.name}`,peer:m.peer})).sort((a,b)=>b.token.length-a.token.length);
  while(index<text.length){let found=null;for(const token of tokens){let position=text.indexOf(token.token,index);while(position>=0 && !mentionBoundary(text,position,token.token.length))position=text.indexOf(token.token,position+token.token.length);if(position>=0 && (!found || position<found.position))found={...token,position};}if(!found){container.append(document.createTextNode(text.slice(index)));break;}container.append(document.createTextNode(text.slice(index,found.position)));const mark=el('span','mention-token',found.token);mark.title=found.peer;container.append(mark);index=found.position+found.token.length;}
}
function messageKey(room, reference) {return `${room}:${reference.peer}:${reference.id}`;}
// Resolve people by public identity, never by a display name or a saved room title.
function snapshotFor(room) {
  return state?.room?.id===room ? state : roomSnapshots.get(room);
}
function conversationContext(id) {
  const snapshot=snapshotFor(id),room=snapshot?.room || allRooms().find(room=>room.id===id);
  const known=[...(snapshot?.members || roomMembers.get(id) || []),...(snapshot?.peers || [])];
  const members=[...new Map(known.map(peer=>[peer.id,peer])).values()].filter(peer=>peer.id!==state?.id).map(peer=>{
    const live=snapshot?.peers?.find(current=>current.id===peer.id);
    return {...peer,tor_enabled:live?.tor_enabled??null,online:!!live && live.online!==false,voice:!!live?.voice,speaking:!!live?.speaking};
  });
  const direct=room?.capacity===2;
  const friend=direct ? friends.find(friend=>friend.direct_room===id) : null;
  const connected=(snapshot?.peers || []).filter(peer=>peer.id!==state?.id);
  const peer=direct ? (friend ? {id:friend.peer,name:friend.name} : connected.length===1 ? connected[0] : members.length===1 ? members[0] : null) : null;
  const person=peer ? peerDetails(peer.id,id,peer.name) : null;
  const originalTitle=person?.name || room?.name || 'Ochat';
  return {room,snapshot,members,direct,peer:person,originalTitle,title:window.OchatOrganization?.title(id,originalTitle) || originalTitle};
}
function peerDetails(id,room,fallback='Unknown participant') {
  if(id===state?.id)return {id,tor_enabled:!!settings?.tor_enabled,name:state.name,avatar_hash:state.avatar_hash,bio:state.bio || '',online:!!snapshotFor(room),voice:!!activeVoice(),speaking:!!activeVoice()?.speaking && !activeVoice()?.muted && !activeVoice()?.deafened,muted:activeVoice()?.muted,deafened:activeVoice()?.deafened,route:'self'};
  const snapshots=[state,...roomSnapshots.values()].filter(snapshot=>snapshot?.room);
  const local=snapshotFor(room)?.peers?.find(peer=>peer.id===id);
  const live=local || snapshots.flatMap(snapshot=>snapshot.peers || []).find(peer=>peer.id===id);
  const saved=(snapshotFor(room)?.members || roomMembers.get(room) || []).find(peer=>peer.id===id)
    || [...roomMembers.values()].flat().find(peer=>peer.id===id);
  const friend=friends.find(friend=>friend.peer===id);
  const vocal=snapshots.flatMap(snapshot=>snapshot.peers || []).find(peer=>peer.id===id && peer.voice);
  const profile=live || (friend?.profile_known ? friend : saved),online=!!live && live.online!==false || !!friend?.presence_online;
  return {id,tor_enabled:online?(live?.tor_enabled??friend?.tor_enabled??null):null,name:profile?.name || friend?.name || fallback,availability:live?.availability||friend?.availability,bio:profile?.bio??'',avatar_hash:profile?.avatar_hash,online,voice:!!vocal,speaking:!!vocal?.speaking && vocal?.muted!==true && vocal?.deafened!==true,muted:vocal?.muted,deafened:vocal?.deafened,route:live?.route || (friend?.presence_online?friend.route:null),latency_ms:live?.latency_ms,here:!!local};
}
function renderIdentity(room) {
  const context=conversationContext(selectedRoom),person=context.peer;
  if(inspectedRoom!==selectedRoom){window.OchatProfiles?.close(false);inspectedPeer=null;inspectedRoom=selectedRoom;}
  const channel=channelContextFor()?.channels?.find(c=>c.id===selectedChannel());
  $('room-title').textContent=!context.direct && channel?'# '+channel.name:context.title;
  $('room-title').title=channel?context.title+' → '+channel.name:context.title;
  $('conversation-identity').title=room?$('room-title').title:'';
  $('conversation-kind').textContent=!room?'Your conversations':context.direct?'Private chat':context.title;
  const encryption=$('encryption-info');
  if(encryption)encryption.hidden=!room;
  $('details-toggle').dataset.count=context.direct?'':String(context.members.length+1);
  if(context.direct && person)$('room-subtitle').dataset.presence=person.here?'online':'offline';else delete $('room-subtitle').dataset.presence;
  $('room-subtitle').textContent=!room?'Choose a friend or open a group':!context.snapshot?'Disconnected · saved messages':person?`${person.here?'Online in this chat':'Offline in this chat'} · ${person.id.slice(0,8)}`:context.direct?'Waiting for the other participant':`${context.members.length+1} members · ${(context.snapshot.peers?.length || 0)+1} online`;
  profileAvatar($('conversation-avatar'),person?.name || room?.name || 'Ochat',context.direct?person?.avatar_hash:context.room?.image_hash,person?.id || '');
  window.OchatCommunity?.badge($('conversation-identity'),context.direct?person:null);
  const group=!!room && !context.direct;
  $('room-illustration-section').hidden=!group;
  if(group){profileAvatar($('room-illustration'),room.name,context.room?.image_hash);$('illustration-name').textContent=room.name;const owner=context.room?.owner===state.id;$('room-illustration-actions').hidden=!owner;$('choose-room-illustration').disabled=!context.snapshot || !!$('choose-room-illustration').dataset.busy;$('remove-room-illustration').hidden=!context.room?.image_hash;$('remove-room-illustration').disabled=!context.snapshot || !!$('remove-room-illustration').dataset.busy;}
  $('conversation-avatar').classList.toggle('group-avatar',!!room && !context.direct);
  $('conversation-identity').disabled=!room;
  const identity=person?uiCopy('View profile','Voir le profil'):uiCopy('View conversation details','Voir les détails de la conversation');
  $('conversation-identity').setAttribute('aria-label',room?identity+' · '+$('room-title').title:identity);
  $('details-toggle').textContent=context.direct && person?'Profile':'Members';
  $('room-actions-name').textContent=room?context.title:'';
}
function clearPeerCard() {
  $('peer-card').hidden=true;$('peer-verification').hidden=true;verificationTarget=null;
  for(const key of ['avatarHash','avatarName','avatarPeer','tone'])delete $('peer-avatar').dataset[key];
  delete $('peer-voice').dataset.speaking;
  for(const id of ['peer-avatar','peer-name','peer-presence','peer-connection','peer-voice','peer-relationship','peer-identity'])$(id).textContent='';
  for(const id of ['peer-message','peer-add','peer-copy'])$(id).onclick=null;
}
function renderPeerVerification(person,self) {
  const data=verificationCache.get(person.id),ready=!self&&!!data?.fingerprint;
  $('peer-verification').hidden=!ready;if(!ready){verificationTarget=null;return;}
  if(verificationTarget?.peer!==data.peer)fingerprintOpen=!data.verified;
  verificationTarget=data;$('peer-verification').dataset.state=data.verified?'verified':data.same_name_verified?'conflict':'unverified';
  const status=data.verified?'Identity verified':data.same_name_verified?'Different identity with a familiar name':'Identity not verified';
  $('peer-verification-status').textContent=window.OchatI18n?.t?.(status)||status;
  const hint=data.verified?'You confirmed this fingerprint with {name} on this device.':data.same_name_verified?'A different verified identity uses the name {name}. Compare this fingerprint separately before trusting it.':"Read this fingerprint out loud with {name}, in person or over a call. If every group matches, you're talking to the right person.";
  $('verification-hint').textContent=(window.OchatI18n?.t?.(hint)||hint).replace('{name}',()=>person.name);
  const code=$('verification-fingerprint'),groups=data.fingerprint.split(/\s+/);
  if(code.textContent!==groups.join(' ')){code.replaceChildren();groups.forEach((group,index)=>{if(index)code.append(' ');code.append(el('span','',group));});}
  code.hidden=!fingerprintOpen;$('copy-fingerprint').hidden=!fingerprintOpen;$('confirm-verification').hidden=data.verified||!fingerprintOpen;$('remove-verification').hidden=!data.verified;
  $('toggle-fingerprint').textContent=fingerprintOpen?'Hide fingerprint':'Show fingerprint';
}
function renderPeerCard() {
  if(!unlocked || !state)return;
  if(inspectedRoom!==selectedRoom){window.OchatProfiles?.close(false);inspectedPeer=null;inspectedRoom=selectedRoom;}
  const context=conversationContext(selectedRoom),target=inspectedPeer || context.peer;
  const person=target ? peerDetails(target.id,target.room || selectedRoom,target.name) : null;
  $('details-title').textContent=person&&!inspectedPeer?'Profile':context.direct?'Private chat':'Details';
  $('participants-section').hidden=!!context.direct && !!context.peer;
  $('peer-card').hidden=!person;
  if(!person){clearPeerCard();return;}
  const self=person.id===state.id,friend=friends.find(friend=>friend.peer===person.id);
  profileAvatar($('peer-avatar'),person.name,person.avatar_hash,person.id);$('peer-avatar').dataset.tone=friendTone(person.id);
  $('peer-name').textContent=person.name;window.OchatPersonalization?.profile(person);window.OchatCommunity?.badge($('peer-name'),person);
  $('peer-presence').textContent=person.online?({away:'Away',busy:'Do not disturb'})[person.availability]||'Online':'Offline';
  $('peer-presence').classList.toggle('online',person.online);
  const route=self?'self':!person.online?'offline':person.route==='direct'?'direct':person.route==='relay'?'relay':'unknown';
  const connection=$('peer-connection');connection.dataset.route=route;connection.textContent=route==='self'?'This device':route==='offline'?'Disconnected':route==='direct'?'Direct':route==='relay'?'Relayed':'Connected · route unavailable';
  if(!self && person.online && Number.isFinite(person.latency_ms) && person.latency_ms>0)connection.append(el('span','peer-latency',' · '+Math.round(person.latency_ms)+' ms'));
  connection.title=route==='relay'&&settings?.tor_enabled?'Encrypted connection through Tor on this device and an Iroh relay':person.online&&!self?'Current encrypted connection from this device to this peer':route==='offline'?'No active connection to this peer':'This is your local account';
  $('peer-voice').textContent=person.voice&&person.deafened?'Deafened':person.voice&&person.muted?'Microphone muted':person.speaking?'Speaking now':person.voice?'In a voice chat':'Not in voice';
  $('peer-voice').dataset.speaking=String(person.speaking); window.OchatFeatures?.profile(person);
  $('peer-relationship').dataset.kind=self?'self':friend?.status||'none';$('peer-relationship').textContent=self?'You':friend?.status==='accepted'?'Friend':friend?.status==='incoming'?'Sent you a friend request':friend?.status==='outgoing'?'Your request is pending':'Not in your friends';
  $('peer-identity').textContent=person.id;
  renderPeerVerification(person,self);
  const cachedVerification=verificationCache.get(person.id);if(!self && !cachedVerification?.fingerprint && !cachedVerification?.loading){verificationCache.set(person.id,{loading:true});const generation=sessionGeneration;invoke('peer_verification',{peer:person.id}).then(data=>{if(unlocked && generation===sessionGeneration){verificationCache.set(person.id,data);if($('peer-identity').textContent===person.id)renderPeerVerification(person,false);}}).catch(()=>verificationCache.delete(person.id));}

  $('peer-copy').onclick=()=>action($('peer-copy'),async()=>{await invoke('copy_text',{text:person.id});toast('Public identity copied.');});
  const message=$('peer-message'),add=$('peer-add');
  message.hidden=self || friend?.status!=='accepted' || (context.direct && context.peer?.id===person.id);
  message.disabled=!!message.dataset.busy;
  message.onclick=()=>action(message,async()=>{window.OchatProfiles?.close(false);closePanel('details-dialog',false);await messageFriend(friend);});
  add.hidden=self || friend?.status==='accepted' || friend?.status==='outgoing';
  add.disabled=!!add.dataset.busy;add.textContent=friend?.status==='incoming'?'Accept friend request':'Add friend';
  add.onclick=()=>action(add,async()=>{if(friend?.status==='incoming')await invoke('respond_friend',{peer:person.id,accept:true});else await invoke('add_friend',{peer:person.id});await refreshFriends();});
  window.OchatWorkspace?.render();
  window.OchatProductivity?.sync();
}
function showPeer(id,name,room=selectedRoom,opener=document.activeElement) {
  if(!unlocked)return;
  verificationTarget=null;inspectedPeer={id,name,room};inspectedRoom=selectedRoom;
  releaseTalk();renderPeerCard();window.OchatProfiles?.open(opener);
}
async function refreshFriends() {
  const generation=++friendGeneration,session=sessionGeneration,result=await invoke('list_friends');
  if(!unlocked || session!==sessionGeneration || generation!==friendGeneration)return;
  friends=Array.isArray(result)?result:[];membersKey='';render();
}
// WebViews can miss room events while the native P2P session keeps running.
// Restore call state and badges without switching chats or replacing drafts.
// A newer live event, navigation or lock always wins over a delayed response.
if(window.OchatMobile){
  let resume=0;
  document.addEventListener('visibilitychange',()=>{
    const pass=++resume;
    if(document.hidden||!unlocked)return;
    const generation=sessionGeneration,revision=selectionRevision;
    const current=()=>pass===resume&&unlocked&&generation===sessionGeneration&&!document.hidden;
    const before=new Map(roomSnapshots),previous=state,counts=new Map(unread);
    refreshFriends().catch(()=>{});
    refreshActivity().catch(()=>{});
    invoke('room_snapshots').then(snapshots=>{
      if(!current()||!Array.isArray(snapshots))return;
      for(const snapshot of snapshots){
        const id=snapshot.room?.id;
        if(!id||deletedRooms.has(id)||before.get(id)!==roomSnapshots.get(id))continue;
        if(state?.room?.id===id){
          if(previous!==state||revision!==selectionRevision||pendingSelection!==null)continue;
          state=snapshot;
        }
        roomSnapshots.set(id,snapshot);
        roomMembers.set(id,snapshot.members||snapshot.peers);
      }
      render();
    }).catch(()=>{});
    invoke('unread_counts').then(values=>{
      if(!current()||revision!==selectionRevision||!values)return;
      for(const [id,count] of Object.entries(values)){
        if(deletedRooms.has(id)||counts.get(id)!==unread.get(id))continue;
        unread.set(id,count);
        if(count>0)attentionRooms.add(id);
      }
      renderRooms();
    }).catch(()=>{});
  });
}
function refreshFriendsFromNavigation() {
  const generation=sessionGeneration;
  refreshFriends().catch(error=>{if(unlocked && generation===sessionGeneration)toast(error);});
}
async function messageFriend(friend) {
  if(!unlocked || friend?.status!=='accepted')return;
  releaseTalk();const generation=sessionGeneration;
  try{
    return await changeSelection(async current=>{
      const room=await invoke('open_direct',{peer:friend.peer});
      if(!current())return false;
      deletedRooms.delete(room);
      await refreshRooms();
      if(!current())return false;
      await openConversation(room,current);
      if(current())await refreshFriends();
    });
  }
  catch(error){
    if(!unlocked || generation!==sessionGeneration)return;
    const hint=friend.direct_room?'Could not open this conversation.':'To start your first conversation, both accounts must be online. No message was queued.';
    toast(hint,'error');
  }
}
async function retryFriendRequest(friend,button) {
  if(!unlocked || friendRetries.has(friend.peer))return;
  const generation=sessionGeneration;friendRetries.add(friend.peer);
  try{await action(button,async()=>{
    const result=await invoke('retry_friend_request',{peer:friend.peer});
    if(!unlocked || generation!==sessionGeneration)return;
    await refreshFriends();if(!unlocked || generation!==sessionGeneration)return;
    toast(result.status!=='outgoing'?'This request is no longer pending.':result.request_error?'The contact is still unreachable. Open Connection details for the last error.':result.delivered?'Request delivered. Waiting for your friend to accept.':'Request queued. Keep both accounts unlocked; Ochat will retry automatically.');
  });}finally{if(unlocked && generation===sessionGeneration){friendRetries.delete(friend.peer);friendsRenderKey='';renderFriends();if(document.activeElement===document.body||document.activeElement===button)window.OchatCommunity?.focusFriend(friend.peer,true);}}
}
function friendTone(peer) {let hash=2166136261;for(const char of peer)hash=Math.imul(hash^char.charCodeAt(0),16777619);return String(hash>>>29);}
function renderFriendUnread() {
  for(const row of $('friend-list').querySelectorAll('#accepted-friend-list .friend-row')){
    const count=unread.get(row.dataset.room)||0;let badge=row.querySelector('.friend-unread');
    if(!count){badge?.remove();continue;}
    if(!badge){badge=el('span','friend-unread');row.querySelector('.friend-name').append(badge);}
    const label=`${count} new`;
    badge.textContent=window.OchatI18n?.t(label)||label;
  }
}
// The badge lives inside a user name, which is deliberately excluded from translation.
window.addEventListener('ochat-language',renderFriendUnread);
function contactPresence() {
  const people=friends.filter(friend=>friend.status==='accepted').map(friend=>peerDetails(friend.peer,friend.direct_room,friend.name));
  return {known:people.length,online:people.some(person=>person.online&&person.availability!=='invisible')};
}
function renderFriends() {
  window.OchatProductivity?.sync();
  const key=JSON.stringify([friends,[state,...roomSnapshots.values()].flatMap(s=>s?.peers?.map(p=>[p.id,p.name,p.avatar_hash,p.tor_enabled,p.online,p.availability])||[])]);if(key===friendsRenderKey)return;friendsRenderKey=key;
  const incoming=friends.filter(f=>f.status==='incoming'),outgoing=friends.filter(f=>f.status==='outgoing'),accepted=friends.filter(f=>f.status==='accepted');
  if(unlocked)updateActivityBadge(incoming.length);
  if(!$('copy-contact-id').dataset.busy)$('copy-contact-id').textContent=window.OchatMobile?uiCopy('Copy','Copier'):'Copy my full contact ID';
  const label=`Friends${incoming.length?' ('+incoming.length+')':''}`;$('friends-button').textContent=label;$('navigation-friends-button').textContent=label;
  const container=$('friend-list');container.replaceChildren();
  for(const [id,title,entries,empty] of [['received-friend-list','Received requests',incoming,'No received requests.'],['sent-friend-list','Sent requests',outgoing,'No sent requests.'],['accepted-friend-list','Friends',accepted,'Add a friend using their contact ID.']]){
    const section=el('section','friend-section'),heading=el('h3','',title),count=el('span','',String(entries.length)),list=el('div','');list.id=id;heading.append(count);section.append(heading,list);container.append(section);
    const group=label=>{const node=el('div','friend-group');node.dataset.label=label;node.append(el('h3','friend-group-title'));return node;},onlineGroup=group('Online'),offlineGroup=group('Offline');
    for(const friend of entries){
      const person=peerDetails(friend.peer,friend.direct_room,friend.name),online=person.online&&person.availability!=='invisible',row=el('div','friend-row'),profile=el('button','friend-heading'),avatar=el('span','avatar'),dot=el('span',`presence-dot ${online?'online':'offline'}`),details=el('span','friend-details'),name=el('span','friend-name');
      row.dataset.peer=friend.peer;row.dataset.online=String(online);if(friend.direct_room)row.dataset.room=friend.direct_room;row.dataset.search=window.OchatCommunity.fold(person.name+' '+friend.peer);profile.type='button';profile.title='View profile';profile.onclick=()=>showPeer(friend.peer,person.name,friend.direct_room,profile);profileAvatar(avatar,person.name,person.avatar_hash,person.id);avatar.dataset.tone=friendTone(friend.peer);avatar.setAttribute('aria-hidden','true');dot.setAttribute('role','img');dot.setAttribute('aria-label',online?'Online':'Offline');avatar.append(dot);name.append(el('strong','',person.name));window.OchatCommunity?.badge(name,person);details.append(name);profile.append(avatar,details);row.append(profile);
      if(friend.status==='accepted'){
        details.append(el('small','friend-presence',online?'Online':'Offline'));
        const openConversation=()=>action(profile,()=>messageFriend(friend));
        profile.title=`Message ${person.name}`;profile.setAttribute('aria-label',`Message ${person.name}`);profile.onclick=openConversation;
        row.classList.add('friend-conversation-row');
        row.onclick=event=>{if(!event.target.closest('button,a,input,select,textarea,details,[role=button]'))openConversation();};
        const controls=el('div','friend-controls'),message=el('button','text-button friend-message','Message'),remove=el('button','text-button danger','Remove');message.type='button';message.title='Message';message.setAttribute('aria-label',`Message ${person.name}`);message.onclick=openConversation;const viewProfile=el('button','text-button friend-profile-action','View profile');viewProfile.type='button';viewProfile.setAttribute('aria-label',`View profile of ${person.name}`);viewProfile.onclick=()=>{const menu=viewProfile.closest('details'),opener=menu?.querySelector('summary')||viewProfile;if(menu)menu.open=false;showPeer(friend.peer,person.name,friend.direct_room,opener);};remove.onclick=()=>{
          const menu=remove.closest('details');if(menu)menu.open=false;
          window.OchatCommunity?.focusFriend(friend.peer);
          confirm('Remove friend?',`Remove ${friend.name} from your friends? Saved messages remain on this device.`,'Remove',async()=>{await invoke('respond_friend',{peer:friend.peer,accept:false});await refreshFriends();});
        };controls.append(message,viewProfile,remove);row.append(controls);
      }else if(friend.status==='incoming'){
        details.append(el('small','request-status','Wants to add you'));
        const controls=el('div','friend-controls');
        for(const accept of [true,false]){
          const button=el('button','text-button',accept?'Accept':'Decline');
          const fr=document.documentElement.lang==='fr';
          const request=fr?(accept?'Accepter la demande de ':'Refuser la demande de '):(accept?'Accept request from ':'Decline request from ');
          button.setAttribute('aria-label',request+person.name+' · '+friend.peer.slice(0,8));
          button.type='button';
          button.onclick=()=>action(button,async()=>{
            const generation=sessionGeneration;
            await invoke('respond_friend',{peer:friend.peer,accept});
            if(!unlocked||generation!==sessionGeneration)return;
            await refreshFriends();
            if(!unlocked||generation!==sessionGeneration||$('navigation-friends').hidden)return;
            if(accept)window.OchatCommunity?.revealFriend(friend.peer,'friends');
            else ($('friends-start').hidden?$('friends-search'):$('add-friend-toggle')).focus();
          });
          controls.append(button);
        }
        row.append(controls);
      }else {
        details.append(el('small','request-status',friend.request_delivered?'Request sent · awaiting acceptance':'Waiting to reach this contact'));
        const controls=el('div','friend-controls'),retry=el('button','text-button',friendRetries.has(friend.peer)?'Retrying…':'Retry');retry.type='button';retry.disabled=friendRetries.has(friend.peer);retry.setAttribute('aria-label',`Retry friend request to ${person.name}`);retry.onclick=()=>retryFriendRequest(friend,retry);controls.append(retry);row.append(controls);
        if(!friend.request_delivered)row.append(el('small','request-help','Keep both accounts unlocked. If needed, add this contact again using a freshly copied contact ID.'));
        if(friend.request_error){const details=el('details','request-error'),summary=el('summary','','Connection details');details.append(summary,el('p','',friend.request_error));row.append(details);}
      }
      const identity=el('small','friend-identity',friend.peer.slice(0,8));identity.title=friend.peer;row.append(identity);(friend.status!=='accepted'?list:online?onlineGroup:offlineGroup).append(row);
    }
    if(id==='accepted-friend-list'&&entries.length)list.append(onlineGroup,offlineGroup);
    if(!entries.length)list.append(el('p','empty-small',empty));
  }
  window.OchatCommunity?.friends({accepted:accepted.length,incoming:incoming.length,outgoing:outgoing.length});
  renderFriendUnread();
  window.OchatFriendRecency?.render(friends);
}
function beginReply(event) {replyDrafts.set(draftKey(),event);renderReply();$('message').focus();}
function renderReply() {
  const reply=replyDrafts.get(draftKey());$('reply-draft').hidden=!reply;
  $('reply-author').textContent=reply?`${window.OchatI18n?.t('Replying to') || 'Replying to'} ${reply.peer===state?.id?(window.OchatI18n?.t('yourself') || 'yourself'):reply.name}`:'';
  $('reply-excerpt').textContent=reply?messageSummary(reply.text).slice(0,160):'';
  if(reply)window.OchatMessageMedia?.thumbnail($('reply-excerpt'),{...reply,room:reply.room||selectedRoom});
}
function targetRow(reference) {
  const field=reference.attachment?'fileId':'messageId';
  return [...$('timeline').querySelectorAll('.message[data-peer]')].find(row=>row.dataset[field]===reference.id && row.dataset.peer===reference.peer);
}
function focusMessage(reference) {
  const row=targetRow(reference);
  if(!row || (reference.attachment && row.classList.contains('deleted-message'))){
    toast(reference.attachment?'This attachment was deleted or is unavailable on this device.':'The original message is unavailable on this device.');
    return false;
  }
  window.OchatTimeline?.pause();row.scrollIntoView?.({block:'center',behavior:'instant'});row.classList.add('message-target');row.tabIndex=-1;row.focus({preventScroll:true});setTimeout(()=>row.classList.remove('message-target'),2000);return true;
}
async function jumpMessage(room,reference) {
  const generation=sessionGeneration;
  releaseTalk();
  if(reference.attachment){
    return changeSelection(async current=>{
      const {id,peer}=reference;
      const entry=await invoke('message_by_id',{room,reference:{id,peer}});
      if(!current())return false;
      const event=entry?.event;
      if(deletedRooms.has(room) || !event || event.deleted || event.offer?.id!==id || event.peer!==peer){
        toast('This attachment was deleted or is unavailable on this device.');
        return false;
      }
      const target={id,peer,attachment:true,channel:eventChannel(event)};
      if(selectedRoom!==room || selectedChannel()!==target.channel)return openConversation(room,current,target);
      setNavigationSection('rooms');
      if(targetRow(target))return focusMessage(target);
      await loadRoom(room,target);
    });
  }
  if(room!==selectedRoom && !await selectRoom(room))return;
  if(!unlocked || generation!==sessionGeneration || selectedRoom!==room || deletedRooms.has(room))return;
  if(channelContextFor(room)?.channels?.length){
    const revision=selectionRevision,entry=await invoke('message_by_id',{room,reference});
    if(!unlocked || generation!==sessionGeneration || selectedRoom!==room || revision!==selectionRevision)return;
    const channel=entry?.event?.channel;
    if(channel && channel!==selectedChannel(room) && !await selectTextChannel(channel))return;
  }
  if(targetRow(reference))focusMessage(reference);else await loadRoom(room,reference);
}
function messageSummary(text) {
  if(/^ochat-image:[a-f0-9]{64}$/.test(text||''))return 'Image';
  const visible=(text||'').replace(/\|\|[^\n]+?\|\|/g,'[Spoiler]');
  return window.OchatInvitations?.summary(visible) ?? visible;
}
function replyQuote(room,reference) {
  const button=el('button','reply-quote','Original message unavailable');button.type='button';button.title='Go to original message';button.dataset.replyId=reference.id;button.dataset.replyPeer=reference.peer;button.dataset.replyRoom=room;
  const fill=event=>{button.replaceChildren(el('strong','',event.peer===state?.id?'You':event.name),el('span','',event.deleted?'Message deleted':messageSummary(event.text).slice(0,160)));window.OchatMessageMedia?.thumbnail(button,{...event,room:event.room||room});};
  const cached=messageCache.get(messageKey(room,reference));if(cached)fill(cached);
  else {const generation=sessionGeneration,history=historyGeneration;invoke('message_by_id',{room,reference}).then(entry=>{if(!unlocked || generation!==sessionGeneration || history!==historyGeneration || deletedRooms.has(room) || !entry?.event)return;cacheMessage(messageKey(room,reference),entry.event);fill(entry.event);}).catch(()=>{});}
  button.onclick=()=>action(button,()=>jumpMessage(room,reference));return button;
}
let searchReturn=null;
function searchSummary(){
  const select=$('search-channel'),summary=$('search-summary'),all=$('search-scope').value!=='room';
  select.disabled=all||select.options.length<=1;
  if(!summary)return;
  const label=all?uiCopy('All conversations','Toutes les conversations'):select.value?
    select.options[select.selectedIndex].textContent:uiCopy('This conversation','Cette conversation');
  summary.textContent=summary.title=uiCopy('Filters · ','Filtres · ')+label;
}
async function runSearch(offset=0) {
  const query=$('search-query').value.trim();if(!query)return;
  const generation=++searchGeneration,session=sessionGeneration;
  const room=$('search-scope').value==='room'?searchRoom:null;
  $('search-results').replaceChildren();$('search-status').textContent='Searching…';$('search-next').hidden=$('search-previous').hidden=true;
  try {
    const channel=room?$('search-channel')?.value || null:null;const page=await invoke('search_history',{query,room,channel,offset});
    if(!unlocked || session!==sessionGeneration || generation!==searchGeneration || !$('search-dialog').open)return;
    searchOffset=page.offset;$('search-status').textContent=page.total?`${page.offset+1}–${Math.min(page.offset+50,page.total)} of ${page.total} results`:'No saved messages match your search.';
    for(const entry of page.entries){
      if(deletedRooms.has(entry.room))continue;
      const event=entry.event,button=el('button','search-result');button.type='button';
      const roomName=rooms.find(r=>r.id===entry.room)?.name || 'Saved room';
      const channel=eventChannel(event),channelName=channelContextFor(entry.room)?.channels?.find(c=>c.id===channel)?.name;
      const name=roomName+(channelName?' / #'+channelName:'');
      const summary=event.offer?.name==='Voice message.wav'?'Voice message':event.offer?.name || messageSummary(event.text);
      button.append(el('strong','',`${event.name} · ${name}`),el('time','',(window.OchatProductivity?.date(entry.timestamp) || new Date(entry.timestamp).toLocaleString('en-US'))),el('span','',summary));
      button.onclick=()=>action(button,async()=>{
        searchReturn={query,offset,room,channel:$('search-channel').value,session};
        $('search-dialog').close();
        if(event.offer)return jumpMessage(entry.room,{...toolReference(event),attachment:true});
        if(selectedRoom!==entry.room && !await selectRoom(entry.room))return;
        if(channel && selectedChannel()!==channel && !await selectTextChannel(channel))return;
        await jumpMessage(entry.room,toolReference(event));
      });
      $('search-results').append(button);
    }
    $('search-previous').hidden=page.offset===0;$('search-next').hidden=page.offset+50>=page.total;
  }catch{if(unlocked && generation===searchGeneration)$('search-status').textContent=uiCopy('Search unavailable. Try again.','Recherche indisponible. Réessayez.');}
}
function renderTalk() {
  const voice=activeVoice();const active=unlocked && !!voice?.voice && settings?.audio.push_to_talk;
  if(talkRoom && (!active || voice.muted || talkRoom!==voice.room.id))releaseTalk();
  $('talk-button').hidden=!active;$('talk-button').disabled=!!voice?.muted;
  $('talk-button').textContent=talkRoom?'Talking…':'Hold to talk';$('talk-button').setAttribute('aria-label',talkRoom?'Talking, release to stop':'Hold to talk');$('talk-button').setAttribute('aria-pressed',String(!!talkRoom));
}
function releaseTalk() {
  const room=talkRoom;talkRoom=null;talkSource=null;clearInterval(talkTimer);talkTimer=null;
  if(room)invoke('hold_to_talk',{room,pressed:false,sequence:++talkSequence}).catch(()=>{});
  if($('talk-button')){$('talk-button').textContent='Hold to talk';$('talk-button').setAttribute('aria-label','Hold to talk');$('talk-button').setAttribute('aria-pressed','false');}
  if(unlocked && activeVoice()?.voice && settings?.audio.push_to_talk)$('voice-hint').textContent=activeVoice().muted?'Microphone muted · listening only':'Push-to-talk · listening';
}
function pressTalk(source) {
  const voice=activeVoice();if(talkRoom || !unlocked || !voice?.voice || voice.muted || !settings?.audio.push_to_talk || hasBlockingDialog() || document.visibilityState==='hidden')return false;
  talkRoom=voice.room.id;talkSource=source;const room=talkRoom,generation=sessionGeneration;
  const pulse=()=>{if(!unlocked || generation!==sessionGeneration || room!==talkRoom)return;invoke('hold_to_talk',{room,pressed:true,sequence:++talkSequence}).catch(error=>{if(room===talkRoom){releaseTalk();toast(error);}});};pulse();talkTimer=setInterval(pulse,250);renderTalk();$('voice-hint').textContent='Transmitting while held';return true;
}
function editableTarget(target) {return target?.closest?.('input,textarea,select,[contenteditable="true"]');}
function syncKeyed(container,items,key,create,update) {
  const existing=new Map([...container.children].map(node=>[node.dataset.key,node]));
  const wanted=new Set(items.map(key));
  for(const node of [...container.children])if(!wanted.has(node.dataset.key))node.remove();
  items.forEach((item,index)=>{const id=key(item);let node=existing.get(id);if(!node){node=create(item);node.dataset.key=id;}update(node,item);if(container.children[index]!==node)container.insertBefore(node,container.children[index] || null);});
}
function emptyList(container,text) {if(!container.children.length)container.append(el('p','empty-small',text));}
function speechSlot() {const slot=el('span','speech-slot'),dot=speakingIcon();slot.append(dot);return {slot,dot};}
function setSpeaking(dot,active) {dot.hidden=!active;dot.setAttribute('aria-hidden',String(!active));}
function memberActivity(peer) {
  if(peer.online===false)return 'Offline';
  if(peer.voice){const channel=state.channels?.find(c=>c.id===peer.voice_channel);return channel?`In ${channel.name}`:'In voice';}
  if(peer.availability==='invisible')return peer.self?'Invisible':'Offline';
  return ({away:'Away',busy:'Do not disturb'})[peer.availability]||'Online';
}
function createMember() {
  const row=el('div','member');row._avatar=el('span','avatar');row._presence=el('span','presence-dot');row._presence.setAttribute('role','img');
  row._info=el('div','member-info');row._name=el('strong','member-name');row._nameText=el('span','');const speech=speechSlot();row._speech=speech.dot;row._name.append(row._nameText,speech.slot);row._you=el('span','member-you');row._nameText.after(row._you);row._meta=el('small','member-meta');row._details=el('div','member-details');row._details.append(row._meta);row._info.append(row._name,row._details);
  row._profile=el('button','member-profile');row._profile.type='button';row._profile.append(row._avatar,row._info);
  row._friend=el('button','text-button friend-action');row._friend.type='button';row.append(row._profile,row._friend);return row;
}
function updateMember(row,peer) {
  const online=peer.online!==false;row.classList.toggle('offline',!online);row._nameText.textContent=peer.name;
  profileAvatar(row._avatar,peer.name,peer.avatar_hash,peer.id);if(row._presence.parentNode!==row._avatar)row._avatar.append(row._presence);
  row._presence.className=`presence-dot ${online?'online':'offline'}`;row._presence.setAttribute('aria-label',online?'Online':'Offline');
  row._you.textContent=peer.self?'you':'';row._meta.textContent=memberActivity(peer);
  setSpeaking(row._speech,online && peer.voice && peer.speaking);window.OchatCommunity?.badge(row._name,peer);
  row._profile.setAttribute('aria-label',peer.self?'View your profile':`View ${peer.name}'s profile`);row._profile.onclick=()=>showPeer(peer.id,peer.name,selectedRoom,row._profile);
  const friend=friends.find(f=>f.peer===peer.id),button=row._friend;button.hidden=peer.id===state.id;button.textContent=friend?.status==='accepted'?'Message':friend?.status==='incoming'?'Accept':friend?.status==='outgoing'?'Pending':'Add friend';button.disabled=friend?.status==='outgoing';button.setAttribute('aria-label',`${button.textContent} ${peer.name}`);
  button.onclick=()=>action(button,async()=>{if(friend?.status==='accepted')await messageFriend(friend);else if(friend?.status==='incoming'){await invoke('respond_friend',{peer:peer.id,accept:true});await refreshFriends();}else{const sent=await invoke('add_friend',{peer:peer.id});await refreshFriends();toast(sent?'Friend request sent.':'Request saved. It will retry when the peer is reachable.');}});
}
function syncVoiceList(container,peers,room=selectedRoom) {
  syncKeyed(container,peers,p=>p.id,()=>{const row=el('button','voice-person');row.type='button';row._avatar=el('span','avatar voice-avatar');row._avatar.setAttribute('aria-hidden','true');row._name=el('span','voice-person-name');const speech=speechSlot();row._speech=speech.dot;row.append(row._avatar,row._name,speech.slot);return row;},(row,peer)=>{const person=peerDetails(peer.id,room,peer.name);profileAvatar(row._avatar,person.name,peer.avatar_hash || person.avatar_hash,peer.id);row._name.textContent=peer.name;row.classList.toggle('is-speaking',!!peer.speaking);setSpeaking(row._speech,!!peer.speaking);row.setAttribute('aria-label',`View ${peer.name}'s profile${peer.speaking?' · Speaking':''}`);row.onclick=()=>showPeer(peer.id,peer.name,room,row);
    const privateCall=container.id==='voice-roster'&&snapshotFor(room)?.room?.capacity===2;
    let connection=row.querySelector('.call-person-connection');
    if(privateCall){
      if(!connection){connection=el('small','call-person-connection');row.append(connection);}
      row.classList.toggle('is-self',peer.id===state?.id);
      const self=peer.id===state?.id,online=peer.online!==false;
      const route=self?'This device':!online?'Reconnecting…':peer.route==='direct'?'Direct':peer.route==='relay'?(settings?.tor_enabled?'Tor → relay':'Relayed'):'Route unavailable';
      const ping=!self&&online&&Number.isFinite(peer.latency_ms)&&peer.latency_ms>0?Math.round(peer.latency_ms)+' ms':'Ping unavailable';
      connection.textContent=self?route:route+' · '+ping;
      connection.title=self?'Your local microphone and audio output':'Current round-trip time and encrypted connection from this device';
    }else{connection?.remove();row.classList.remove('is-self');}
  });
  if(!peers.length)emptyList(container,'Nobody in voice.');
}
function activeVoice() {
  if(!unlocked)return null;
  const snapshots=new Map([...roomSnapshots]);if(state?.room)snapshots.set(state.room.id,state);
  return [...snapshots.values()].find(snapshot=>snapshot.room && !deletedRooms.has(snapshot.room.id) && snapshot.voice) || null;
}
function renderDock() {
  const voice=activeVoice();$('voice-bar').hidden=!voice;$('voice-bar').classList.toggle('private-call',voice?.room?.capacity===2);const active=!!voice;
  window.OchatMobileVoice?.sync(voice);
  $('stop-voice').hidden=!active;
  if(!voice){releaseTalk();$('voice-label').textContent='';$('voice-label').removeAttribute('title');$('voice-roster').replaceChildren();renderTalk();updateVoiceTimer();return;}
  $('voice-state').textContent=voice.call&&voice.call.status!=='active'?'Connecting…':'Voice connected';
  const groupTitle=conversationContext(voice.room.id).title;
  const channelTitle=voice.channels?.find(c=>c.id===voice.voice_channel)?.name;
  $('voice-label').textContent=channelTitle?channelTitle+' · '+groupTitle:groupTitle;
  if(window.OchatMobile?.ios && voice.call?.name)$('voice-label').textContent=voice.call.name;
  $('voice-label').title=$('voice-label').textContent;
  $('stop-voice').textContent=voice.call?'Hang up':'Leave';$('stop-voice').title=voice.call?'Hang up':'Leave voice';$('stop-voice').setAttribute('aria-label',$('stop-voice').title);
  $('mute-button').textContent=voice.muted?'Unmute':'Mute';$('voice-hint').textContent=voice.muted?'Microphone muted · listening only':settings?.audio.push_to_talk?(talkRoom?'Transmitting while held':'Push-to-talk · listening'):'Microphone active';
  $('mute-button').title=$('voice-hint').textContent;$('mute-button').setAttribute('aria-pressed',String(!!voice.muted));
  if(window.OchatMobile?.ios && voice.call){
    $('voice-roster').replaceChildren();
    if(voice.muted)$('voice-hint').textContent='Microphone muted';
    updateVoiceTimer();
    return;
  }
  const peers=[{id:voice.id,name:`${voice.name} (you)`,avatar_hash:voice.avatar_hash,speaking:voice.speaking},...voice.peers.filter(p=>p.voice && (!voice.voice_channel || p.voice_channel===voice.voice_channel))];syncVoiceList($('voice-roster'),peers,voice.room.id);renderTalk();updateVoiceTimer();
}
function hasBlockingDialog() {return [...document.querySelectorAll('dialog[open]')].some(dialog=>dialog.id==='emoji-dialog'&&dialog.classList.contains('emoji-popover')?false:dialog.id==='navigation-dialog'?navigationModal:dialog.id==='details-dialog'?detailsModal:true);}
function closePanel(id,restore=true) {if(id==='navigation-dialog' && unlocked && window.innerWidth>=900)return;const dialog=$(id);if(!dialog?.open)return;if(!restore)panelOpeners.delete(id);dialog.close();}
function prepareDialog(id) {
  if(window.OchatMobile && ['settings-dialog','auth-dialog','recovery-dialog','reauth-dialog','password-dialog','invite-dialog','join-dialog','privacy-dialog'].includes(id)){
    window.OchatMedia?.protectScreen();
  }
  if(id!=='risibank-dialog')$('risibank-dialog')?.close();
  if(id!=='navigation-dialog')closePanel('navigation-dialog',false);
  if(id!=='room-actions-dialog')closePanel('room-actions-dialog',false);
  if(id!=='details-dialog' && !(window.OchatShell?.canDock() ?? window.innerWidth>=1180))closePanel('details-dialog',false);
}
function openDetails() {
  const inspector=document.querySelector('.workspace-side-panel[open]');
  if(inspector){inspector.close();$('details-dialog').classList.remove('inspector-hidden');if($('details-dialog').open)return;}
  restoreDetailsOnWide=false;const dialog=$('details-dialog');if(dialog.open){closePanel(dialog.id);return;}
  inspectedPeer=null;inspectedRoom=selectedRoom;renderPeerCard();
  releaseTalk();prepareDialog(dialog.id);panelOpeners.set(dialog.id,$('details-toggle'));detailsModal=!(window.OchatShell?.canDock() ?? window.innerWidth>=1180);
  if(detailsModal)dialog.showModal();else dialog.show();$('details-toggle').setAttribute('aria-expanded','true');
}
function luminance(rgb) {return rgb.map(value=>{value/=255;return value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4;}).reduce((sum,value,index)=>sum+value*[0.2126,0.7152,0.0722][index],0);}
function contrast(a,b) {const values=[luminance(a),luminance(b)].sort((a,b)=>b-a);return (values[0]+0.05)/(values[1]+0.05);}
function mixColor(a,b,amount) {return a.map((value,index)=>Math.round(value*(1-amount)+b[index]*amount));}
function parseColor(hex) {return [1,3,5].map(index=>parseInt(hex.slice(index,index+2),16));}
function colorHex(rgb) {return '#'+rgb.map(value=>value.toString(16).padStart(2,'0')).join('');}
function accentTokens(hex,dark,surfaceColors=null) {
  const base=parseColor(/^#[\da-f]{6}$/i.test(hex)?hex:'#007AFF'),surfaces=(surfaceColors || (dark?['#313338','#2b2d31','#383a40','#2b2d31']:['#ffffff','#f2f3f5','#e3e5e8','#f2f3f5'])).map(parseColor),target=dark?[255,255,255]:[0,0,0],alpha=dark?0.18:0.12;
  let accent=base;
  for(let step=0;step<=100;step++){accent=mixColor(base,target,step/100);if(surfaces.every(surface=>contrast(accent,surface)>=4.5 && contrast(accent,mixColor(surface,accent,alpha))>=4.5))break;}
  const foreground=contrast(accent,[255,255,255])>=contrast(accent,[0,0,0])?[255,255,255]:[0,0,0];
  return {accent:colorHex(accent),foreground:colorHex(foreground),hover:colorHex(mixColor(accent,foreground[0]===255?[0,0,0]:[255,255,255],0.08)),selection:`rgba(${accent.join(',')},${alpha})`};
}
function applyAccent(hex) {
  const theme=document.documentElement.dataset.theme,dark=theme==='dark' || (theme==='system' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches),root=document.documentElement,computed=getComputedStyle(root),surfaces=['--bg','--panel','--field','--sidebar'].map(name=>computed.getPropertyValue(name).trim()),tokens=accentTokens(hex,dark,surfaces.every(value=>/^#[0-9a-f]{6}$/i.test(value))?surfaces:null);
  root.dataset.customAccent=String(!!hex && !['#007aff','#5865f2'].includes(hex.toLowerCase()));
  root.style.setProperty('--accent',tokens.accent);root.style.setProperty('--accent-base',/^#[\da-f]{6}$/i.test(hex)?hex:tokens.accent);root.style.setProperty('--accent-hover',tokens.hover);root.style.setProperty('--accent-foreground',tokens.foreground);root.style.setProperty('--selection',tokens.selection);root.style.setProperty('--focus',tokens.accent+'33');
}
const welcomeTemplate = $('welcome').cloneNode(true);
const unicodeEmojis = '🫶 🥹 🫨 🫩 🫥 🫣 🤭 🥲 😮‍💨 😵‍💫 🙂‍↕️ 🙂‍↔️ 😶‍🌫️ 😌 😋 😛 😜 🤪 😝 🤑 🤐 🤢 🤮 🤧 🤒 🤕 🥶 🥵 🧐 🤓 🥸 😈 👿 😺 😸 😹 😻 😼 😽 🙀 😿 😾 🙈 🙉 🙊 👶 🧒 👦 👧 🧑 👨 👩 🧔 👴 👵 👮 👷 🧑‍💻 🧑‍🎨 🧑‍🚀 🧑‍🍳 👑 🎩 🧢 🕶️ 🦁 🐯 🐨 🐷 🐮 🐵 🐔 🐧 🐦 🦉 🦋 🐝 🐢 🐍 🐬 🦈 🐙 🦄 🐲 🌹 🌸 🌷 🌺 🌴 🌵 🍀 🍁 🍂 🍄 🌍 🌎 🌏 🌕 🌞 🌝 ⚡ 🌧️ ❄️ 🌊 🍎 🍏 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍒 🍑 🥭 🍍 🥑 🍅 🥕 🌶️ 🥐 🍞 🧀 🍔 🍟 🌭 🌮 🥙 🍣 🍜 🍝 🍰 🎂 🍫 🍿 🍦 🥤 🍷 🍺 🧋 ⚽ 🏀 🏈 ⚾ 🎾 🏐 🎱 🏓 🏸 🥊 🏆 🏅 🎮 🕹️ 🎲 🧩 🎸 🎹 🥁 🎤 🎬 🎨 🖌️ 🛫 🚀 🛸 🚗 🚕 🚌 🚲 🏍️ 🚆 ⛵ 🏖️ 🏔️ 🏠 🏡 🏙️ 💻 ⌨️ 🖱️ 📱 💡 📚 📖 📝 📌 📎 🔒 🔑 🛡️ 🧰 ⚙️ 🧪 🔬 🩺 💊 🧬 🩷 🩵 🩶 🤎 🧡 💖 💗 💓 💞 💕 💘 💝 💟 ☮️ ♻️ 🔔 🔕 📣 🚩 🏳️‍🌈 🏳️‍⚧️ 🫰 🫵 🤌 🤏 🤘 🤙 ✌️ 🖖 🖐️ ✋ 🤚 🫱 🫲 🫳 🫴 🫷 🫸 🦾 🦿 👣 💅 💃 🕺 🧘 🏃 🚶 🧍 🧎 👍🏻 👍🏼 👍🏽 👍🏾 👍🏿 🙏🏻 🙏🏼 🙏🏽 🙏🏾 🙏🏿 👋🏻 👋🏼 👋🏽 👋🏾 👋🏿 😀 😃 😄 😁 😆 😅 😂 🙂 🙃 😉 😊 😍 🥰 😘 😎 🤔 🤨 😐 😴 😭 😢 😤 😡 🤯 🥳 🤗 🤫 🫡 🫠 😇 🤖 👻 💀 🐱 🐶 🦊 🐼 🐸 🌻 🌈 ☀️ 🌙 ⭐ 🔥 ✨ ❤️ 💙 💜 💚 💛 🖤 🤍 💔 💯 ✅ ❌ 🎉 🎈 🎁 🎵 🎧 📷 🖼️ 🍕 ☕ 🍻 👍 👎 👏 🙌 👋 🤝 🙏 💪 👀 💬'.split(' ');

function el(tag, cls, text) { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; }
function initials(name = '') { return name.trim().split(/\s+/).slice(0,2).map(part=>[...part][0]).join('').toUpperCase(); }
function profileAvatar(node,name,hash,peer = '') {
  name=String(name ?? '');
  if (node.dataset.avatarHash === (hash || '') && node.dataset.avatarName === name && node.dataset.avatarPeer === peer) return;
  node.dataset.avatarHash = hash || ''; node.dataset.avatarName = name; node.dataset.avatarPeer = peer; node.textContent = initials(name);
  node.dataset.swatch=String([...name].reduce((n,c)=>(n*31+c.codePointAt(0))%7,0));
  if (!hash) return;
  const generation = sessionGeneration, epoch = assetGeneration;
  if (!assetLoads.has(hash) && !assets.has(hash)) assetLoads.set(hash,invoke('emoji_asset',{hash}).then(data => { if (data && unlocked && generation === sessionGeneration && epoch === assetGeneration) assets.set(hash,data); return data; }).catch(() => null).finally(() => assetLoads.delete(hash)));
  Promise.resolve(assets.get(hash) || assetLoads.get(hash)).then(data => { if (!data || !unlocked || generation !== sessionGeneration || epoch !== assetGeneration || node.dataset.avatarHash !== hash) return; const image = el('img','profile-photo'); image.src = data; image.alt = '';image.draggable=false; node.querySelector('.profile-photo')?.remove(); node.prepend(image); });
}
function toast(text,kind) {
  if(window.OchatInteractions) return window.OchatInteractions.notify(text,kind);
  $('toast').textContent = window.OchatI18n?.t(String(text)) ?? String(text);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000);
}
function size(bytes) { if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`; if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`; return `${(bytes / 1024 ** 3).toFixed(2)} GiB`; }
function invoke(command, args = {}) { if (!tauri) return Promise.reject(new Error('Open Ochat in its native desktop application.')); return tauri.core.invoke(command, args); }
function show(id) {
  if(id!=='message-tools-dialog')closeMessageMenu(false);
  if(id!=='emoji-dialog')window.OchatEmojiPopover?.close(false);
  releaseTalk();const origin=document.activeElement,dialog=$(id);
  if(!dialog.open && !['navigation-dialog','details-dialog','room-actions-dialog'].includes(id))dialogReturnFocus.set(id,$('navigation-dialog').contains(origin)?$('navigation-toggle'):$('room-actions-dialog').contains(origin)?$('room-actions-toggle'):origin);
  prepareDialog(id);const error=dialog.querySelector('.form-error');if(error)error.textContent='';if(!dialog.open)dialog.showModal();
  if(id==='auth-dialog')focusAuthMode(dialog.dataset.mode);
}
function isActiveRoom() { return !!state?.room && selectedRoom === state.room.id; }
function matchesPassword(first, second) {
  const field=$(second);
  if($(first).value!==field.value){
    field.setAttribute('aria-invalid','true');
    field.addEventListener('input',()=>field.removeAttribute('aria-invalid'),{once:true});
    throw new Error('Passwords do not match.');
  }
  field.removeAttribute('aria-invalid');
}
function clearPasswords() {window.OchatPasswords?.reset();document.querySelectorAll('input[type="password"],input[data-private-password]').forEach(input => { input.value = ''; });}
async function action(button, fn) {
  if (button?.dataset.busy) return;
  if (button) { button.dataset.busy = 'true'; button.disabled = true; }
  try { return await fn(); } catch (error) { toast(error); }
  finally { if (button) { delete button.dataset.busy; button.disabled = false; } if (unlocked) render(); }
}
async function formAction(form, fn) {
  const button = form.querySelector('[type="submit"]'); if (button.disabled) return;
  const error = form.querySelector('.form-error'), label = button.textContent; error.textContent = ''; button.disabled = true; button.textContent = 'Working…';
  try { await fn(); } catch (e) {
    if(form.closest('#auth-dialog,#reauth-dialog,#password-dialog')){
      error.textContent=authText(e?.message||String(e));
      const field=form.querySelector('input[aria-invalid=true]');
      field?.focus({preventScroll:true});
      button.scrollIntoView?.({block:'nearest'});
    }else error.textContent=String(e);
  }
  finally { button.disabled = form.id==='import-form'&&!backupSelected; button.textContent = label; }
}
function confirm(title, description, label, callback) {
  $('confirm-title').textContent=title;
  $('confirm-description').textContent=description;
  $('confirm-action').textContent=label;
  $('confirm-action').classList.toggle('destructive',/^(Delete|Remove|Discard)\b/.test(label));
  confirmCallback=callback;
  show('confirm-dialog');
  $('confirm-dialog').querySelector('.close-dialog')?.focus({preventScroll:true});
}
function applyTheme(theme = 'system', accent = settings?.accent_color || '#007AFF') { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme === 'system' ? 'light dark' : theme;applyAccent(accent);window.OchatPersonalization?.apply(settings?.appearance || {}); }
function setAuthMode(mode) {
  for(const error of $('auth-dialog').querySelectorAll('.form-error'))error.textContent='';
  for(const field of $('auth-dialog').querySelectorAll('[aria-invalid]'))field.removeAttribute('aria-invalid');
  $('auth-dialog').scrollTop=0;
  resetBackupSelection();
  $('create-account-form').hidden = mode !== 'create'; $('unlock-form').hidden = mode !== 'unlock'; $('import-form').hidden = mode !== 'import';
  $('account-recovery-choice').hidden = mode !== 'recover'; $('recover-password-form').hidden = mode !== 'recover-key'; $('reset-local-account-form').hidden = mode !== 'reset-account';
  $('auth-forgot').hidden = mode !== 'unlock';
  $('auth-title').textContent = mode === 'create' ? 'Create your account' : mode === 'unlock' ? 'Welcome back' : 'Import encrypted backup';
  $('auth-description').textContent = mode === 'import' ? 'Restore your profile and saved messages with your encrypted backup and private recovery key.' : mode==='create'?'Create a new profile on this device. Your messages stay encrypted here.':'Unlock the encrypted profile on this device.';
  $('auth-import').textContent='Restore from a backup…';
  $('auth-dialog').dataset.mode=mode;
  $('replace-account').checked=false;
  const recoveryTitles = {'recover':'Recover your account','recover-key':'Choose a new password','reset-account':'Start over'};
  if(recoveryTitles[mode]){$('auth-title').textContent=recoveryTitles[mode];$('auth-description').textContent=mode==='reset-account'?'Delete this account on this device only.':'Choose how to regain access to Ochat.';}
  $('auth-import').hidden = mode === 'import'; $('auth-back').hidden = mode === 'create' || mode === 'unlock'; $('replace-row').hidden = !accountExists;
  window.OchatAccountRecovery?.modeChanged(mode);
  if($('auth-dialog').open)focusAuthMode(mode);
}
function focusAuthMode(mode){
  const first={create:'account-name',unlock:'unlock-password',import:'choose-backup',recover:'recover-with-key','recover-key':'recover-account-key','reset-account':'reset-account-ack'};
  $(first[mode])?.focus();
}
const authText = text => window.OchatI18n?.t(text) ?? text;
let layoutPending = false;
function unlockStage(stage) {
  const steps = {
    password: 'Checking your password…',
    profile: 'Opening your encrypted history…',
    desktop: 'Preparing the app…',
    contacts: 'Loading conversations and contacts…'
  };
  if (!$('unlock-progress').hidden && Object.hasOwn(steps,stage))
    $('unlock-stage').textContent = authText(steps[stage]);
}
async function unlockSession() {
  const generation = sessionGeneration;
  const field = $('unlock-password'), progress = $('unlock-progress');
  const controls = [field, $('auth-forgot'), $('auth-import')];
  const previous = controls.map(control => control.disabled);
  controls.forEach(control => control.disabled = true);
  $('unlock-form').querySelector('[type=submit]').textContent = authText('Unlocking…');
  progress.hidden = false;
  unlockStage('password');
  const start = performance.now();
  const elapsed = () => $('unlock-elapsed').textContent = Math.floor((performance.now() - start) / 1000) + ' s';
  elapsed();
  const clock = setInterval(elapsed, 1000);
  let attached = false;
  try {
    const request = invoke('unlock_account', {password:field.value});
    field.value = '';
    const reply = await request;
    if (generation !== sessionGeneration) return;
    attached = true;
    unlockStage('contacts');
    await completeAccount(reply, generation, true);
  } catch (error) {
    if (generation !== sessionGeneration) return;
    // A failed view must not leave the password form on top of a live session.
    if (attached && !$('auth-dialog').open) { toast(error); return; }
    if (attached) await lockAccount();
    throw authText(error?.message || String(error));
  } finally {
    clearInterval(clock);
    field.value = '';
    progress.hidden = true;
    controls.forEach((control,i) => control.disabled = previous[i]);
    if ($('auth-dialog').open && !field.disabled) field.focus();
  }
}
async function completeAccount(reply, generation = sessionGeneration, loadInBackground = false, resumed = null) {
  if (generation !== sessionGeneration) { reply.recovery_key = null; return; }
  clearPasswords();
  unlocked = true; state = reply.snapshot; settings = reply.settings;
  rooms = reply.rooms.filter(room => !deletedRooms.has(room.id)); membersKey = ''; roomsKey = ''; selectedRoom = state.room?.id || rooms[0]?.id || null;
  if (resumed) {
    // Restore the controls before the first render, even when voice is in
    // a different conversation. Do not select a room or join a call again.
    const voice = resumed.voice;
    if (voice?.voice && voice.room) {
      roomSnapshots.set(voice.room.id,voice);
      roomMembers.set(voice.room.id,voice.members || voice.peers);
      window.OchatMobileVoice?.resume(voice,resumed.output);
    }
    window.OchatMedia?.resumeScreen(resumed.screen);
  }
  window.OchatI18n?.use(settings?.workspace?.language);
  composerScope=draftKey();setNavigationSection('friends');
  // Only the native session authenticates this view. These reads are independent
  // and a delayed reply must never replace a newer session, layout or live snapshot.
  const current = () => unlocked && generation === sessionGeneration;
  layoutPending = true;
  const restore = async (command, apply) => {
    let timer;
    try {
      const read = invoke(command).then(value => {
        if (current()) apply(value);
        return true;
      });
      return await Promise.race([read, new Promise(resolve => {
        timer = setTimeout(() => resolve(false), 4000);
      })]);
    } catch { return false; }
    finally { clearTimeout(timer); }
  };
  const friendRevision = ++friendGeneration;
  const results = await Promise.all([
    restore('get_conversation_layout', layout => {
      conversationLayout=normalizeLayout(layout);savedLayout=normalizeLayout(layout);
      layoutPending=false;
      if (!$('auth-dialog').open) renderRooms();
    }),
    restore('room_snapshots', snapshots => {
      for (const snapshot of snapshots || []) {
        const id = snapshot.room?.id;
        if (!id || deletedRooms.has(id) || roomSnapshots.has(id)) continue;
        roomSnapshots.set(id,snapshot);roomMembers.set(id,snapshot.members || snapshot.peers);
      }
      if (!$('auth-dialog').open) render();
    }),
    restore('list_friends', list => {
      if (friendRevision !== friendGeneration) return;
      friends=Array.isArray(list)?list:[];membersKey='';
      if (!$('auth-dialog').open) render();
    })
  ]);
  if (!current()) { reply.recovery_key=null; return; }
  hydrateRoomMembers();
  applyTheme(settings.theme);setNavigationSection('friends');render();$('auth-dialog').close();
  if (results.includes(false)) toast(authText('Some contacts or conversations could not load. Lock and unlock to try again.'));
  else if(reply.shortcut_error)toast(reply.shortcut_error);
  if (reply.recovery_key) { showRecovery(reply.recovery_key, true); reply.recovery_key = null; }
  if (!window.OchatMobile) window.OchatUpdates?.accountOpened();
  if (!resumed) window.OchatDiscordWebhook?.accountOpened();
  window.OchatStorage?.accountOpened();
  const history = loadInitialHistory(generation);
  if (loadInBackground) history.catch(error => { if (current()) toast(error); });
  else await history;
}
async function loadInitialHistory(generation) {
  const revision=selectionRevision,counts=await invoke('unread_counts').catch(()=>null);
  if(!unlocked || generation!==sessionGeneration)return;
  if(counts && typeof counts==='object')for(const [room,count] of Object.entries(counts)){unread.set(room,count);if(count>0)attentionRooms.add(room);}
  renderRooms();
  if(revision===selectionRevision)await loadRoom(selectedRoom);
}
function showRecovery(key, required) {
  if (!unlocked) return;
  recoveryRequired=required;
  $('recovery-value').value=key;
  $('recovery-confirm').checked=false;
  $('recovery-confirm-row').hidden=!required;
  $('recovery-done').disabled=required;
  $('recovery-backup').hidden=!required;
  $('recovery-backup').disabled=true;
  show('recovery-dialog');
}
async function lockAccount() {
  layoutPending=false;
  selectionRevision++;pendingSelection=null;composerScope=null;
  window.OchatFriendRecency?.reset();
  window.OchatVoiceMessages?.reset();
  window.OchatMobileVoice?.sync(null);
  window.OchatStorage?.reset();
  window.OchatUpdates?.reset();window.OchatI18n?.use('system');
  window.OchatDiscordWebhook?.reset();
  window.OchatProductivity?.reset();
  window.OchatChatMedia?.reset();window.OchatMessageMedia?.reset();window.OchatFeatures?.reset();window.OchatPhotoCrop?.reset();window.OchatTimeline?.reset();chosenDraftEmojis.clear();
  window.OchatPresentation?.reset();window.OchatDiscord?.reset();restoreDetailsOnWide=false;
  clearMessageTools();
  pendingRoomMembers.clear();$('add-friend-form').querySelector('.form-error').textContent='';$('room-illustration').textContent='O';setNavigationSection('rooms');$('navigation-friends-button').textContent='Friends';
  previewEpoch++;previewCache.clear();previewObserver?.disconnect();
  endTabDrag();conversationLayout={order:[],pinned:[]};savedLayout={order:[],pinned:[]};layoutRevision++;layoutQueue=Promise.resolve();attentionRooms.clear();seenLiveMessages.clear();
  panelOpeners.clear();dialogReturnFocus.clear();
  inspectedPeer=null;inspectedRoom=null;clearPeerCard();$('room-illustration-section').hidden=true;$('illustration-name').textContent='';$('details-room-summary').textContent='';$('details-encryption-label').textContent='';$('details-encryption').removeAttribute('title');$('conversation-avatar').textContent='O';delete $('room-subtitle').dataset.presence;$('conversation-identity').disabled=true;$('conversation-kind').textContent='Your conversations';$('room-actions-name').textContent='';$('connection-summary').textContent='';
  $('conversation-identity').setAttribute('aria-label','View conversation details');$('room-title').removeAttribute('title');$('conversation-identity').removeAttribute('title');delete $('message').dataset.prompt;$('message').setAttribute('aria-label','Message');$('message').placeholder='Write a draft…';$('send-button').title='Send message';$('voice-button').title='Join voice';delete $('peer-voice').dataset.speaking;
  releaseTalk();$('settings-button').disabled=true;$('navigation-toggle').disabled=true;$('friends-button').disabled=true;friendRequestPending=false;$('send-friend-request').disabled=true;$('friends-own-id').textContent='';$('friends-own-id').removeAttribute('title');$('copy-contact-id').disabled=true;$('copy-contact-id').textContent='Copy';$('friends-button').textContent='Friends';$('room-voice-roster').replaceChildren();$('room-voice-elapsed').textContent='00:00';$('voice-state').textContent='Voice connected';$('voice-label').textContent='';$('voice-label').removeAttribute('title');$('voice-hint').textContent='';$('voice-elapsed').textContent='00:00';$('conversation-panel').removeAttribute('aria-labelledby');membersKey='';roomsKey='';friendsRenderKey='';lastTabSelection=null;$('private-conversation-tabs').replaceChildren();$('room-conversation-tabs').replaceChildren();$('private-tab-count').textContent='0';$('room-tab-count').textContent='0';$('details-toggle').disabled=true;$('room-actions-toggle').disabled=true;$('lock-button').disabled=true;friends=[];friendRetries.clear();friendGeneration++;$('friend-list').replaceChildren();$('talk-button').hidden=true;$('reconnect-panel').hidden=true;searchGeneration++;replyDrafts.clear();messageCache.clear();searchRoom=null;searchReturn=null;$('notification-effective').textContent='';$('notification-test-status').textContent='';if($('search-summary'))$('search-summary').textContent='';notificationRoom=null;$('search-results').replaceChildren();$('search-query').value='';$('search-status').textContent='';$('room-notifications-name').textContent='';renderReply();
  historyLoading=false;historyWindow=null;$('history-context').hidden=true;
  clearTimeout(readTimer);clearTimeout(viewTimer);readTimer=null;pointerAttentionUntil=0;readMarkers.clear();selectedMentions.clear();closeMentions();
  window.OchatWorkspace?.reset();
  window.OchatInvitations?.reset();
  sessionGeneration++; stopTyping(); stopAudioPoll(); unlocked = false; window.OchatChannels?.reset(); window.OchatGifPicker?.reset();window.OchatPersonalization?.reset();window.OchatCommunity?.reset();emojiLoadGeneration++; historyGeneration++; selectedRoom = null; loadedRoom = null; state = null; settings = null; rooms = []; assets.clear(); assetLoads.clear(); drafts.clear(); liveOffers.clear(); shownMessages.clear();
  emojiEntries = []; editingEmoji = null; confirmCallback = null; recoveryRequired = false; roomSnapshots.clear(); archivedChannelViews.clear();archivedTextChannels.clear();roomMembers.clear(); unread.clear(); syncTaskbarUnread(); deletedRooms.clear(); assetGeneration++;
  $('voice-roster').replaceChildren(); $('voice-elapsed').hidden = true; $('delete-room').hidden = true;
  $('stop-voice').hidden = true; $('voice-button').hidden = false;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  for (const id of ['recovery-value','invitation-output','invitation-input','import-key','message','room-name','emoji-name','account-name','friend-contact-id']) $(id).value = '';
  for (const id of ['call-description','confirm-description','settings-error','toast']) $(id).textContent = '';
  window.OchatInteractions?.reset();
  $('toast').hidden = true; clearPasswords();
  document.querySelectorAll('[data-avatar-hash]').forEach(node => { delete node.dataset.avatarHash; delete node.dataset.avatarName; delete node.dataset.avatarPeer; node.querySelector('.profile-photo')?.remove(); }); $('profile-photo-preview').textContent = 'O';
  $('timeline').replaceChildren(welcomeTemplate.cloneNode(true)); bindWelcome(); $('direct-room-list').replaceChildren();$('group-room-list').replaceChildren();$('direct-count').textContent='0';$('group-count').textContent='0'; $('members').replaceChildren(); $('custom-grid').replaceChildren(); $('typing-status').textContent = ''; $('identity-value').value = ''; $('profile-name').textContent = 'Account locked'; $('profile-avatar').textContent = 'O'; $('profile-status').textContent = 'Private peer-to-peer messaging'; $('room-title').textContent = 'Ochat'; $('room-subtitle').textContent = 'Account locked'; $('voice-bar').hidden = true; $('leave-button').hidden = true; $('reconnect-button').hidden = true;
  for (const id of ['forget-room','new-room','new-direct-chat','join-button','settings-button','lock-button','invite-button','attach-button','emoji-button','send-button','message','voice-button','shared-emojis-button','clear-history','search-button','room-notifications-button']) $(id).disabled = true;
  window.OchatOrganization?.reset();$('composer-status').textContent = 'Unlock your account to start.';$('composer-delivery-hint').hidden = true;$('composer-delivery-text').textContent = '';window.OchatDiscord?.reset();
  try { await invoke('lock_account'); } finally { accountExists = await invoke('account_status'); setAuthMode(accountExists ? 'unlock' : 'create'); show('auth-dialog'); }
}

function render(next) {
  if (next) state = next;
  if (!unlocked || !state) return;
  window.OchatInvitations?.refresh();
  if(composerScope!==null)syncComposerDraft();
  const room = rooms.find(r => r.id === selectedRoom) || (state.room?.id === selectedRoom ? state.room : null);
  $('activity-button').disabled=false;
  $('settings-button').disabled=false;$('navigation-toggle').disabled=false;$('friends-button').disabled=false;syncFriendRequest();$('friends-own-id').textContent=state.id.slice(0,8);$('friends-own-id').title=state.id;$('copy-contact-id').disabled=!!$('copy-contact-id').dataset.busy;$('lock-button').disabled=false;$('details-toggle').disabled=!selectedRoom;$('room-actions-toggle').disabled=!selectedRoom; $('profile-name').textContent = state.name; profileAvatar($('profile-avatar'),state.name,state.avatar_hash,state.id);
  renderIdentity(room);
  for (const id of ['new-room','new-direct-chat','join-button','settings-button','lock-button','emoji-button']) $(id).disabled = false;
  $('invite-button').disabled = !isActiveRoom() || !!$('invite-button').dataset.busy;
  $('leave-button').hidden = !isActiveRoom(); $('reconnect-button').hidden = !room || isActiveRoom();$('reconnect-panel').hidden=!room || isActiveRoom();renderFriends();
  $('connection-summary').textContent = !room ? '' : 'End-to-end encrypted · only conversation participants can read messages';
  $('attach-button').disabled = !isActiveRoom() || !!$('attach-button').dataset.busy;
  $('shared-emojis-button').disabled = !selectedRoom;
  $('forget-room').disabled = !selectedRoom;$('clear-history').disabled = !selectedRoom;$('search-button').disabled = false;$('room-notifications-button').disabled = !selectedRoom;renderReply();
  $('delete-room').hidden = !room || room.owner !== state.id;
  const members = conversationContext(selectedRoom).members;
  const memberCount=members.length+1,onlineCount=members.filter(member=>member.online).length+(isActiveRoom()?1:0),routes=isActiveRoom()?state.peers.filter(peer=>peer.online!==false).map(peer=>peer.route):[];
  const transport=settings?.tor_enabled?'Tor relay':settings?.relay_only||routes.includes('relay')?'Relay':routes.length?'Direct':'';
  $('member-total').textContent=String(memberCount);
  $('details-room-summary').textContent=`${memberCount} member${memberCount===1?'':'s'} · ${onlineCount} online`;
  $('details-encryption-label').textContent=transport?`Encrypted · ${transport}`:'Encrypted';
  $('details-encryption').title = settings?.tor_enabled ? 'Encrypted relay through Tor. Direct connections disabled.' : settings?.relay_only ? 'Encrypted Iroh relay only. Direct connections disabled.' : state.relay_enabled ? 'Direct connections preferred. Encrypted relay when needed.' : 'Direct connections only. Some networks may block connections.';
  const peers = [...state.peers].sort((a,b) => a.id.localeCompare(b.id));
  const key = JSON.stringify([selectedRoom,isActiveRoom(),state.name,state.avatar_hash,state.voice,state.voice_channel,state.channels,settings?.availability,state.speaking,members,friends]);
  if (key !== membersKey) { membersKey=key;const sorted=[...members].sort((a,b)=>Number(b.online!==false)-Number(a.online!==false)||a.name.localeCompare(b.name));const list=selectedRoom?[...sorted.filter(peer=>peer.online!==false),{id:state.id,name:state.name,self:true,tor_enabled:!!settings?.tor_enabled,avatar_hash:state.avatar_hash,voice:state.voice,voice_channel:state.voice_channel,availability:settings?.availability,speaking:state.speaking,online:isActiveRoom(),route:'self'},...sorted.filter(peer=>peer.online===false)]:[];syncKeyed($('members'),list,p=>p.id,createMember,updateMember);if(!list.length)emptyList($('members'),'No participants.');window.OchatProfiles?.groups(); }
  const privateRoom = room?.capacity === 2;
  const otherVoice=activeVoice()?.room?.id!==selectedRoom ? activeVoice() : null;
  $('voice-button').textContent = privateRoom ? 'Call' : state.voice ? 'Voice connected' : 'Join voice';
  $('voice-button').disabled = state.permissions?.calls===false || !isActiveRoom() || state.voice || !!state.call || !!otherVoice || (privateRoom && !state.peers.length) || !!$('voice-button').dataset.busy;
  $('voice-button').title=otherVoice?`Leave voice in ${conversationContext(otherVoice.room.id).title} first`:!isActiveRoom()?'Reconnect to use voice':privateRoom && !state.peers.length?'The other participant must be online':privateRoom?'Start a private call':'Join group voice';
  $('voice-button').hidden = isActiveRoom() && state.voice;
  window.OchatCalls?.sync();
  const typing = isActiveRoom() ? peers.filter(p => p.typing && p.online!==false && p.id!==state.id).map(p => p.name) : [];
  if(window.OchatInteractions) window.OchatInteractions.typing(typing);
  else {
    const label = typing.length === 1 ? `${typing[0]} is typing…` : typing.length === 2 ? `${typing[0]} and ${typing[1]} are typing…` : typing.length ? `${typing.length} people are typing…` : '';
    if ($('typing-status').textContent !== label) $('typing-status').textContent = label;
  }
  window.OchatWorkspace?.render();
  window.OchatProductivity?.sync();
  renderComposer(); renderRooms(); renderCall(); renderVoiceRoster(); renderDock(); renderPeerCard();window.OchatFeatures?.sync();window.OchatGifPicker?.sync();syncNavigationLayout();window.OchatDiscord?.sync(conversationContext(selectedRoom),unlocked,Array.isArray(state?.channels));window.OchatChannels?.sync(channelContextFor(selectedRoom),unlocked);window.OchatPresence?.sync();
  window.OchatShell?.sync();
}
function speakingIcon() { const icon = el('span','speaking-icon'); icon.setAttribute('role','img'); icon.setAttribute('aria-label','Speaking'); icon.title = 'Speaking'; icon.classList.add('speaking-dot'); return icon; }
function elapsedLabel(started) {
  const elapsed=Math.max(0,Math.floor((Date.now()-started)/1000)),seconds=String(elapsed%60).padStart(2,'0'),minutes=String(Math.floor(elapsed/60)%60).padStart(2,'0'),hours=Math.floor(elapsed/3600);return hours?`${hours}:${minutes}:${seconds}`:`${minutes}:${seconds}`;
}
function updateVoiceTimer() {window.OchatChannels?.updateTimers();
  const active=activeVoice(),started=unlocked && active?.voice_started_at;
  $('voice-elapsed').hidden=!started;$('voice-elapsed').textContent=started?elapsedLabel(started):'00:00';
  const selected=unlocked && isActiveRoom() && state.voice_started_at;
  $('room-voice-elapsed').hidden=!selected;$('room-voice-elapsed').textContent=selected?elapsedLabel(selected):'00:00';
}
function renderVoiceRoster() {
  const peers=isActiveRoom()?state.peers.filter(p=>p.voice):[];
  if(isActiveRoom() && state.voice)peers.unshift({id:state.id,name:`${state.name} (you)`,speaking:state.speaking});
  syncVoiceList($('room-voice-roster'),peers);updateVoiceTimer();
}
setInterval(updateVoiceTimer,1000);

let placeholderMeasure;
function fitComposerLabel(){
  const field=$('message'),label=field.dataset.prompt;
  if(!label||!field.clientWidth)return;
  const css=getComputedStyle(field),width=field.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight)-6;
  placeholderMeasure??=document.createElement('canvas').getContext('2d');
  if(!placeholderMeasure)return;
  placeholderMeasure.font=css.fontWeight+' '+css.fontSize+' '+css.fontFamily;
  const short=uiCopy('Write a message…','Écrire un message…');
  const prompt=[label,short,'Message…'].find(s=>placeholderMeasure.measureText(s).width<=width)||'…';
  if(field.placeholder!==prompt)field.placeholder=prompt;
}
function renderComposer() {
  window.OchatVoiceMessages?.update();
  const view=channelContextFor();
  const connected = !!selectedRoom && !(Array.isArray(view?.channels) && view.room?.capacity!==2 && !view.text_channel);
  const context=conversationContext(selectedRoom);
  const channelName=view?.channels?.find(c=>c.id===view.text_channel)?.name;
  const fieldLabel=channelName && !context.direct ? `${window.OchatI18n?.t('Write in') || 'Write in'} #${channelName}` : context.room ? `${window.OchatI18n?.t('Message') || 'Message'} ${context.title}` : 'Message';
  $('message').disabled = !unlocked; const prompt = connected ? `${fieldLabel}…` : context.room ? `${window.OchatI18n?.t('Draft for') || 'Draft for'} ${context.title}…` : (window.OchatI18n?.t('Write a draft…') || 'Write a draft…');
  if($('message').dataset.prompt!==prompt){
    $('message').dataset.prompt=prompt;$('message').placeholder=prompt;
    fitComposerLabel();
  }
  $('message').setAttribute('aria-label',fieldLabel);
  $('composer').classList.toggle('has-content',!!$('message').value.trim());
  $('send-button').disabled = !connected || !$('message').value.trim() || !!$('send-button').dataset.busy;
  $('send-button').title = !selectedRoom ? 'Choose a friend or a room first' : !isActiveRoom() ? 'Queue this message until peers reconnect' : !state.peers.length ? 'Queue this message until a participant reconnects' : `Send to ${context.title}`;
  const queued = connected && (!isActiveRoom() || !state.peers.some(p=>p.online!==false));
  const deliveryText = !queued ? '' : context.direct ? 'Queued on this device until you’re both online' : 'Queued on this device until members reconnect';
  $('composer-delivery-hint').hidden = !queued;$('composer-delivery-hint').title = queued ? `Encrypted and queued. Delivered automatically once you and ${context.title} are online.` : '';
  if ($('composer-delivery-text').textContent !== deliveryText) $('composer-delivery-text').textContent = deliveryText;
  const status = !selectedRoom ? 'Local draft · choose a friend or open a room to send.' : queued ? '' : !connected ? 'Choose a text channel to send.' : '';
  if ($('composer-status').textContent !== status) $('composer-status').textContent = status;
}
function normalizeLayout(value) {
  const order=[...new Set(Array.isArray(value?.order)?value.order:[])].filter(id=>typeof id==='string' && !deletedRooms.has(id));
  const result={order,pinned:[...new Set(Array.isArray(value?.pinned)?value.pinned:[])].filter(id=>order.includes(id))};
  const preferences={};
  if(value?.preferences && typeof value.preferences==='object')for(const [id,entry] of Object.entries(value.preferences)){
    if(deletedRooms.has(id) || !entry || typeof entry!=='object')continue;
    const validText=text=>typeof text==='string' && [...text].length<=80 && !/[\x00-\x1f\x7f]/.test(text);
    const nickname=validText(entry.nickname)?entry.nickname.trim():'',folder=validText(entry.folder)?entry.folder.trim():'';
    const color=/^#[0-9a-f]{6}$/i.test(entry.color||'')?entry.color.toUpperCase():null;
    if(nickname || folder || color || entry.archived)Object.defineProperty(preferences,id,{value:{nickname,folder,color,...(entry.archived?{archived:true}:{})},enumerable:true});
  }
  if(Object.keys(preferences).length)result.preferences=preferences;
  return result;
}
function saveLayout(next) {
  if (layoutPending) {
    toast(authText('Your saved layout is unavailable. Changes are paused.'));
    return Promise.resolve();
  }
  if(!Object.prototype.hasOwnProperty.call(next,'preferences'))next={...next,preferences:conversationLayout.preferences};
  conversationLayout=normalizeLayout(next);const desired=normalizeLayout(next),revision=++layoutRevision,generation=sessionGeneration;
  renderRooms();
  layoutQueue=layoutQueue.catch(()=>{}).then(async()=>{
    if(!unlocked || generation!==sessionGeneration)return;
    try {
      const result=await invoke('save_conversation_layout',{layout:desired});
      if(!unlocked || generation!==sessionGeneration)return;
      savedLayout=normalizeLayout(result);
      if(revision===layoutRevision){conversationLayout=normalizeLayout(savedLayout);renderRooms();}
    } catch(error) {
      if(!unlocked || generation!==sessionGeneration)return;
      if(revision===layoutRevision){conversationLayout=normalizeLayout(savedLayout);renderRooms();}
      toast(`Could not save conversation order: ${error}`);
    }
  });
  return layoutQueue;
}
// Private sidebar order follows new exchanges; explicit pins and later manual moves remain meaningful.
function promotePrivateConversation(id) {
  if(!unlocked || conversationLayout.pinned.includes(id))return;
  const all=allRooms(),target=all.find(room=>room.id===id && room.capacity===2);
  if(!target || conversationLayout.preferences?.[id]?.archived)return;
  const first=all.find(room=>room.capacity===2 && !conversationLayout.pinned.includes(room.id));
  if(!first || first.id===id)return;
  const order=all.map(room=>room.id).filter(room=>room!==id);
  order.splice(order.indexOf(first.id),0,id);
  return saveLayout({order,pinned:conversationLayout.pinned});
}
function pinConversation(id) {
  const order=allRooms().map(room=>room.id),pinned=new Set(conversationLayout.pinned);
  if(pinned.has(id))pinned.delete(id);else pinned.add(id);
  return saveLayout({order,pinned:[...pinned]});
}
function moveConversation(id,target,after=false) {
  if(id===target || conversationLayout.pinned.includes(id)!==conversationLayout.pinned.includes(target) || (allRooms().find(r=>r.id===id)?.capacity===2)!==(allRooms().find(r=>r.id===target)?.capacity===2))return;
  const order=allRooms().map(room=>room.id).filter(room=>room!==id),index=order.indexOf(target);
  if(index<0 || deletedRooms.has(id))return;
  order.splice(index+Number(after),0,id);return saveLayout({order,pinned:conversationLayout.pinned});
}
let pointerTabDrag=null,suppressTabClickUntil=0;
const tabLists='#conversation-tabs,#home-direct-tabs';
function clearTabDrops(){
  document.querySelectorAll('#conversation-tabs [data-drop],#home-direct-tabs [data-drop]').forEach(node=>delete node.dataset.drop);
}
function endTabDrag() {
  pointerTabDrag=null;
  tabDrag=null;cancelAnimationFrame(tabScrollFrame);tabScrollFrame=null;
  clearTabDrops();
  document.querySelectorAll('#conversation-tabs .dragging,#home-direct-tabs .dragging').forEach(node=>node.classList.remove('dragging'));
}
function scrollDraggedTabs() {
  if(!tabDrag)return;
  const list=tabDrag.list,strip=list.closest('#navigation-rooms') || list;
  const rect=strip.getBoundingClientRect(),vertical=list.getAttribute('aria-orientation')==='vertical',position=vertical?tabDrag.y:tabDrag.x,start=vertical?rect.top:rect.left,end=vertical?rect.bottom:rect.right;
  if(position>=start-20 && position<=end+20){const delta=position<start+40?-9:position>end-40?9:0;if(vertical)strip.scrollTop+=delta;else strip.scrollLeft+=delta;}
  tabScrollFrame=requestAnimationFrame(scrollDraggedTabs);
}
function wireTabDrag(entry) {
  if (window.OchatMobile) return;
  // Native external file drops on Windows disable HTML5 drag/drop. Keep
  // internal tab ordering on pointer events in that environment.
  entry._tab.draggable=!tauri?.window?.getCurrentWindow;
  entry._tab.onpointerdown=event=>{
    if(event.button!==0 || !unlocked)return;
    pointerTabDrag={entry,id:entry.dataset.key,x:event.clientX,y:event.clientY,pointer:event.pointerId,moving:false};
  };
  entry._tab.addEventListener('click',event=>{if(Date.now()<suppressTabClickUntil){event.preventDefault();event.stopImmediatePropagation();}},true);
  entry._tab.ondragstart=event=>{
    endTabDrag();tabDrag={id:entry.dataset.key,x:event.clientX,y:event.clientY,list:entry.closest(tabLists)};entry.classList.add('dragging');
    event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',entry.dataset.key);
    scrollDraggedTabs();
  };
  entry._tab.ondragend=endTabDrag;
  entry.ondragover=event=>{
    if(!tabDrag)return;tabDrag.x=event.clientX;tabDrag.y=event.clientY;
    const same=conversationLayout.pinned.includes(tabDrag.id)===conversationLayout.pinned.includes(entry.dataset.key) && (allRooms().find(r=>r.id===tabDrag.id)?.capacity===2)===(allRooms().find(r=>r.id===entry.dataset.key)?.capacity===2);
    clearTabDrops();
    event.dataTransfer.dropEffect=same?'move':'none';if(!same)return;
    event.preventDefault();const box=entry.getBoundingClientRect();entry.dataset.drop=(tabDrag.list.getAttribute('aria-orientation')==='vertical'?event.clientY<box.top+box.height/2:event.clientX<box.left+box.width/2)?'before':'after';
  };
  entry.ondrop=event=>{event.preventDefault();const id=tabDrag?.id,after=entry.dataset.drop==='after',valid=!!entry.dataset.drop;endTabDrag();if(id && valid)moveConversation(id,entry.dataset.key,after);};
}
document.addEventListener('pointermove',event=>{
  const drag=pointerTabDrag;if(!drag || drag.pointer!==event.pointerId || !unlocked)return;
  if(!drag.moving && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<8)return;
  if(!drag.moving){drag.moving=true;tabDrag={id:drag.id,x:event.clientX,y:event.clientY,list:drag.entry.closest(tabLists)};drag.entry.classList.add('dragging');drag.entry._tab.setPointerCapture?.(event.pointerId);scrollDraggedTabs();}
  event.preventDefault();tabDrag.x=event.clientX;tabDrag.y=event.clientY;
  clearTabDrops();
  const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('.conversation-tab-entry');
  if(!target || target===drag.entry || !target._pin || conversationLayout.pinned.includes(drag.id)!==conversationLayout.pinned.includes(target.dataset.key) || (allRooms().find(r=>r.id===drag.id)?.capacity===2)!==(allRooms().find(r=>r.id===target.dataset.key)?.capacity===2))return;
  const box=target.getBoundingClientRect();target.dataset.drop=event.clientY<box.top+box.height/2?'before':'after';
},{passive:false});
document.addEventListener('pointerup',()=>{
  const drag=pointerTabDrag;if(!drag)return;
  const target=tabDrag?.list?.querySelector('[data-drop]'),after=target?.dataset.drop==='after';
  const id=drag.id,moving=drag.moving;endTabDrag();
  if(moving){suppressTabClickUntil=Date.now()+300;if(target)moveConversation(id,target.dataset.key,after);}
});
document.addEventListener('pointercancel',()=>{if(pointerTabDrag)endTabDrag();});
function conversationIsOpen(room) {
  return unlocked && document.body.dataset.homeOpen!=='true' && document.body.dataset.voiceView!=='true' && selectedRoom===room && !historyLoading && !hasBlockingDialog() && windowAttentive();
}
function acknowledgeConversation() {
  if(conversationIsOpen(selectedRoom) && attentionRooms.delete(selectedRoom))renderRooms();
}
function rememberMessage(event) {
  const key=messageKey(event.room,event);
  if(seenLiveMessages.has(key))return false;
  seenLiveMessages.add(key);if(seenLiveMessages.size>10000)seenLiveMessages.delete(seenLiveMessages.values().next().value);
  return true;
}
function allRooms() {
  const all=[...rooms];for(const snapshot of [state,...roomSnapshots.values()])if(snapshot?.room && !all.some(r=>r.id===snapshot.room.id))all.push(snapshot.room);
  const rank=new Map(conversationLayout.order.map((id,index)=>[id,index])),pins=new Set(conversationLayout.pinned);
  return all.filter(room=>!deletedRooms.has(room.id)).sort((a,b)=>Number(b.capacity===2)-Number(a.capacity===2)||Number(pins.has(b.id))-Number(pins.has(a.id))||(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}
let taskbarUnread=-1,taskbarQueue=Promise.resolve();
function syncTaskbarUnread() {
  if (window.OchatMobile) return;
  const count=unlocked?allRooms().filter(room=>!deletedRooms.has(room.id)).reduce((total,room)=>total+Math.max(0,Number(unread.get(room.id))||0),0):0;
  if(count===taskbarUnread)return;
  taskbarUnread=count;
  taskbarQueue=taskbarQueue.catch(()=>{}).then(()=>invoke('set_taskbar_unread',{count})).catch(()=>{if(taskbarUnread===count)taskbarUnread=-1;});
}
function renderRooms() {
  syncTaskbarUnread();
  renderFriendUnread();
  window.OchatPersonalization?.badge();
  const focused=document.activeElement,restoreFocus=$('conversation-tabs').contains(focused) || !!$('home-direct-tabs')?.contains(focused) || $('direct-room-list').contains(focused);
  const all=allRooms();
  const contexts=all.map(room=>conversationContext(room.id));
  const direct=all.filter(room=>room.capacity===2),groups=all.filter(room=>room.capacity!==2);
  // The peer is known before the first private-room handshake. Show the
  // shortcut on both sides without persisting a fake room or joining one.
  // A bound chat keeps its own visibility, even when archived or forgotten.
  const represented=new Set(contexts.filter(c=>c.direct&&c.peer).map(c=>c.peer.id));
  const names=new Set(contexts.map(c=>c.title)),sameName=new Set();
  for(const friend of friends){
    if(friend.status!=='accepted'||friend.direct_room||represented.has(friend.peer))continue;
    const person=peerDetails(friend.peer,null,friend.name);
    represented.add(friend.peer);
    if(names.has(person.name))sameName.add(person.name);
    names.add(person.name);
    direct.push({id:'contact-'+friend.peer,friend,person});
  }
  const unreadLabel=n=>document.documentElement.lang==='fr'
    ?n+(n===1?' message non lu':' messages non lus')
    :n+(n===1?' unread message':' unread messages');
  const update=(node,room,tab)=>{
    const button=tab?node._tab:node;
    if(room.friend){
      const {friend,person}=room;
      const status=person.online&&person.availability!=='invisible'?'Online':'Offline';
      const label=person.name+(sameName.has(person.name)?' · '+friend.peer.slice(0,8):'');
      node.dataset.peer=friend.peer;
      profileAvatar(button._avatar,person.name,person.avatar_hash,friend.peer);
      button._name.textContent=label;
      button._meta.textContent=window.OchatI18n?.t(status)||status;
      button.title=uiCopy('Message ','Envoyer un message à ')+label;
      button.setAttribute('aria-label',button.title);
      button.onclick=()=>action(button,async()=>{
        if(await messageFriend(friend))closePanel('navigation-dialog');
      });
      return;
    }
    if(tab){node.classList.toggle('selected',room.id===selectedRoom);node._remove.title='Delete conversation from this device';node._remove.setAttribute('aria-label',`Delete ${conversationContext(room.id).title} from this device`);node._remove.onclick=()=>requestForgetRoom(room.id);}
    const snapshot=(state?.room?.id===room.id?state:roomSnapshots.get(room.id)),count=unread.get(room.id)||0;
    button.classList.toggle('selected',room.id===selectedRoom);const context=conversationContext(room.id);profileAvatar(button._avatar,context.title,context.direct?context.peer?.avatar_hash:context.room?.image_hash,context.peer?.id || '');button._avatar.classList.toggle('group-avatar',!context.direct);button._name.textContent=context.title;button._voice.hidden=!(snapshot?.voice || snapshot?.peers?.some(peer=>peer.voice));button._voice.title='Voice chat in progress';button._badge.hidden=!count;button._badge.textContent=count>99?'99+':String(count);button._badge.setAttribute('aria-label',unreadLabel(count));button.classList.toggle('has-unread',count>0);if(!tab)button.setAttribute('aria-label',`${context.title}${count?' · '+unreadLabel(count):''}`);button.title=context.direct?`Private chat with ${context.title} · ${room.name}`:`Group · ${room.name}`;
    const visiblePeers=context.members.filter(p=>p.online && p.availability!=='invisible' && p.availability!=='offline');
    button._meta.textContent=`${room.capacity===2?'Private chat':'Group'} · ${snapshot?`${visiblePeers.length+1} online${snapshot.voice?' · In voice':snapshot.call?' · Call':''}`:'Offline'}`;
    if(context.direct && contexts.filter(other=>other.title===context.title).length>1)button._meta.textContent+=` · ${context.peer?.id.slice(0,8) || room.id.slice(0,8)} · ${room.name}`;
    if(tab){
      const pinned=conversationLayout.pinned.includes(room.id),attention=attentionRooms.has(room.id);
      node.classList.toggle('pinned',pinned);node.classList.toggle('needs-attention',attention);
      node._pin.setAttribute('aria-pressed',String(pinned));node._pin.setAttribute('aria-label',`${pinned?'Unpin':'Pin'} ${context.title}`);node._pin.title=`${pinned?'Unpin conversation':'Pin conversation first'} · Drag tabs to reorder within their section`;
      node._pin.onclick=()=>pinConversation(room.id);
      const fr=document.documentElement.lang==='fr';
      const bits=[context.title];
      if(pinned)bits.push(fr?'Épinglée':'Pinned');
      if(count)bits.push(unreadLabel(count));
      if(attention)bits.push(fr?'Nouveaux messages à consulter':'New messages, not yet opened');
      button.setAttribute('aria-label',bits.join(' · '));
      button.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight');button.setAttribute('aria-describedby','tab-order-hint');
      button.setAttribute('aria-selected',String(room.id===selectedRoom));button.tabIndex=room.id===selectedRoom?0:-1;button.id=`conversation-tab-${room.id}`;node.classList.toggle('direct-conversation',context.direct);node.classList.toggle('room-conversation',!context.direct);
    }
    button.onclick=()=>action(button,async()=>{await selectRoom(room.id);closePanel('navigation-dialog');});
  };
  const create=tab=>item=>{
    const button=el('button',tab?'conversation-tab':'room-item');
    button.type='button';button._name=el('strong','');button._meta=el('small','');
    button._avatar=el('span','avatar tab-avatar');button._avatar.setAttribute('aria-hidden','true');
    const text=el('span','tab-copy');text.append(button._name,button._meta);
    button._badge=el('span','unread-badge');button._badge.hidden=true;
    button._voice=el('span','tab-voice-icon','🔊');button._voice.setAttribute('aria-label','Voice chat in progress');button._voice.hidden=true;
    button.append(button._avatar,text,button._badge,button._voice);
    if(!tab)return button;
    button.setAttribute('role','tab');button.setAttribute('aria-controls','conversation-panel');
    const entry=el('div','conversation-tab-entry');entry._tab=button;entry.append(button);
    if(item.friend){
      entry.classList.add('direct-conversation','contact-shortcut');
      button.setAttribute('aria-selected','false');
      return entry;
    }
    entry._pin=el('button','tab-pin');entry._pin.type='button';entry._pin.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8m-7 0v6l-3 4v2h12v-2l-3-4V3M12 15v6"/></svg>';
    entry._remove=el('button','tab-delete','×');entry._remove.type='button';
    entry.append(entry._pin,entry._remove);wireTabDrag(entry);
    return entry;
  };
  $('direct-count').textContent=String(direct.length);$('group-count').textContent=String(groups.length);
  for(const [id,items,empty] of [['direct-room-list',direct,'No private conversations yet.'],['group-room-list',groups,'Create or join a room.']]){syncKeyed($(id),items,r=>r.id,create(false),(node,room)=>update(node,room,false));if(!items.length)emptyList($(id),empty);}
  for(const [id,items] of [['private-conversation-tabs',direct],['room-conversation-tabs',groups]]){syncKeyed($(id),items,r=>r.id,create(true),(node,room)=>update(node,room,true));if(!items.length)emptyList($(id),id.startsWith('private')?'No chats':'No rooms');} $('private-tab-count').textContent=direct.length;$('room-tab-count').textContent=groups.length;
  if(restoreFocus && focused.isConnected && document.activeElement!==focused)focused.focus({preventScroll:true});

  window.OchatOrganization?.decorate();
  window.OchatProductivity?.sync();
  window.OchatSpaces?.sync(all);
  if(selectedRoom){$('conversation-panel').setAttribute('aria-labelledby',`conversation-tab-${selectedRoom}`);if(lastTabSelection!==selectedRoom){lastTabSelection=selectedRoom;$(`conversation-tab-${selectedRoom}`)?.scrollIntoView?.({block:'nearest',inline:'nearest'});}}
}

async function hydrateRoomMembers() {
  const generation=sessionGeneration,ids=allRooms().map(room=>room.id).filter(id=>!roomMembers.has(id) && !pendingRoomMembers.has(id));
  for(const id of ids)pendingRoomMembers.add(id);
  let index=0;
  await Promise.all(Array.from({length:Math.min(4,ids.length)},async()=>{
    while(index<ids.length){
      const id=ids[index++];if(!unlocked || generation!==sessionGeneration)return;
      try {
        const members=await invoke('room_participants',{room:id});
        if(unlocked && generation===sessionGeneration && !deletedRooms.has(id) && allRooms().some(room=>room.id===id) && !snapshotFor(id)){
          roomMembers.set(id,Array.isArray(members)?members:[]);render();
        }
      }catch{}finally{if(generation===sessionGeneration)pendingRoomMembers.delete(id);}
    }
  }));
}
async function refreshRooms() { const generation = sessionGeneration; const result = await invoke('list_rooms'); if (!unlocked || generation !== sessionGeneration) return; rooms = result.filter(room => !deletedRooms.has(room.id)); roomsKey = ''; render();hydrateRoomMembers(); }
async function openConversation(id,current,target=null) {
  let next=await invoke('select_room',{id});
  if(!current() || deletedRooms.has(id))return false;
  if(target?.channel && target.channel!==next?.text_channel){
    next=await invoke('select_text_channel',{room:id,channel:target.channel});
    if(!current() || deletedRooms.has(id))return false;
  }
  setNavigationSection('rooms');
  activateConversation(id,next,target?.channel);
  await loadRoom(id,target);
}
async function selectRoom(id) {
  releaseTalk();
  return changeSelection(current=>openConversation(id,current));
}
// The native history cursor is exclusive. Keep only a small moving window of
// rows and restore the same on-screen anchor after either edge is extended.
const windowRows=timeline=>[...timeline.children].filter(row=>row.dataset.timestamp);
function rowCursor(row) {
  const d=row.dataset;
  return {timestamp:Number(d.timestamp),peer:d.peer,id:d.messageId||d.fileId||d.noticeId,notice:!!d.noticeId};
}
function compareCursors(a,b) {
  const cmp=(x,y)=>x<y?-1:x>y?1:0;
  return a.timestamp-b.timestamp || cmp(a.peer,b.peer) || cmp(a.id,b.id) || Number(a.notice)-Number(b.notice);
}
// New events are already saved by the native node. When reading older pages,
// fetch them in order with the intervening rows instead of jumping to the end.
function withinHistory(cursor) {
  const context=historyWindow;
  if(!context)return true;
  for(const [edge,direction] of [['before',-1],['after',1]]){
    if(context[edge] && direction*compareCursors(cursor,context[edge])>0){
      if(!context.deferred[edge] || direction*compareCursors(cursor,context.deferred[edge])>0)
        context.deferred[edge]=cursor;
      return false;
    }
  }
  return true;
}
function showLiveEntry(event) {
  return inSelectedChannel(event) && withinHistory({
    ...toolReference(event),timestamp:event.timestamp ?? Date.now(),notice:event.type==='member_joined'||event.type==='member_left'
  });
}
function dropHistoryRow(row) {
  if(row.dataset.timestamp){
    const c=rowCursor(row);
    shownMessages.delete((c.notice?'presence:':'')+c.peer+':'+c.id);
    messageCache.delete(messageKey(selectedRoom,c));
    if(c.peer===state?.id)deliveryStates.delete(selectedRoom+':'+c.id);
    window.OchatTimeline?.removed?.(row);
  }
  row.remove();
}
function trimTimeline(timeline,fromEnd=false) {
  const paged=historyWindow && timeline===$('timeline');
  if(!paged){
    while(timeline.children.length>500)timeline.firstElementChild.remove();
    return;
  }
  if(timeline.children.length<=400)return;
  const rows=windowRows(timeline);
  if(rows.length<=400)return;
  const cut=fromEnd ? rows.splice(400) : rows.splice(0,rows.length-400);
  for(const row of cut)dropHistoryRow(row);
  if(fromEnd)historyWindow.after=rowCursor(rows.at(-1));
  else historyWindow.before=rowCursor(rows[0]);
  repairTimelineGroups(timeline);
}
function displayHistoryEntry(entry) {
  const event={...entry.event,timestamp:entry.event.timestamp ?? entry.timestamp};
  if(event.type==='message'){
    rememberMessage({...event,room:selectedRoom});
    addMessage(event);
  }else if(event.type==='member_joined'||event.type==='member_left'){
    addJoinNotice(event);
  }else if(event.type==='file_offered'){
    addFile(event,false);
  }
}
async function extendHistory(edge) {
  const context=historyWindow;
  if(!context || !context[edge] || context.busy || historyLoading)return;
  const current=()=>unlocked && context===historyWindow && historyGeneration===context.generation
      && selectedRoom===context.room && selectedChannel()===context.channel;
  if(!current())return;
  context.busy=true;
  const timeline=$('timeline'),older=edge==='before';
  try {
    const page=await invoke('history',{room:context.room,channel:context.channel,page:{[edge]:context[edge]}});
    if(!current())return;
    if(!Array.isArray(page?.entries))throw Error('Could not load this part of the conversation.');
    const pending=context.deferred[edge];
    delete context.deferred[edge];
    context[edge]=page[edge] || null;
    if(!page.entries.length){
      $('history-context').hidden=!context.after;
      return;
    }
    const rows=windowRows(timeline);
    const top=timeline.getBoundingClientRect().top;
    const anchor=rows.find(row=>row.getBoundingClientRect().bottom>top);
    const previousTop=anchor?.getBoundingClientRect().top;
    const files=new Set(rows.filter(row=>row.dataset.fileId).map(row=>row.dataset.peer+':'+row.dataset.fileId));
    const batch=document.createDocumentFragment();
    historyTimeline=batch;
    try {
      for(const entry of page.entries){
        if(entry.event.offer && files.has(entry.event.peer+':'+entry.event.offer.id))continue;
        displayHistoryEntry(entry);
      }
    } finally {historyTimeline=null;}
    window.OchatTimeline?.pause();
    const added=windowRows(batch);
    if(older)timeline.prepend(batch);else timeline.append(batch);
    if(!context[edge] && pending){
      // An event may have arrived after the query took its snapshot.
      const boundary=rowCursor(windowRows(timeline).at(older?0:-1));
      if(compareCursors(pending,boundary)*(older?-1:1)>0)context[edge]=boundary;
    }
    trimTimeline(timeline,older);
    repairTimelineGroups(timeline);
    for(const row of added)window.OchatTimeline?.appended(row,false);
    for(const entry of page.decisions || [])fileDecision(entry.event);
    await refreshDeliveries(context.room,added).catch(error=>{if(current())toast(error);});
    if(!current())return;
    if(anchor?.isConnected)timeline.scrollTop+=anchor.getBoundingClientRect().top-previousTop;
    $('history-context').hidden=!context.after;
    attachHistoryMedia();
    window.OchatPersonalization?.historyReady();
    scheduleRead();
  } catch(error) {
    if(current())toast(error);
  } finally {context.busy=false;}
}
$('timeline').addEventListener('scroll',()=>{
  const timeline=$('timeline');
  if(!historyWindow || historyLoading || !timeline.clientHeight)return;
  if(timeline.scrollTop<80 && historyWindow.before)extendHistory('before');
  else if(timeline.scrollHeight-timeline.scrollTop-timeline.clientHeight<80 && historyWindow.after)extendHistory('after');
});
function timelineState(id,failed=false){
  if(!id||$('timeline').querySelector('[data-timestamp]'))return;
  const context=conversationContext(id),channel=channelContextFor(id)?.channels?.find(c=>c.id===selectedChannel(id));
  const destination=channel&&!context.direct?'#'+channel.name:context.title;
  const panel=el('section','timeline-state');panel.id='timeline-state';panel.translate=false;
  panel.setAttribute('role',failed?'alert':'status');
  const title=failed?uiCopy('Could not load messages','Messages indisponibles'):uiCopy('Start of ','Début de ')+destination;
  const detail=failed?uiCopy('Your draft is safe. Try opening the history again.','Votre brouillon est conservé. Réessayez de charger l’historique.'):
    !isActiveRoom()?uiCopy('Offline · No messages saved here yet.','Hors ligne · Aucun message enregistré ici.'):
    uiCopy('No messages yet.','Aucun message pour le moment.');
  const actionButton=el('button','secondary',failed?uiCopy('Retry','Réessayer'):uiCopy('Write the first message','Écrire le premier message'));
  actionButton.type='button';
  actionButton.onclick=()=>{if(selectedRoom===id&&unlocked)return failed?action(actionButton,()=>loadRoom(id)):$('message').focus();};
  panel.append(el('h3','',title),el('p','',detail),actionButton);
  $('timeline').replaceChildren(panel);
}
async function loadRoom(id, target = null) {
  historyWindow=null;
  deliveryStates.clear();
  closeMessageMenu(false);
  $('history-context').hidden=true;
  historyLoading=true;window.OchatTimeline?.reset();
  previewObserver?.disconnect();const generation = ++historyGeneration; loadedRoom = id; shownMessages.clear(); $('timeline').replaceChildren();
  try{
  const token=await invoke('begin_message_images');if(!unlocked||generation!==historyGeneration||selectedRoom!==id)return;imageRequestToken=Number.isSafeInteger(token)?token:null;
  if (!id) { $('timeline').append(welcomeTemplate.cloneNode(true)); bindWelcome(); emojiEntries = []; historyLoading=false; reportView(); return; }
  const oldScope=draftKey(id);
  try{const view=await invoke('channel_view',{room:id});if(!unlocked || generation!==historyGeneration || selectedRoom!==id)return;if(Array.isArray(view?.channels)){archivedChannelViews.set(id,view.channels);window.OchatChannels?.setUnread(view.unread || {},view.channels);if(view.selected)archivedTextChannels.set(id,view.selected);else archivedTextChannels.delete(id);if(oldScope!==draftKey(id) && !snapshotFor(id))syncComposerDraft();}}catch{}
  const channel=selectedChannel(id),query=target?{target:{peer:target.peer,id:target.id}}:{};
  const [page,entries,members,marker] = await Promise.all([invoke('history',{room:id,channel,page:query}),invoke('room_emojis',{room:id}),invoke('room_participants',{room:id}),invoke('read_marker',{room:id,channel})]);
  if (!unlocked || generation !== historyGeneration || selectedRoom !== id || channel!==selectedChannel(id)) return;
  const history=Array.isArray(page)?page:page.entries;
  if(!Array.isArray(page))historyWindow={room:id,generation,channel,before:page.before,after:page.after,busy:false,deferred:{}};
  emojiEntries = entries;
  readMarkers.set(draftKey(id),marker && typeof marker.through==='number'?marker:{room:id,through:0,ids:[]});
  roomMembers.set(id,members); membersKey = ''; render();
  for (const entry of history) if(entry.event.type==='message'){cacheMessage(messageKey(id,entry.event),entry.event);rememberMessage({...entry.event,room:id});}
  const targetIndex=target?history.findIndex(e=>(e.event.id===target.id || e.event.offer?.id===target.id) && e.event.peer===target.peer):-1;
  $('history-context').hidden=targetIndex<0;
  const displayed=targetIndex>=0?history.slice(Math.max(0,targetIndex-150),targetIndex+151):history.slice(-450);
  const batch=document.createDocumentFragment();
  for(let start=0;start<displayed.length;start+=24){
    historyTimeline=batch;
    try{for (const entry of displayed.slice(start,start+24))displayHistoryEntry(entry);}finally{historyTimeline=null;}
    if(start+24<displayed.length){await new Promise(resolve=>requestAnimationFrame(resolve));if(!unlocked||generation!==historyGeneration||selectedRoom!==id)return;}
  }
  // Live messages may arrive while history yields. Merge their original nodes.
  historyTimeline=batch;
  try{
    for(const row of windowRows($('timeline'))){
      if(withinHistory(rowCursor(row)))appendEntry(row);
      else dropHistoryRow(row);
    }
  }finally{historyTimeline=null;}
  $('timeline').replaceChildren(batch);
  if(!history.length)timelineState(id);
  trimTimeline($('timeline'));
  attachHistoryMedia();
  window.OchatPersonalization?.historyReady();
  for(const row of $('timeline').children)window.OchatTimeline?.appended(row,false);
  for (const entry of page.decisions || history) if (entry.event.type === 'file_decision') fileDecision(entry.event);
  $('timeline').scrollTop = $('timeline').scrollHeight; renderEmojiLibrary();
  historyLoading=false;
  if(target)focusMessage(target);
  reportView();if(!target)scheduleRead();
  refreshMessageTools(id).catch(toast);window.OchatPresentation?.conversationChanged(id);
  }catch(error){
    if(!unlocked||generation!==historyGeneration||selectedRoom!==id)return;
    historyLoading=false;
    if(!id||$('timeline').querySelector('[data-timestamp]'))throw error;
    timelineState(id,true);
  }
}
// Arrival order differs between peers during reconnect catch-up. Keep existing
// message nodes (images, focus and transfer controls) while inserting by sent time.
function compareTimelineEntries(a,b) {
  return compareCursors(rowCursor(a),rowCursor(b));
}
function repairTimelineGroups(timeline) {
  timeline.querySelectorAll(':scope > .day-divider').forEach(node=>node.remove());
  const [unread,...extra]=timeline.querySelectorAll(':scope > .unread-divider');
  for(const divider of extra)divider.remove();
  if(unread){const first=timeline.querySelector('.message.unread');if(first)timeline.insertBefore(unread,first);else unread.remove();}
  let lastDate=null,previous=null;
  for(const row of [...timeline.children]){
    if(row.classList.contains('message')){
      const date=new Date(Number(row.dataset.timestamp)),day=date.toDateString();
      if(day!==lastDate){const divider=el('div','day-divider',window.OchatChatRefresh?.day(date) || date.toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric',year:'numeric'}));divider.setAttribute('role','separator');timeline.insertBefore(divider,row.previousElementSibling===unread?unread:row);lastDate=day;}
      const gap=Number(row.dataset.timestamp)-Number(previous?.dataset.timestamp);
      row.classList.toggle('continuation',row.classList.contains('studio-text')&&previous?.classList.contains('studio-text')&&previous.dataset.peer===row.dataset.peer&&previous.dataset.room===row.dataset.room&&row.dataset.hasReply!=='true'&&!row.classList.contains('mentions-you')&&!row.querySelector('.message-pin:not([hidden]),.edited-label:not([hidden])')&&gap>=0&&gap<=120000&&new Date(Number(previous.dataset.timestamp)).toDateString()===day);
    }
    previous=row;
  }
}
function appendEntry(entry) {
  if(!historyTimeline&&entry.dataset.timestamp)$('timeline-state')?.remove();
  const timeline=historyTimeline || $('timeline'),batching=!!historyTimeline,bottom=!batching&&timeline.scrollHeight-timeline.scrollTop-timeline.clientHeight<120;
  const previous=timeline.lastElementChild;
  if(entry.dataset.timestamp){
    const before=[...timeline.children].find(node=>node.dataset.timestamp&&compareTimelineEntries(entry,node)<0);
    if(before){
      const anchor=batching?null:[...timeline.children].find(node=>node.getBoundingClientRect().bottom>timeline.getBoundingClientRect().top),top=anchor?.getBoundingClientRect().top;
      timeline.insertBefore(entry,before);repairTimelineGroups(timeline);
      trimTimeline(timeline);
      timeline.querySelector('.message')?.classList.remove('continuation');
      if(!batching)window.OchatTimeline?.appended(entry,bottom);
      if(bottom)timeline.scrollTop=timeline.scrollHeight;
      else if(anchor?.isConnected)timeline.scrollTop+=anchor.getBoundingClientRect().top-top;
      return;
    }
  }
  if(entry.classList.contains('message')){
    const date=new Date(Number(entry.dataset.timestamp)),last=[...timeline.children].reverse().find(node=>node.classList.contains('message'));
    if(!last || new Date(Number(last.dataset.timestamp)).toDateString()!==date.toDateString()){
      const divider=el('div','day-divider',window.OchatChatRefresh?.day(date) || date.toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric',year:'numeric'}));
      divider.setAttribute('role','separator');if(previous?.classList.contains('unread-divider'))timeline.insertBefore(divider,previous);else timeline.append(divider);
    }
    const gap=Number(entry.dataset.timestamp)-Number(previous?.dataset.timestamp);
    entry.classList.toggle('continuation',entry.classList.contains('studio-text') && previous?.classList.contains('studio-text') && previous.dataset.peer===entry.dataset.peer && previous.dataset.room===entry.dataset.room && entry.dataset.hasReply!=='true' && !entry.classList.contains('mentions-you') && !entry.querySelector('.message-pin:not([hidden]),.edited-label:not([hidden])') && gap>=0 && gap<=120000 && new Date(Number(previous.dataset.timestamp)).toDateString()===date.toDateString());
  }
  timeline.append(entry);if(!batching)window.OchatTimeline?.appended(entry,bottom);
  trimTimeline(timeline);
  const first=timeline.querySelector('.message');if(first)first.classList.remove('continuation');
  if(bottom)timeline.scrollTop=timeline.scrollHeight;
}
const messageClock=new Intl.DateTimeFormat('en-US',{hour:'2-digit',minute:'2-digit',hour12:false});
const messageDate=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'});
function messageFrame(event) {
  const own=event.peer===state?.id,room=event.room || selectedRoom,person=peerDetails(event.peer,room,event.name);
  const row=el('article',`message${own?' own':''}`),avatar=el('button','avatar');avatar.type='button';
  profileAvatar(avatar,person.name,person.avatar_hash,event.peer);avatar.setAttribute('aria-label',`View ${person.name}'s profile`);avatar.onclick=()=>showPeer(event.peer,event.name,room,avatar);row.append(avatar);
  row.dataset.room=room || '';row.dataset.peer=event.peer;row.dataset.timestamp=event.timestamp || Date.now();row.setAttribute('aria-label',`Message from ${own?'you':event.name}, ${(window.OchatProductivity?.date(Number(row.dataset.timestamp)) || messageDate.format(new Date(Number(row.dataset.timestamp))))}`);
  const body=el('div','message-body'),header=el('div','message-header'),author=el('button','message-author',own?'You':event.name);
  author.setAttribute('translate','no');
  author.type='button';author.setAttribute('aria-label',`View ${own?'your':event.name+"'s"} profile`);author.onclick=()=>showPeer(event.peer,event.name,room,author);
  const time=el('time','',(window.OchatProductivity?.date(event.timestamp || Date.now(),'time') || messageClock.format(new Date(event.timestamp || Date.now()))));time.title=(window.OchatProductivity?.date(event.timestamp || Date.now()) || messageDate.format(new Date(event.timestamp || Date.now())));
  header.append(author,time);body.append(header);row.append(body);window.OchatPresence?.decorateMessage(row);return {row,body};
}
function customImage(reference, container) {
  const generation = sessionGeneration;
  const assetEpoch = assetGeneration;
  const fallback = el('span','emoji-fallback',`:${reference.name}:`); fallback.dataset.emojiHash = reference.hash; fallback.dataset.emojiName = reference.name; container.append(fallback);
  const ready = data => { if (!data || !unlocked || generation !== sessionGeneration || assetEpoch !== assetGeneration || !fallback.parentNode) return; const image = el('img','custom-emoji'); image.src = data; image.alt = `:${reference.name}:`; image.title = image.alt; image.width = 24; image.height = 24; fallback.replaceChildren(image); };
  if (assets.has(reference.hash)) ready(assets.get(reference.hash)); else {
    if (!assetLoads.has(reference.hash)) assetLoads.set(reference.hash,invoke('emoji_asset',{hash:reference.hash}).then(data => { if (data && unlocked && generation === sessionGeneration && assetEpoch === assetGeneration) assets.set(reference.hash,data); return data; }).catch(() => null).finally(() => assetLoads.delete(reference.hash)));
    assetLoads.get(reference.hash).then(ready);
  }
}
function messageLinks(text) {
  const links=[];
  for(const match of text.matchAll(/https?:\/\/[^\s<>"\u0000-\u001f]+/gi)) {
    let value=match[0].replace(/[.,!?;:'\u2019\u201d]+$/g,'');
    for(const [open,close] of [['(',')'],['[',']'],['{','}']])while(value.endsWith(close) && value.split(close).length>value.split(open).length)value=value.slice(0,-1);
    try {const url=new URL(value);if(['https:','http:'].includes(url.protocol) && url.hostname && !url.username && !url.password && value.length<=8192)links.push({value,url:url.href,index:match.index});}catch{}
  }
  return links;
}
function linkAnchor(url,label,className='message-link') {
  const anchor=el('a',className,label);
  const open=event=>{event.preventDefault();openExternalLink(url).catch(error=>toast(error || 'Could not open the link in your browser.'));};
  if(window.OchatMobile?.ios&&settings?.tor_enabled){
    // WKWebView can preview a real href on long press before click handling.
    anchor.setAttribute('role','link');
    anchor.tabIndex=0;
    anchor.onkeydown=event=>{if(event.key==='Enter'&&!event.repeat)open(event);};
  }else{
    anchor.href=url;anchor.target='_blank';anchor.rel='noopener noreferrer';
  }
  anchor.title=`Open in browser · ${new URL(url).hostname}`;
  anchor.onclick=open;
  anchor.onauxclick=event=>{if(event.button===1)open(event);};
  anchor.oncontextmenu=event=>{if(settings?.tor_enabled)open(event);};
  return anchor;
}
function appendRichText(container,text,references,mentions) {
  const mapping=new Map(references.map(r=>[r.name,r])),pattern=/:([a-z0-9_]{2,32}):/g;let start=0;
  for(const match of text.matchAll(pattern)){appendMentionText(container,text.slice(start,match.index),mentions);const reference=mapping.get(match[1]);if(reference)customImage(reference,container);else container.append(document.createTextNode(match[0]));start=match.index+match[0].length;}
  appendMentionText(container,text.slice(start),mentions);
}
function appendPlainTextWithEmojis(container,text,references=[],mentions=[]) {
  const append=value=>{
    const plain=chunk=>appendRichText(container,chunk,references,mentions);
    if(value.includes('ochat') && window.OchatInvitations)window.OchatInvitations.append(container,value,plain);
    else plain(value);
  };
  let start=0;
  for(const link of messageLinks(text)){append(text.slice(start,link.index));container.append(linkAnchor(link.url,link.value));start=link.index+link.value.length;}
  append(text.slice(start));
}
function appendTextWithEmojis(container,text,references=[],mentions=[]) {
  if(window.OchatRichText)window.OchatRichText.render(container,text,(target,value)=>appendPlainTextWithEmojis(target,value,references,mentions));
  else appendPlainTextWithEmojis(container,text,references,mentions);
}
function appendLinkPreviews(body,text) {
  const previewText=window.OchatRichText?.previewText(text)??text;
  const urls=[...new Set(messageLinks(previewText).map(link=>link.url))].slice(0,2);
  for(const url of urls){
    const card=el('aside','link-preview'),host=el('small','link-site',new URL(url).hostname),title=linkAnchor(url,new URL(url).hostname,'link-title'),description=el('p','link-description'),button=el('button','text-button','Load preview');
    description.dataset.hint='';description.textContent='Loading the preview may reveal your IP address to this site.';host.translate=false;title.translate=false;title.hidden=true;button.type='button';button.title='Contacts this website and its image host. Tor applies only when enabled; Iroh relays do not hide your web traffic.';card.append(host,title,description,button);body.append(card);
    let loading=false;
    card._load=async(manual=false)=>{
      if(loading || !unlocked || !card.isConnected || (!manual && !(settings?.link_previews===true && settings?.link_preview_consent===true)))return;loading=true;button.disabled=true;button.textContent='Loading…';
      const generation=sessionGeneration,epoch=previewEpoch;
      try {
        if(!previewCache.has(url)){const request=invoke('link_preview',{url,userActivated:manual===true}).catch(error=>{if(previewCache.get(url)===request)previewCache.delete(url);throw error;});previewCache.set(url,request);if(previewCache.size>64)previewCache.delete(previewCache.keys().next().value);}
        const result=await previewCache.get(url);
        if(!unlocked || generation!==sessionGeneration || epoch!==previewEpoch || !card.isConnected)return;
        const bottom=atBottom();title.hidden=!result.title;title.textContent=result.title||'';delete description.dataset.hint;description.translate=false;description.textContent=result.description || '';description.hidden=!result.description;
        if(typeof result.image==='string' && /^data:image\/(jpeg|png|gif|webp);base64,/.test(result.image)){
          const anchor=linkAnchor(url,'','link-image'),image=el('img','');image.src=result.image;image.alt='Website preview';image.width=640;image.height=360;anchor.append(image);card.append(anchor);
        }
        button.remove();card._load=null;if(bottom)$('timeline').scrollTop=$('timeline').scrollHeight;
      }catch{
        if(!unlocked || generation!==sessionGeneration || epoch!==previewEpoch || !card.isConnected)return;
        description.textContent='Preview unavailable. You can still open the link.';button.textContent='Retry preview';button.disabled=false;loading=false;
      }
    };
    card._reset=()=>{if(!card._load)return;loading=false;button.disabled=false;button.textContent='Load preview';};button.onclick=()=>card._load?.(true);
    if(settings?.link_previews===true && settings?.link_preview_consent===true){if(previewObserver)previewObserver.observe(card);else queueMicrotask(()=>card._load?.());}
  }
}
function addMessage(event,animate=false) { const key = `${event.peer}:${event.id}`; if (shownMessages.has(key)) return false; shownMessages.add(key); const {row,body} = messageFrame(event),bubble = el('div','bubble'); cacheMessage(messageKey(event.room || selectedRoom,event),event);row.classList.add('studio-text');row.dataset.hasReply=String(!!event.reply_to);row.dataset.peer=event.peer;row.dataset.messageId=event.id;row.dataset.timestamp=event.timestamp || Date.now();row.classList.toggle('unread',isUnread(event));row.classList.toggle('mentions-you',(event.mentions || []).some(mention=>mention.peer===state?.id));if(isUnread(event) && !(historyTimeline || $('timeline')).querySelector('.unread-divider'))appendEntry(el('div','unread-divider','New messages'));if(event.reply_to && !event.deleted)body.append(replyQuote(event.room || selectedRoom,event.reply_to));if(event.deleted || !window.OchatPersonalization?.image(bubble,event))appendTextWithEmojis(bubble,event.deleted?'Message deleted':event.text,event.deleted?[]:event.emojis,event.deleted?[]:event.mentions); body.append(bubble);if(!event.deleted)appendLinkPreviews(body,event.text);const reply=el('button','text-button reply-action','Reply');reply.type='button';reply.setAttribute('aria-label',`Reply to ${event.name}`);reply.onclick=()=>beginReply(event);body.append(reply); enhanceMessage(row,event); appendEntry(row);if(animate)window.OchatChatRefresh?.announce(row);window.OchatPresentation?.messageAdded(row,animate);scheduleRead();return true; }
function addJoinNotice(event) {
  const key = `presence:${event.peer}:${event.id}`;
  if (shownMessages.has(key)) return;
  shownMessages.add(key);
  const receivedDate = new Date(event.timestamp ?? Date.now());
  const date = Number.isFinite(receivedDate.getTime()) ? receivedDate : new Date();
  const row = el('div','system-message member-join');
  row.dataset.kind=event.type==='member_left'?'left':'joined';
  row.dataset.name=event.name;
  const time = el('time','join-time',date.toLocaleTimeString(document.documentElement.lang||'en',{hour:'2-digit',minute:'2-digit',hour12:settings?.workspace?.hour_cycle==='12'}));
  time.dateTime = date.toISOString();
  time.title = date.toLocaleString(document.documentElement.lang||'en');
  row.append(el('span','',`${event.peer === state?.id ? 'You' : event.name} ${row.dataset.kind} the room.`),time);
  row.title = time.title;
  row.dataset.timestamp=date.getTime();row.dataset.peer=event.peer;row.dataset.noticeId=event.id || key;
  appendEntry(row);
}
// Audio and video go to encrypted app storage; anything else, or a file that turns out not to be playable, asks where to save.
async function acceptFile(scope,accept) {
  if (accept.dataset.inlineMedia) {
    try { return await invoke('receive_chat_media',scope); }
    catch (error) { if (/cannot be played in chat/.test(String(error))) { delete accept.dataset.inlineMedia; accept.textContent = 'Save file…'; } throw error; }
  }
  return (!window.OchatMobile && await invoke('resume_transfer',scope)) || await invoke('receive_file',scope);
}
function attachHistoryMedia(){
  // History rendering yields between batches. A media player can only
  // initialize once its card has moved out of the detached fragment.
  for(const card of $('timeline').querySelectorAll('.file-card')){
    if(!card._pendingMedia)continue;
    window.OchatChatMedia?.attach(card,card._pendingMedia);
    delete card._pendingMedia;
  }
}
function addFile(event,live) {
  const {offer,peer}=event,room=event.room || selectedRoom,scope={room,peer,id:offer.id};
  const voiceMessage=offer.name==='Voice message.wav';
  const declined=event.resolved==='declined',received=event.resolved==='received';
  event={...event,room,id:offer.id,channel:eventChannel(event),timestamp:event.timestamp||Date.now()};
  if(voiceMessage || event.deleted){
    event={...event,text:'',emojis:[],mentions:[]};
    if(event.deleted)return addMessage(event,live);
  }
  const key=peer+':'+offer.id;
  if(shownMessages.has(key))return false;
  shownMessages.add(key);
  const {row,body}=messageFrame(event),card=el('div','file-card');
  row.dataset.fileId=card.dataset.fileId=offer.id;
  card.dataset.peer=peer;card.dataset.outgoing=String(event.outgoing);
  if(event.resolved)card.dataset.resolved=event.resolved;
  if(voiceMessage && !declined)card.classList.add('voice-message-card');
  const label=voiceMessage?'Voice message':offer.name;
  card.append(el('strong','file-name',label),el('small','file-size',size(offer.size)));
  const pending=live || liveOffers.has(messageKey(room,scope));
  const status=el('div','file-progress',declined?'File declined':received?'Received and verified':event.outgoing?'Offered to participants':pending?'Waiting for your approval':'Saved file offer · download may no longer be available');
  card.append(status,el('div','file-recipients'));
  function saveMobileCopy(){
    if(!window.OchatMobile || event.outgoing || voiceMessage || card.querySelector('.mobile-save'))return;
    const save=el('button','secondary mobile-save',uiCopy('Save a copy','Enregistrer une copie'));
    save.onclick=()=>action(save,async()=>{
      if(await invoke('save_chat_media',{...scope,name:offer.name}))toast(uiCopy('Copy saved','Copie enregistrée'));
    });
    card.append(save);
  }
  if(received && !declined)saveMobileCopy();
  else if(window.OchatMobile && !event.outgoing && !declined)card._saveMobileCopy=saveMobileCopy;
  if(!event.outgoing && !declined && !received && isActiveRoom()){
    const actions=el('div','file-actions'),inlineMedia=window.OchatChatMedia?.storesInline(offer);
    const accept=el('button','primary',inlineMedia?(voiceMessage?'Load voice message':'Download'):'Save file…');
    const reject=el('button','secondary','Decline'),restart=el('button','secondary restart-download','Restart download…');
    if(inlineMedia)accept.dataset.inlineMedia='true';
    restart.hidden=true;
    const generation=sessionGeneration;
    const decide=(button,operation)=>action(button,async()=>{
      if(!unlocked || generation!==sessionGeneration || !card.isConnected)return;
      for(const control of actions.children)control.disabled=true;
      try{
        if(!await operation() || !unlocked || generation!==sessionGeneration)return;
        actions.remove();liveOffers.delete(messageKey(room,scope));
        card.dataset.resolved=button===reject?'declined':'received';
        if(button===reject){
          window.OchatProductivity?.declined?.(scope);
          status.textContent='File declined';
          if(voiceMessage){
            const notice=el('div','file-card');
            notice.append(el('strong','',label),status);
            card.replaceWith(notice);window.OchatChatMedia?.remove(card);
          }
        }else {status.textContent='Received and verified';saveMobileCopy();}
      }finally{for(const control of actions.children)control.disabled=false;}
    });
    accept.onclick=()=>decide(accept,()=>acceptFile(scope,accept));
    reject.onclick=()=>decide(reject,async()=>{
      await invoke('cancel_transfer',scope);
      if(!unlocked || generation!==sessionGeneration)return false;
      await invoke('reject_file',scope);
      return true;
    });
    restart.onclick=()=>decide(restart,async()=>{
      await invoke('cancel_transfer',scope);
      return unlocked && generation===sessionGeneration && await invoke('receive_file',scope);
    });
    actions.append(accept,restart,reject);card.append(actions);
  }
  if(voiceMessage){
    const bubble=el('div','bubble voice-note-bubble');
    bubble.append(card);body.append(bubble);row.dataset.messageId=offer.id;
    cacheMessage(messageKey(room,event),event);enhanceMessage(row,event);
  }else body.append(card);
  appendEntry(row);
  if(!declined){
    const source={...scope,name:offer.name,size:offer.size};
    if(historyTimeline)card._pendingMedia=source;
    else window.OchatChatMedia?.attach(card,source);
  }
}
function filePeerStatus(card,peer,name,status) {
  const list = card.querySelector('.file-recipients'); let row = [...list.children].find(row => row.classList.contains('file-recipient') && row.dataset.peer === peer);
  if (!row) { row = el('div','file-recipient'); row.dataset.peer = peer; list.append(row); }
  row.textContent = `${name} · ${status}`;
}
function fileDecision(event) {
  for(const card of $('timeline').querySelectorAll('.file-card[data-outgoing="true"]')){
    if(card.dataset.fileId!==event.id)continue;
    const label=event.accepted?'Accepted':'Declined';
    filePeerStatus(card,event.peer,event.name,window.OchatI18n?.t(label) || label);
  }
}
function transfer(event) {
  const labels={sending:'Sending',receiving:'Receiving',received:'Received and verified',sent:'Received and verified',failed:'Transfer interrupted or verification failed',paused:'Paused · click Resume download to continue'};
  const verifying=event.total>0 && event.bytes===event.total && ['receiving','sending'].includes(event.status);
  const text=verifying?(event.status==='receiving'?'Verifying integrity…':'Waiting for verification…'):labels[event.status] || event.status;
  const status=`${window.OchatI18n?.t(text) || text} · ${size(event.bytes)} / ${size(event.total)}`;
  if(event.status==='received')liveOffers.delete(messageKey(event.room,event));
  for(const card of $('timeline').querySelectorAll('.file-card')){
    if(card.dataset.fileId!==event.id || card.dataset.resolved)continue;
    if(card.dataset.outgoing==='true'){
      filePeerStatus(card,event.peer,event.name || event.peer,status);
      window.OchatChatRefresh?.progress(card,event,true);
      card.querySelector('.file-progress').textContent='Delivery by participant';
      continue;
    }
    if(card.dataset.peer!==event.peer)continue;
    window.OchatChatRefresh?.progress(card,event,false);
    card.querySelector('.file-progress').textContent=`${event.name || event.peer} · ${status}`;
    if(event.status==='paused'){
      const restart=card.querySelector('.restart-download');if(restart&&!window.OchatMobile)restart.hidden=false;
      const resume=card.querySelector('.file-actions .primary');if(resume)resume.textContent=window.OchatMobile?uiCopy('Restart download','Relancer le téléchargement'):'Resume download';
    }
    if(event.status==='received'){
      card.dataset.resolved='received';
      card.querySelector('.file-actions')?.remove();
      card._saveMobileCopy?.();
      window.OchatChatMedia?.received(card);
    }
  }
}

function stopTyping() { clearTimeout(typingTimer); clearInterval(typingPulse); typingPulse = null; if (unlocked && state?.room) invoke('set_typing',{active:false,room:selectedRoom,channel:selectedChannel()}).catch(() => {}); }
function onInput() { updateMentions(); $('message').style.height = 'auto'; $('message').style.height = `${Math.min($('message').scrollHeight,130)}px`; renderComposer(); clearTimeout(typingTimer); if (!isActiveRoom() || !$('message').value.trim()) { stopTyping(); return; } invoke('set_typing',{active:true,room:selectedRoom,channel:selectedChannel()}).catch(() => {}); if (!typingPulse) typingPulse = setInterval(() => { if (unlocked && isActiveRoom() && $('message').value.trim()) invoke('set_typing',{active:true,room:selectedRoom,channel:selectedChannel()}).catch(() => {}); },2000); typingTimer = setTimeout(stopTyping,2000); }
function renderCall() { window.OchatCalls?.render?.(); }
// Browser navigation leaves Ochat's Tor transport and requires an explicit choice.
let externalLinkChoice=null;
async function openExternalLink(url){
  if(!unlocked)return;
  if(!settings?.tor_enabled)return invoke('open_link',{url});
  externalLinkChoice={url,generation:sessionGeneration};
  $('external-link-url').textContent=url;show('external-link-dialog');
}
$('external-link-dialog').addEventListener('close',()=>{externalLinkChoice=null;$('external-link-url').textContent='';});
$('external-link-copy').onclick=()=>action($('external-link-copy'),async()=>{
  const choice=externalLinkChoice;
  if(!choice||!unlocked||choice.generation!==sessionGeneration)return;
  if(window.OchatMobile)await invoke('copy_text',{text:choice.url});
  else await navigator.clipboard.writeText(choice.url);
  if(unlocked&&choice.generation===sessionGeneration){
    $('external-link-dialog').close();
    toast('Link copied. Open it in a browser configured for Tor if needed.');
  }
});
$('external-link-open').onclick=()=>action($('external-link-open'),async()=>{const choice=externalLinkChoice;if(!choice||!unlocked||choice.generation!==sessionGeneration)return;await invoke('open_link',{url:choice.url,torBrowserConfirmed:true});if(unlocked&&choice.generation===sessionGeneration)$('external-link-dialog').close();});

function readSettings() { if(!/^#[0-9a-fA-F]{6}$/.test($('accent-hex').value))throw new Error('Use an accent color in #RRGGBB format');return {...settings,...(window.OchatUpdates?.read() || {}),...(window.OchatProductivity?.read() || {}),...(window.OchatPersonalization?.read() || {}),...(window.OchatFeatures?.readShortcuts() || {}),read_receipts:$('read-receipts').checked,accent_color:$('accent-hex').value.toUpperCase(),desktop_notifications:$('desktop-notifications').checked,hide_notification_identity:$('hide-notification-identity').checked,notification_previews:$('notification-previews').checked,notification_scope:$('notification-scope').value,theme:$('theme-choice').value,audio:{noise_profile:$('noise-profile').value,automatic_sensitivity:$('automatic-sensitivity').checked,voice_threshold:Number($('voice-threshold').value),push_to_talk:$('voice-mode').value==='ptt',talk_key:$('talk-key').value,input_device:window.OchatMobile?settings.audio.input_device||null:$('input-device').value||null,output_device:window.OchatMobile?settings.audio.output_device||null:$('output-device').value||null,input_volume:Number($('input-volume').value)/100,output_volume:Number($('output-volume').value)/100,noise_suppression:$('noise-profile').value!=='off',echo_cancellation:$('echo-cancellation').checked,automatic_gain:$('automatic-gain').checked},link_previews:$('link-previews').checked,link_preview_consent:$('link-previews').checked,message_sound:$('message-sound').checked,voice_join_sound:$('voice-join-sound').checked,voice_leave_sound:$('voice-leave-sound').checked,screen_share_sound:$('screen-share-sound').checked,ringtone:$('ringtone').checked,sound_volume:Number($('sound-volume').value)/100}; }
function fillSettings() { window.OchatDiscordWebhook?.fill(); window.OchatUpdates?.fill(settings); window.OchatProductivity?.fill(); $('noise-profile').value=settings.audio.noise_suppression===false?'off':settings.audio.noise_profile || 'balanced';$('automatic-sensitivity').checked=settings.audio.automatic_sensitivity!==false;$('voice-threshold').value=settings.audio.voice_threshold || 0.02;$('voice-threshold').disabled=settings.audio.automatic_sensitivity!==false;updateVoiceSensitivity();window.OchatFeatures?.fillShortcuts(settings);$('read-receipts').checked=!!settings.read_receipts;$('settings-save').disabled=false;$('accent-color').value=settings.accent_color || '#007AFF';$('accent-hex').value=(settings.accent_color || '#007AFF').toUpperCase();$('accent-error').textContent='';$('voice-mode').value=settings.audio.push_to_talk?'ptt':'open';$('talk-key').value=settings.audio.talk_key || 'Space'; $('desktop-notifications').checked = settings.desktop_notifications !== false; $('notification-test-status').textContent='';$('hide-notification-identity').checked=!!settings.hide_notification_identity;syncPreviewControl(); $('notification-previews').checked = !!settings.notification_previews; $('notification-scope').value = settings.notification_scope || 'mentions_and_direct'; profileAvatar($('profile-photo-preview'),state.name,state.avatar_hash,state.id);window.OchatProfiles?.settings(state); $('remove-profile-photo').hidden = !state.avatar_hash; $('theme-choice').value = settings.theme; $('input-volume').value = Math.round(settings.audio.input_volume*100); $('output-volume').value = Math.round(settings.audio.output_volume*100); $('noise-suppression').checked = settings.audio.noise_suppression; $('echo-cancellation').checked = settings.audio.echo_cancellation; $('automatic-gain').checked = settings.audio.automatic_gain; $('link-previews').checked=settings.link_previews===true && settings.link_preview_consent===true;$('message-sound').checked = settings.message_sound;$('voice-join-sound').checked=settings.voice_join_sound!==false;$('voice-leave-sound').checked=settings.voice_leave_sound!==false;$('screen-share-sound').checked=settings.screen_share_sound!==false; $('ringtone').checked = settings.ringtone; $('sound-volume').value = Math.round(settings.sound_volume*100); $('identity-value').value = state.id; updateRangeLabels(); }
function updateRangeLabels() { for (const id of ['input-volume','output-volume','sound-volume']) $(`${id}-label`).textContent = `${$(id).value}%`; }
function translateDeviceOptions(){
  const localize=value=>window.OchatI18n?.t(value)??value;
  for(const id of ['input-device','output-device']){
    for(const option of $(id).options){
      if(option.dataset.deviceLabel)option.textContent=localize(option.dataset.deviceLabel);
      if(option.dataset.defaultName)option.textContent=option.dataset.defaultName+' '+localize('(default)');
    }
  }
}
window.addEventListener('ochat-language',translateDeviceOptions);
function deviceLabel(text,value){
  const option=el('option','',text);
  option.dataset.deviceLabel=text;
  option.value=value;
  return option;
}
async function refreshDevices(initial=false) {
  const generation=sessionGeneration;
  const selectors=[['input-device',true,settings.audio.input_device],['output-device',false,settings.audio.output_device]];
  if(initial){
    // A prior Cancel must not carry a different device into the next Save.
    for(const [id,,selected] of selectors){
      $(id).replaceChildren(deviceLabel('System default',''));
      if(selected)$(id).append(deviceLabel('Loading device…',selected));
      $(id).value=selected||'';
    }
    translateDeviceOptions();
  }
  const list=await invoke('audio_devices');
  if(!unlocked||generation!==sessionGeneration||!settings||!$('settings-dialog').open)return;
  $('microphone-permission-hint').hidden=!/Macintosh|Mac OS X/.test(navigator.userAgent)||list.some(device=>device.input);
  for(const [id,input] of selectors){
    const select=$(id),value=select.value;
    select.replaceChildren(deviceLabel('System default',''));
    for(const device of list.filter(device=>device.input===input)){
      const option=el('option','',device.name);
      option.value=device.id;
      if(device.is_default)option.dataset.defaultName=device.name;
      select.append(option);
    }
    if(value&&!list.some(device=>device.input===input&&device.id===value)){
      select.append(deviceLabel('Unavailable device — choose another',value));
    }
    select.value=value;
  }
  translateDeviceOptions();
}
let microphoneTestRevision=0,mobileMicTest='idle';
function stopSettingsMicrophoneTest(){
  ++microphoneTestRevision;
  if(window.OchatMobile){
    if(mobileMicTest==='idle')return;
    mobileMicTest='idle';
    $('microphone-level').value=0;
    $('stop-test').hidden=true;
    $('test-microphone').disabled=false;
    $('test-description').textContent='Records five seconds locally, then plays Original followed by Processed audio. Nothing is sent or saved.';
  }
  if(unlocked)return invoke('stop_microphone_test').catch(()=>{});
}
function stopAudioPoll() { clearInterval(audioPoll); audioPoll = null; stopSettingsMicrophoneTest(); }
async function openSettings(section=window.OchatPersonalization?.hasBioDraft()?'profile':'appearance') {
  if(!unlocked)return;
  if($('settings-dialog').open){window.OchatSettings?.select(section);return;}
  const generation = sessionGeneration, next = await invoke('get_settings');
  if (!unlocked || generation !== sessionGeneration) return;
  if($('settings-dialog').open)return;
  settings = next; fillSettings();
  $('settings-error').textContent='';
  delete $('settings-error').dataset.bio;
  validateSettingsForm();
  window.OchatPersonalization?.settingsOpened();
  show('settings-dialog');
  window.OchatSettings?.select(section);
  if (!window.OchatMobile) await refreshDevices(true);
  if (!unlocked || generation !== sessionGeneration || !$('settings-dialog').open) return;
  clearInterval(audioPoll); audioPoll = setInterval(async () => {
    if (!unlocked || !$('settings-dialog').open) return;
    if (window.OchatMobile && mobileMicTest!=='active') return;
    const revision=microphoneTestRevision;
    try {
      const status = await invoke('audio_status');
      if (!unlocked || generation !== sessionGeneration || revision!==microphoneTestRevision || !$('settings-dialog').open) return;
      if (window.OchatMobile && !status.testing) mobileMicTest='idle';
      $('microphone-level').value = status.level;if($('microphone-detection'))$('microphone-detection').textContent=status.speaking?'Speech detected':'Waiting for speech'; $('stop-test').hidden = !status.testing;
      $('test-microphone').disabled = status.testing || state.voice || !!state.call;
      $('test-description').textContent = status.testing ? (status.phase===2?'Original microphone audio…':status.phase===3?'Processed microphone audio…':'Recording five seconds locally…') : 'Records five seconds locally, then plays Original followed by Processed audio. Nothing is sent or saved.';
    } catch {}
  },100);
}

function bindWelcome() { $('welcome-create')?.addEventListener('click',() => requestNewRoom()); $('welcome-join')?.addEventListener('click',() => requestJoin()); }
function requestNewRoom(direct = false) {
  const t=value=>window.OchatI18n?.t(value)??value;
  creatingDirect=direct;
  $('room-name').value='';
  $('room-name').placeholder=t('New conversation');
  $('create-room-title').textContent=t(direct?'Invite one person':'New group');
  $('room-name-label').textContent=direct?'Invitation name':'Group name';
  $('room-kind-description').textContent=direct?'Share the invitation with one person. To message an existing friend, use Message in Conversations → Friends.':'Invite people to a shared conversation. No participant limit is set.';
  $('create-form').querySelector('[type="submit"]').textContent=direct?'Create invitation':'Create group';
  show('create-dialog');
}
function requestJoin() { show('join-dialog'); }
function requestForgetRoom(room) {
  if(!room || !unlocked || deletedRooms.has(room))return;
  const name=conversationContext(room).title;
  confirm(uiCopy('Delete “'+name+'” from this device?','Supprimer « '+name+' » de cet appareil ?'),
    uiCopy('This permanently deletes this conversation, saved messages and shared emoji here. It ends the call. Other participants keep their copies. Your downloads and friends are kept.',
      'La conversation, son historique et ses émojis seront effacés définitivement ici. L’appel prendra fin. Vos amis, les téléchargements et les autres copies seront conservés.'),
    'Delete from this device', async()=>{
    const generation=sessionGeneration;
    await invoke('forget_room',{room});
    if(!unlocked || generation!==sessionGeneration)return;
    if(!deletedRooms.has(room))await handleEvent({type:'room_forgotten',room});
  });
}
document.querySelectorAll('.close-dialog').forEach(button => button.addEventListener('click',() => button.closest('dialog').close()));
document.querySelectorAll('dialog').forEach(dialog=>dialog.addEventListener('close',()=>{if(dialog.open)return;const target=dialogReturnFocus.get(dialog.id);dialogReturnFocus.delete(dialog.id);if(target?.isConnected && !target.disabled && !hasBlockingDialog())target.focus({preventScroll:true});}));
$('confirm-action').onclick = () => action($('confirm-action'),async () => { const callback = confirmCallback; confirmCallback = null; $('confirm-dialog').close(); if (callback) await callback(); });
$('auth-dialog').addEventListener('cancel',event => event.preventDefault());
$('create-account-form').onsubmit = event => { event.preventDefault(); formAction(event.currentTarget,async () => { matchesPassword('create-password','create-password-confirm'); const generation = sessionGeneration; await completeAccount(await invoke('create_account',{name:$('account-name').value.trim(),password:$('create-password').value}), generation); }); };
$('unlock-form').onsubmit = event => { event.preventDefault(); formAction(event.currentTarget,unlockSession); };
$('auth-import').onclick = () => { clearPasswords(); setAuthMode('import'); };
$('auth-back').onclick = () => {
  if(importInProgress||window.OchatAccountRecovery?.back())return;
  if($('auth-dialog').dataset.mode==='import')invoke('clear_backup_selection').catch(()=>{});
  $('import-key').value = ''; clearPasswords(); setAuthMode(accountExists ? 'unlock' : 'create');
};
let backupSelected=false,backupSelectionRevision=0;
function resetBackupSelection(){
  ++backupSelectionRevision;
  backupSelected=false;
  $('backup-file-name').translate=true;
  $('backup-file-name').textContent=authText('No backup selected.');
  $('import-form').querySelector('[type=submit]').disabled=true;
}
$('choose-backup').onclick = () => action($('choose-backup'),async()=>{
  resetBackupSelection();
  const revision=backupSelectionRevision,submit=$('import-form').querySelector('[type=submit]');
  try{
    const name=await invoke('choose_backup');
    if(revision!==backupSelectionRevision||!name)return;
    backupSelected=true;
    $('backup-file-name').translate=false;
    $('backup-file-name').textContent=name;
  }catch(error){if(revision===backupSelectionRevision)throw error;}
  finally{if(revision===backupSelectionRevision)submit.disabled=!backupSelected;}
});
let importInProgress=false;
const importProgress=el('p','field-hint');
importProgress.id='import-progress';
importProgress.setAttribute('role','status');
importProgress.hidden=true;
$('import-form').querySelector('[type=submit]').before(importProgress);
$('import-form').onsubmit = event => {
  event.preventDefault();
  const form=event.currentTarget;
  if(importInProgress||!backupSelected)return;
  formAction(form,async()=>{
    matchesPassword('import-password','import-password-confirm');
    if(accountExists && !$('replace-account').checked)throw Error('Confirm replacement of the existing local account.');
    importInProgress=true;
    const controls=[...form.querySelectorAll('input,textarea,button:not([type=submit])'),$('auth-back')].map(n=>[n,n.disabled]);
    for(const [n] of controls)n.disabled=true;
    form.setAttribute('aria-busy','true');
    form.querySelector('[type=submit]').textContent=authText('Restoring your account…');
    importProgress.textContent=authText('Verifying and importing the backup. This step cannot be cancelled.');
    importProgress.hidden=false;
    importProgress.scrollIntoView?.({block:'nearest'});
    try{
      await invoke('import_backup',{recoveryKey:$('import-key').value.trim(),password:$('import-password').value,replace:$('replace-account').checked});
    }finally{
      importInProgress=false;
      importProgress.hidden=true;
      form.removeAttribute('aria-busy');
      for(const [n,disabled] of controls)n.disabled=disabled;
    }
    $('import-key').value='';
    clearPasswords();accountExists=true;setAuthMode('unlock');
    toast('Backup verified and imported. Unlock with your new local password.');
  });
};
const recoveryBackup=el('button','secondary full','Save an encrypted backup…');
recoveryBackup.id='recovery-backup';recoveryBackup.type='button';recoveryBackup.hidden=true;
$('recovery-confirm-row').after(recoveryBackup);
$('recovery-confirm').onchange = () => { $('recovery-done').disabled = recoveryBackup.disabled = !$('recovery-confirm').checked; };
$('recovery-backup').onclick = () => {
  if(!unlocked || !recoveryRequired || !$('recovery-confirm').checked)return;
  $('recovery-done').click();
  $('export-backup').click();
};
$('recovery-done').onclick = () => { $('recovery-value').value = ''; recoveryRequired = false; $('recovery-dialog').close(); };
$('recovery-dialog').addEventListener('cancel',event => { if (recoveryRequired) event.preventDefault(); else $('recovery-value').value = ''; });
$('recovery-dialog').addEventListener('close',() => { $('recovery-value').value = ''; });
$('copy-recovery').onclick = () => action($('copy-recovery'),async () => {
  await invoke('copy_text',{text:$('recovery-value').value});
  if (window.OchatMobile?.ios) {
    toast(uiCopy('Key copied on this iPhone for 60 seconds.', 'Clé copiée sur cet iPhone pour 60 secondes.'));
    return;
  }
  toast(window.OchatAndroid
    ? uiCopy('Recovery key copied. Clear your clipboard after use.', 'Clé de récupération copiée. Videz le presse-papiers après utilisation.')
    : 'Recovery key copied. Ochat clears it from the clipboard after 60 seconds if unchanged.');
});
$('new-room').onclick = () => requestNewRoom(); $('new-direct-chat').onclick = () => requestNewRoom(true); $('join-button').onclick = requestJoin; bindWelcome();
function showInvitationCode(value){
  const direct=state?.room?.capacity===2,dialog=$('invite-dialog');
  dialog.querySelector('h2').textContent=direct?'One-person invitation':'Group code';
  dialog.querySelector('.field-hint').textContent=direct
    ? 'This private conversation has space for one other person.'
    : 'This code has no expiry or use limit. Members can share it. For more control, create a revocable invitation.';
  if($('invite-with-limits'))$('invite-with-limits').hidden=direct;
  $('invitation-output').value=value;show('invite-dialog');
}
$('invite-dialog').addEventListener('close',()=>{if(!$('invite-dialog').open)$('invitation-output').value='';});
function enterRoom(event,create){
  event.preventDefault();
  formAction(event.currentTarget,()=>enterInvitation(create,$('invitation-input').value.trim()));
}
function enterInvitation(create,code){
  return changeSelection(async current=>{
    const invitation=create
      ?await invoke('create_room',{name:$('room-name').value.trim(),direct:creatingDirect})
      :await invoke('join_room',{invitation:code});
    if(!current())return false;
    const next=await invoke('snapshot');
    if(!current())return false;
    const id=next?.room?.id;
    if(!id)throw Error('This conversation is no longer available.');
    if(!create)deletedRooms.delete(id);
    await refreshRooms();
    if(!current() || deletedRooms.has(id))return false;
    setNavigationSection('rooms');
    activateConversation(id,next);
    await loadRoom(id);
    if(!current())return false;
    if(create){
      $('create-dialog').close();showInvitationCode(invitation);
    }else{
      $('invitation-input').value='';$('join-dialog').close();$('message').focus();
    }
  });
}
$('create-form').onsubmit=event=>enterRoom(event,true);
$('join-form').onsubmit=event=>enterRoom(event,false);
$('invite-button').onclick = () => action($('invite-button'),async () => {
  const generation=sessionGeneration,room=selectedRoom,value=await invoke('get_invitation');
  if(unlocked&&generation===sessionGeneration&&room===selectedRoom&&isActiveRoom())showInvitationCode(value);
});
$('copy-invite').onclick = () => action($('copy-invite'),async () => { await invoke('copy_text',{text:$('invitation-output').value}); toast('Invitation copied. Share it only with people you trust.'); });
$('leave-button').onclick = () => {
  const room=selectedRoom,generation=sessionGeneration,revision=selectionRevision;
  confirm(
  uiCopy('Leave “'+conversationContext(selectedRoom).title+'”?','Quitter « '+conversationContext(selectedRoom).title+' » ?'),
  uiCopy('The call will end. Encrypted history and emojis stay on this device. You can reconnect later.',
    'L’appel prendra fin. Votre historique chiffré et vos émojis restent sur cet appareil. Vous pourrez vous reconnecter.'),'Leave room',async () => {
    if(!unlocked||room!==selectedRoom||revision!==selectionRevision||generation!==sessionGeneration||!isActiveRoom())return;
    stopTyping();await invoke('leave_room',{room});
    if(unlocked&&room===selectedRoom&&generation===sessionGeneration){state=await invoke('snapshot');render();}
  });
};
$('reconnect-button').onclick = () => action($('reconnect-button'),()=>changeSelection(async current=>{
  const id=selectedRoom;
  await invoke('reopen_room',{id});
  if(!current())return false;
  const next=await invoke('snapshot');
  if(!current() || next?.room?.id!==id || deletedRooms.has(id))return false;
  activateConversation(id,next);
  await loadRoom(id);
}));
$('clear-history').onclick = () => { const room = selectedRoom,generation=sessionGeneration; confirm(
  uiCopy('Delete the history of “'+conversationContext(room).title+'” on this device?','Supprimer l’historique de « '+conversationContext(room).title+' » sur cet appareil ?'),
  uiCopy('Messages and thread drafts will be lost here. Other people keep their copies. This cannot be undone.',
    'Les messages et les brouillons de fils seront définitivement effacés ici. Les autres membres gardent leurs copies.'),'Delete history',async () => { await invoke('delete_history',{room});if(!unlocked || generation!==sessionGeneration)return;window.OchatFriendRecency?.clear(room);window.OchatWorkspace?.discardThreadDrafts(room);clearRoomScopes(room,[replyDrafts,readMarkers]);for(const key of messageCache.keys())if(key.startsWith(room+':'))messageCache.delete(key);if(selectedRoom===room)await loadRoom(room); }); };
$('delete-room').onclick = () => { const room = selectedRoom; confirm(
  uiCopy('Delete “'+conversationContext(room).title+'” for everyone?','Supprimer « '+conversationContext(room).title+' » pour tout le monde ?'),
  uiCopy('The group and its history will be permanently deleted as participants reconnect. Downloads and exports remain.',
    'Le groupe et son historique seront définitivement supprimés au fil des reconnexions. Les téléchargements et les exports seront conservés.'),'Delete room',async () => { await invoke('delete_room',{room}); }); };
$('forget-room').onclick=()=>requestForgetRoom(selectedRoom);
$('composer').onsubmit = event => {
  event.preventDefault();
  if(!unlocked || pendingSelection!==null || !$('message').value.trim())return;
  if(!selectedRoom){toast('Choose a conversation first. Your draft is kept.');return;}
  action($('send-button'),async()=>{
    const text=$('message').value,room=selectedRoom,channel=selectedChannel(),scope=draftKey(),session=sessionGeneration;
    const reply=replyDrafts.get(scope);
    const chosen=[...(chosenDraftEmojis.get(scope)?.values() || [])].filter(e=>text.includes(`:${e.name}:`));
    await invoke('send_text',{room,channel,text,emojis:chosen,mentions:mentionsForDraft(text),replyTo:reply?toolReference(reply):null});
    if(!unlocked || session!==sessionGeneration || deletedRooms.has(room))return;
    const visible=draftKey()===scope;
    if((visible?$('message').value:drafts.get(scope))!==text)return;
    drafts.delete(scope);chosenDraftEmojis.delete(scope);selectedMentions.delete(scope);
    if(replyDrafts.get(scope)===reply)replyDrafts.delete(scope);
    if(!visible)return;
    renderReply();$('message').value='';closeMentions();
    $('message').style.height='auto';stopTyping();$('message').focus();
  });
};
$('message').addEventListener('input',onInput);
$('message').addEventListener('blur',()=>{stopTyping();closeMentions();});
$('message').addEventListener('keydown',event => {
  if(event.isComposing)return;
  if(!$('mention-picker').hidden){
    if(['ArrowDown','ArrowUp'].includes(event.key)){
      event.preventDefault();
      mentionIndex=(mentionIndex+(event.key==='ArrowDown'?1:-1)+mentionOptions.length)%mentionOptions.length;
      renderMentionPicker();return;
    }
    if(['Enter','Tab'].includes(event.key)){event.preventDefault();chooseMention(mentionIndex);return;}
    if(event.key==='Escape'){event.preventDefault();closeMentions();return;}
  }
  // On phones, Enter inserts a newline. Send is an explicit button.
  if (!window.OchatMobile && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    if(!event.repeat)$('composer').requestSubmit();
  }
});
$('timeline').addEventListener('scroll',scheduleRead);window.addEventListener('focus',scheduleRead);document.addEventListener('focusin',scheduleRead);document.addEventListener('click',scheduleRead);$('conversation-panel').addEventListener('pointerdown',readOnPointer,true);
$('conversation-panel').addEventListener('click',event=>{
  if(window.OchatMobile || event.pointerType==='touch')readOnPointer(event);
},true);
$('conversation-panel').addEventListener('pointercancel',scheduleRead);
window.addEventListener('blur',()=>{pointerAttentionUntil=0;clearTimeout(readTimer);readTimer=null;reportView();});document.addEventListener('visibilitychange',()=>{reportView();scheduleRead();});
$('cancel-reply').onclick=()=>{replyDrafts.delete(draftKey());renderReply();$('message').focus();};
$('latest-messages').onclick=()=>action($('latest-messages'),()=>loadRoom(selectedRoom));
$('search-button').onclick=()=>{
  const back=searchReturn?.session===sessionGeneration?searchReturn:null;
  searchReturn=null;
  searchRoom=back?.room||selectedRoom;
  fillSearchChannels(searchRoom);searchGeneration++;
  $('search-results').replaceChildren();$('search-status').textContent='';
  $('search-query').value=back?.query||'';
  $('search-scope').value=(back?back.room:selectedRoom)?'room':'all';
  $('search-scope').querySelector('[value="room"]').disabled=!searchRoom;
  if(back?.channel&&[...$('search-channel').options].some(o=>o.value===back.channel))$('search-channel').value=back.channel;
  const filters=$('search-summary')?.parentElement;
  if(filters)filters.open=false;
  searchSummary();
  $('search-next').hidden=$('search-previous').hidden=true;
  show('search-dialog');$('search-query').focus();
  if(back)runSearch(back.offset);
};
$('search-form').onsubmit=event=>{event.preventDefault();runSearch();};
$('search-query').oninput=()=>{searchGeneration++;$('search-results').replaceChildren();$('search-status').textContent='';$('search-next').hidden=$('search-previous').hidden=true;};
$('search-scope').onchange=()=>{searchGeneration++;searchSummary();if($('search-query').value.trim())runSearch();};
$('search-next').onclick=()=>runSearch(searchOffset+50);$('search-previous').onclick=()=>runSearch(Math.max(0,searchOffset-50));
$('search-dialog').addEventListener('close',()=>{searchGeneration++;$('search-query').value='';$('search-results').replaceChildren();$('search-status').textContent='';});
$('room-notifications-button').onclick=()=>action($('room-notifications-button'),async()=>{
  const room=selectedRoom,generation=sessionGeneration,next=await invoke('get_settings');if(!unlocked || generation!==sessionGeneration || room!==selectedRoom || deletedRooms.has(room))return;
  settings=next;notificationRoom=room;$('room-notifications-dialog').dataset.parentRoom=room;$('notification-target').value='room';const channel=channelContextFor(room)?.channels?.find(c=>c.id===selectedChannel(room));$('notification-target').options[1].disabled=!channel;const preference=settings.room_notifications?.[room] || {};
  $('room-notifications-name').textContent=conversationContext(room).title;$('room-notification-scope').value=preference.scope || 'inherit';
  for(const [id,key] of [['sound','sound'],['preview','previews'],['ring','ringtone']])$('room-notification-'+id).value=preference[key]==null?'inherit':preference[key]?'on':'off';
  updateNotificationSummary();
  $('room-notifications-error').textContent='';show('room-notifications-dialog');
});
$('room-notifications-save').onclick=()=>action($('room-notifications-save'),async()=>{
  const room=notificationRoom,generation=sessionGeneration;if(!room || deletedRooms.has(room))return;
  const preference={scope:$('room-notification-scope').value==='inherit'?null:$('room-notification-scope').value};
  for(const [id,key] of [['sound','sound'],['preview','previews'],['ring','ringtone']]){
    const value=$('room-notification-'+id).value;
    preference[key]=value==='inherit'?null:value==='on';
  }
  const pause=window.OchatProductivity?.notificationPause?.();
  if(pause!=null)preference.snoozed_until=pause;
  const next=await invoke('get_settings');if(!unlocked || generation!==sessionGeneration || room!==notificationRoom || !$('room-notifications-dialog').open || deletedRooms.has(room))return;
  next.room_notifications={...next.room_notifications,[room]:{...next.room_notifications?.[room],...preference}};
  try{await invoke('save_settings',{settings:next});if(!unlocked || generation!==sessionGeneration)return;settings=next;$('room-notifications-dialog').close();}catch(error){$('room-notifications-error').textContent=String(error);}
});
document.addEventListener('keydown',event=>{
  if(event.code===(settings?.audio.talk_key || 'Space') && !event.repeat && !event.isComposing && !editableTarget(event.target) && pressTalk('key'))event.preventDefault();
},true);
document.addEventListener('keyup',event=>{if(talkSource==='key' && event.code===(settings?.audio.talk_key || 'Space')){event.preventDefault();releaseTalk();}},true);
$('talk-button').addEventListener('pointerdown',event=>{if(event.button!==0)return;if(pressTalk('pointer')){event.preventDefault();$('talk-button').setPointerCapture?.(event.pointerId);}});
for(const event of ['pointerup','pointercancel','lostpointercapture'])$('talk-button').addEventListener(event,releaseTalk);
$('talk-button').addEventListener('keydown',event=>{if(['Space','Enter'].includes(event.code) && !event.repeat){event.preventDefault();pressTalk('button-key');}});
$('talk-button').addEventListener('keyup',event=>{if(talkSource==='button-key' && ['Space','Enter'].includes(event.code)){event.preventDefault();releaseTalk();}});
window.addEventListener('blur',releaseTalk);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')releaseTalk();});document.addEventListener('focusin',event=>{if(editableTarget(event.target))releaseTalk();});window.addEventListener('pagehide',releaseTalk);
// Capture the reply and conversation before any chooser or asynchronous read.
async function invokeImage(command,args={}) {
  const room=args.room || selectedRoom,channel=args.channel ?? selectedChannel(room),scope=draftKey(room,channel),generation=sessionGeneration;
  const reference=Object.prototype.hasOwnProperty.call(args,'replyTo')?args.replyTo:replyDrafts.get(scope);
  const result=await invoke(command,{...args,replyTo:reference?{id:reference.id,peer:reference.peer}:null});
  const sent=command==='send_file'?result===true:command==='send_dropped_files'?!result?.length:true;
  if(sent&&unlocked&&generation===sessionGeneration&&replyDrafts.get(scope)===reference){replyDrafts.delete(scope);renderReply();}
  return result;
}
$('attach-button').onclick = () => action($('attach-button'),() => invokeImage('send_file',{locale:document.documentElement.lang}));
$('voice-button').onclick = () => action($('voice-button'),() => {
  const room=state.room, channel=state.channels?.find(c=>c.kind==='voice');
  if(room.capacity!==2 && !channel)throw Error('This room has no voice channels.');
  return window.OchatCalls.join(room.id, channel?.id, channel?.name || conversationContext(room.id).title, room.capacity===2);
});
$('stop-voice').onclick = () => {releaseTalk();const voice=activeVoice();if(!voice)return;return action($('stop-voice'),() => invoke(voice.call ? 'end_call' : 'stop_voice',{room:voice.room.id}));};
$('mute-button').onclick = () => {releaseTalk();const voice=activeVoice();if(!voice)return;return action($('mute-button'),() => invoke('set_muted',{room:voice.room.id,muted:!voice.muted}));};
$('accept-call').onclick = () => action($('accept-call'),()=>window.OchatCalls.respond(true));
$('decline-call').onclick = $('cancel-call').onclick = () => action(null,()=>window.OchatCalls.respond(false));
$('call-dialog').addEventListener('cancel',event => { event.preventDefault(); action(null,()=>window.OchatCalls.respond(false)); });
$('settings-button').onclick = () => action($('settings-button'),openSettings);
function setNavigationSection(section) {
  if(section!=='rooms' && pendingSelection!==null){selectionRevision++;pendingSelection=null;}
  if(section!=='rooms'){document.querySelector('.workspace-side-panel[open]')?.close();restoreDetailsOnWide=false;window.OchatProfiles?.close(false);closePanel('details-dialog',false);inspectedPeer=null;inspectedRoom=null;}
  for(const name of ['rooms','friends']){const selected=name===section;$(`navigation-${name}`).hidden=!selected;$(`navigation-${name}-button`).classList.toggle('selected',selected);$(`navigation-${name}-button`).setAttribute('aria-pressed',String(selected));}
  $('friends-button').setAttribute('aria-pressed',String(section==='friends'));document.body.dataset.navigationSection=section;window.OchatDiscord?.sync(conversationContext(selectedRoom),unlocked,Array.isArray(state?.channels));window.OchatChannels?.sync(snapshotFor(selectedRoom),unlocked);
  window.OchatSpaces?.section(section);
}
function syncNavigationLayout() {
  if(!unlocked)return;window.OchatDiscord?.layout();
  const dialog=$('navigation-dialog'),docked=window.innerWidth>=900,focused=document.activeElement;
  if(docked){
    if(dialog.open && navigationModal){panelOpeners.delete(dialog.id);dialog.close();}
    navigationModal=false;
    if(!dialog.open){dialog.show();if(focused?.isConnected)focused.focus({preventScroll:true});}
    $('navigation-toggle').setAttribute('aria-expanded','true');
  }else{
    if(dialog.open && !navigationModal){panelOpeners.delete(dialog.id);dialog.close();if(dialog.contains(focused))$('navigation-toggle').focus({preventScroll:true});}
    navigationModal=true;$('navigation-toggle').setAttribute('aria-expanded',String(dialog.open));
  }
}
function openNavigation(opener=$('navigation-toggle')) {
  syncNavigationLayout();const dialog=$('navigation-dialog');
  if(!dialog.open){panelOpeners.set(dialog.id,opener);navigationModal=true;show(dialog.id);$('navigation-toggle').setAttribute('aria-expanded','true');}
}
$('navigation-toggle').onclick=()=>{if($('navigation-dialog').open && navigationModal){closePanel('navigation-dialog');return;}if(!window.OchatSpaces)setNavigationSection('rooms');openNavigation();};
$('copy-contact-id').onclick=()=>action($('copy-contact-id'),async()=>{
  const generation=sessionGeneration,label=$('copy-contact-id').textContent;$('copy-contact-id').textContent=uiCopy('Copying…','Copie…');
  try{let identifier;try{identifier=await invoke('contact_id');}catch(error){if(unlocked && generation===sessionGeneration)throw error;return;}if(!unlocked || generation!==sessionGeneration)return;await invoke('copy_text',{text:identifier});if(unlocked && generation===sessionGeneration)toast('Contact ID copied. Share it with the person you want to add.');}
  finally{if(generation===sessionGeneration)$('copy-contact-id').textContent=label;}
}).finally(()=>{if(!unlocked)$('copy-contact-id').disabled=true;});
function syncFriendRequest() {$('send-friend-request').disabled=!unlocked||friendRequestPending||!$('friend-contact-id').value.trim()||!!window.OchatCommunity?.invitationInContactField();}
$('friend-contact-id').oninput=syncFriendRequest;
$('add-friend-form').onsubmit=event=>{event.preventDefault();syncFriendRequest();if($('send-friend-request').disabled)return;friendRequestPending=true;formAction(event.currentTarget,async()=>{
  const generation=sessionGeneration,identifier=$('friend-contact-id').value.trim();
  let result;try{result=await invoke('send_friend_request',{identifier});}catch(error){if(unlocked && generation===sessionGeneration)throw error;return;}if(!unlocked || generation!==sessionGeneration)return;
  await refreshFriends();if(!unlocked || generation!==sessionGeneration)return;
  $('friend-contact-id').value='';
  if(!$('navigation-friends').hidden&&result.status!=='blocked')window.OchatCommunity?.revealFriend(result.peer,result.status==='accepted'?'friends':'requests');
  toast(result.status==='accepted'?'You are friends. Choose Message to start a private conversation.':result.status==='blocked'?'This request was dismissed. It will not be retried automatically.':(result.delivered && !result.request_error)?'Request sent. You can follow it in Sent requests.':'Contact not reachable yet. The saved request will retry while Ochat is unlocked. See Sent requests → Connection details or use Retry.');
}).finally(()=>{friendRequestPending=false;syncFriendRequest();});};
$('friends-button').onclick=event=>{
  if(window.OchatSpaces)return window.OchatSpaces.openFriends(event);
  refreshFriendsFromNavigation();setNavigationSection('friends');openNavigation($('friends-button'));$('navigation-friends-button').focus({preventScroll:true});
};
for(const section of ['rooms','friends'])$(`navigation-${section}-button`).onclick=()=>{setNavigationSection(section);if(section==='friends')refreshFriendsFromNavigation();};
$('details-toggle').onclick=openDetails;
$('conversation-identity').onclick=()=>{const context=conversationContext(selectedRoom);if(context.peer)showPeer(context.peer.id,context.peer.name,selectedRoom,$('conversation-identity'));else if(!$('details-dialog').open)openDetails();else {inspectedPeer=null;renderPeerCard();}};
$('room-actions-toggle').onclick=()=>{
  const toggle=$('room-actions-toggle');
  panelOpeners.set('room-actions-dialog',toggle);
  show('room-actions-dialog');
  toggle.setAttribute('aria-expanded','true');
  window.OchatMenus?.positionActions();
};
for(const id of ['navigation-dialog','details-dialog','room-actions-dialog'])$(id).addEventListener('close',()=>{
  if($(id).open)return;if(id==='details-dialog'){if(!detailsClosingForResize)restoreDetailsOnWide=false;detailsClosingForResize=false;}const button=id==='navigation-dialog'?$('navigation-toggle'):id==='details-dialog'?$('details-toggle'):$('room-actions-toggle');button.setAttribute('aria-expanded','false');
  const opener=panelOpeners.get(id);panelOpeners.delete(id);if(opener?.isConnected && !hasBlockingDialog())opener.focus({preventScroll:true});reportView();scheduleRead();
});
document.addEventListener('keydown',event=>{if(event.key==='Escape' && $('details-dialog').open && !hasBlockingDialog()){event.preventDefault();closePanel('details-dialog');}});
document.addEventListener('keydown',event=>{if(event.key==='Escape')endTabDrag();});
document.addEventListener('keydown',event=>{
  const tabRoot=event.target.closest?.(tabLists);
  if(!tabRoot || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
  const tabs=[...tabRoot.querySelectorAll('[role="tab"]')].filter(tab=>!tab.parentElement.hidden);
  const index=tabs.indexOf(document.activeElement);
  if(index<0)return;
  event.preventDefault();
  const forward=event.key==='ArrowRight' || event.key==='ArrowDown';
  if(event.altKey && event.key.startsWith('Arrow')){
    if(!tabs[index].parentElement._pin)return;
    const id=tabs[index].parentElement.dataset.key;
    const group=tabs.filter(tab=>tab.parentElement._pin && conversationLayout.pinned.includes(tab.parentElement.dataset.key)===conversationLayout.pinned.includes(id));
    const target=group[group.indexOf(tabs[index])+(forward?1:-1)];
    if(target)moveConversation(id,target.parentElement.dataset.key,forward);
    return;
  }
  const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(forward?1:-1)+tabs.length)%tabs.length;
  tabs[next].focus({preventScroll:true});tabs[next].scrollIntoView?.({block:'nearest',inline:'nearest'});
});
window.addEventListener('resize',()=>{
  syncNavigationLayout();const dialog=$('details-dialog'),modal=!(window.OchatShell?.canDock() ?? window.innerWidth>=1180);
  if(!modal && restoreDetailsOnWide && !dialog.open && selectedRoom && !hasBlockingDialog()){const focused=document.activeElement;dialog.show();detailsModal=false;restoreDetailsOnWide=false;$('details-toggle').setAttribute('aria-expanded','true');focused?.focus({preventScroll:true});}
  if(dialog.open && modal!==detailsModal){if(modal && !dialog.contains(document.activeElement)){detailsClosingForResize=true;closePanel(dialog.id,false);restoreDetailsOnWide=true;detailsModal=modal;return;}if(modal && [...document.querySelectorAll('dialog[open]')].some(d=>d.id!=='details-dialog' && (d.id!=='navigation-dialog' || navigationModal))){closePanel(dialog.id,false);detailsModal=modal;return;}const focused=dialog.contains(document.activeElement)?document.activeElement:null,scroll=dialog.scrollTop;panelOpeners.delete(dialog.id);dialog.close();detailsModal=modal;if(modal){closePanel('navigation-dialog',false);dialog.showModal();}else dialog.show();panelOpeners.set(dialog.id,$('details-toggle'));$('details-toggle').setAttribute('aria-expanded','true');dialog.scrollTop=scroll;focused?.focus({preventScroll:true});}
  positionMentions();
});
function positionMentions(){if($('mention-picker').hidden)return;const panel=$('conversation-panel').getBoundingClientRect(),composer=$('composer').getBoundingClientRect();$('mention-picker').style.bottom=`${Math.max(80,panel.bottom-composer.top+6)}px`;}
function validateSettingsForm() {
  const valid=/^#[0-9a-f]{6}$/i.test($('accent-hex').value);
  const quiet=$('workspace-quiet_enabled');
  const missingDays=quiet?.checked&&!document.querySelector('#settings-panel-notifications .quiet-days input:checked');
  const warning=$('settings-error');
  const section=!valid?'appearance':missingDays?'notifications':null;
  const field=valid?$('quiet-day-0'):$('accent-hex');
  $('accent-hex').setAttribute('aria-invalid',String(!valid));
  if(quiet)quiet.setAttribute('aria-invalid',String(!!missingDays));
  const quietError=$('quiet-error');
  if(quietError)quietError.hidden=!missingDays;
  $('accent-error').textContent=valid?'':authText('Use an accent color in #RRGGBB format');
  $('settings-save').disabled=!!section||!!$('settings-save').dataset.busy;
  for(const key of ['appearance','notifications']){
    const tab=$('settings-tab-'+key);
    tab?.classList.toggle('has-settings-error',key==='appearance'?!valid:!!missingDays);
  }
  if(!section){
    if(warning.dataset.validation){warning.replaceChildren();delete warning.dataset.validation;}
    return true;
  }
  const link=el('button','text-button',authText(valid?'Fix the quiet hours schedule in Notifications':'Fix the accent color in Appearance'));
  link.id='fix-settings-error';link.type='button';
  link.onclick=()=>{window.OchatSettings?.select(section);field.focus();field.scrollIntoView?.({block:'center'});};
  warning.dataset.validation=section;
  warning.replaceChildren(link);
  return false;
}
function previewAccent(value) {
  const valid=/^#[0-9a-f]{6}$/i.test(value);
  if(valid){$('accent-color').value=value;$('accent-hex').value=value.toUpperCase();applyAccent(value);}
  validateSettingsForm();
}
let accentPreviewFrame=0;
$('accent-color').oninput=()=>{if(accentPreviewFrame)return;accentPreviewFrame=requestAnimationFrame(()=>{accentPreviewFrame=0;if(unlocked&&$('settings-dialog').open)previewAccent($('accent-color').value);});};
$('accent-color').onchange=()=>{cancelAnimationFrame(accentPreviewFrame);accentPreviewFrame=0;previewAccent($('accent-color').value);};
$('accent-hex').oninput=()=>previewAccent($('accent-hex').value);
$('accent-reset').onclick=()=>previewAccent('#007AFF');
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change',()=>applyAccent($('settings-dialog').open && /^#[0-9a-f]{6}$/i.test($('accent-hex').value)?$('accent-hex').value:settings?.accent_color || '#007AFF'));
// Section navigation is bound after the profile and privacy controls are ready.
$('theme-choice').onchange = () => {
  const accent=$('accent-hex').value;
  applyTheme($('theme-choice').value,/^#[0-9a-f]{6}$/i.test(accent)?accent:settings?.accent_color);
  if(window.OchatPersonalization)window.OchatPersonalization.apply(window.OchatPersonalization.read().appearance);
};
for (const id of ['input-volume','output-volume','sound-volume']) $(id).oninput = updateRangeLabels;
$('refresh-devices').onclick = () => action($('refresh-devices'),refreshDevices);
$('settings-save').onclick = () => action($('settings-save'),async () => { const next = readSettings();
  const generation=sessionGeneration;
  const reconnect=!!settings.tor_enabled!==next.tor_enabled||!!settings.relay_only!==next.relay_only;
  if(reconnect&&window.OchatPersonalization?.hasBioDraft()){
    window.OchatSettings?.select('profile');
    $('settings-error').dataset.bio='true';
    $('settings-error').textContent='Publish or discard your bio before changing connection mode.';
    $('profile-bio-input').focus();
    return;
  }
  const editor=$('profile-bio-input')?.closest('fieldset');
  if(reconnect&&editor)editor.disabled=true;
  try {
    const submit=webhook=>{
      if(!unlocked||generation!==sessionGeneration||!$('settings-dialog').open)return;
      return invoke('save_settings',webhook?{settings:next,webhook}:{settings:next});
    };
    const relock=window.OchatDiscordWebhook?.saveWithSettings
      ?await window.OchatDiscordWebhook.saveWithSettings(submit):await submit(null);
    if(!unlocked||generation!==sessionGeneration)return;
    if(relock===true){settings=next;await lockAccount();toast('Connection mode changed. Unlock your account to reconnect.');return;} settings = next;window.OchatDiscordWebhook?.accountOpened();for(const row of $('timeline').querySelectorAll('[data-message-id]'))renderDelivery(row);previewEpoch++;previewCache.clear();previewObserver?.disconnect();for(const card of $('timeline').querySelectorAll('.link-preview')){card._reset?.();if(next.link_previews && next.link_preview_consent && card._load)previewObserver?previewObserver.observe(card):card._load();}applyTheme(next.theme,next.accent_color); $('settings-dialog').close(); } catch (e) {
    if(unlocked&&generation===sessionGeneration&&$('settings-dialog').open){
      const message=authText(e?.message||String(e));
      $('settings-error').textContent=message;
      throw message;
    }
  } finally { if(editor)editor.disabled=false; }
});
$('settings-cancel').onclick = () => { applyTheme(settings.theme); $('settings-dialog').close(); };
$('settings-dialog').addEventListener('close',() => { stopAudioPoll(); if (settings) applyTheme(settings.theme); });
$('test-microphone').onclick = () => action($('test-microphone'),async()=>{
  const revision=++microphoneTestRevision,generation=sessionGeneration;
  if(window.OchatMobile)mobileMicTest='starting';
  try{
    await invoke('test_microphone',{settings:readSettings()});
  }catch(error){
    if(window.OchatMobile && revision===microphoneTestRevision)mobileMicTest='idle';
    throw error;
  }
  if(window.OchatMobile && revision===microphoneTestRevision)mobileMicTest='active';
  // A slow device can finish starting after the user left the Audio panel.
  if(unlocked && generation===sessionGeneration && revision!==microphoneTestRevision)await stopSettingsMicrophoneTest();
});
$('stop-test').onclick = () => action($('stop-test'),stopSettingsMicrophoneTest);
function uiCopy(en,fr){return document.documentElement.lang?.startsWith('fr')?fr:en;}
function syncPreviewControl(){
  $('notification-previews').disabled=$('hide-notification-identity').checked;
}
$('hide-notification-identity').onchange=syncPreviewControl;
$('test-notification').onclick=()=>action($('test-notification'),async()=>{
  const status=$('notification-test-status'),session=sessionGeneration;
  status.textContent=uiCopy('Requesting a test…','Envoi du test…');
  let result;
  try{result=await invoke('test_notification');}catch{result='failed';}
  if(!unlocked||session!==sessionGeneration)return;
  const path=window.OchatMobile?.ios?uiCopy('iPhone Settings → Notifications → Ochat','Réglages iPhone → Notifications → Ochat'):
    window.OchatAndroid?uiCopy('Android Settings → Notifications → Ochat','Paramètres Android → Notifications → Ochat'):
    /Win/i.test(navigator.platform)?uiCopy('Windows Settings → System → Notifications','Paramètres Windows → Système → Notifications'):
    /Mac/i.test(navigator.platform)?uiCopy('System Settings → Notifications → Ochat','Réglages Système → Notifications → Ochat'):
    uiCopy('Desktop settings → Notifications','Paramètres du bureau → Notifications');
  const explanation={
    denied:uiCopy('Notifications were denied.','Autorisation refusée.'),
    failed:uiCopy('Could not send the test. Try again.','Échec de l’envoi du test. Réessayez.'),
    requested:uiCopy('Test requested. Your system may silence it.','Test demandé. Le système peut le mettre en silence.')
  };
  status.textContent=(explanation[result]||uiCopy('Delivery cannot be confirmed.','Réception non confirmée.'))+' '+path;
});
for(const [id,remove] of [['choose-room-illustration',false],['remove-room-illustration',true]])$(id).onclick=()=>action($(id),async()=>{const room=selectedRoom,generation=sessionGeneration;if(await (remove?invoke('set_room_illustration',{room,remove}):window.OchatPhotoCrop.choose({kind:'room',room}))){if(unlocked && generation===sessionGeneration)await refreshRooms();}});
$('lock-button').onclick = () => action($('lock-button'),lockAccount);
$('reveal-key-button').onclick = () => show('reauth-dialog');
$('reauth-form').onsubmit = event => { event.preventDefault(); formAction(event.currentTarget,async () => { const generation = sessionGeneration; const key = await invoke('reveal_key',{password:$('reauth-password').value}); if (!unlocked || generation !== sessionGeneration) return; $('reauth-password').value = ''; $('reauth-dialog').close(); showRecovery(key,false); }); };
$('change-password-button').onclick = () => show('password-dialog');
$('password-form').onsubmit = event => { event.preventDefault(); formAction(event.currentTarget,async () => { matchesPassword('new-password','new-password-confirm'); await invoke('change_password',{oldPassword:$('old-password').value,newPassword:$('new-password').value}); clearPasswords(); $('password-dialog').close(); toast('Local password changed. Your recovery key stays the same.'); }); };
$('copy-identity').onclick = () => action($('copy-identity'),async () => { await invoke('copy_text',{text:state.id}); toast('Public identity copied.'); });
$('choose-profile-photo').onclick = () => action($('choose-profile-photo'),async () => { const generation = sessionGeneration; if (await window.OchatPhotoCrop.choose({kind:'profile'})) { const next = await invoke('snapshot'); if (!unlocked || generation !== sessionGeneration) return; state = next; membersKey = ''; render(); profileAvatar($('profile-photo-preview'),state.name,state.avatar_hash,state.id);window.OchatProfiles?.settings(state); $('remove-profile-photo').hidden = !state.avatar_hash; } });
$('remove-profile-photo').onclick = () => action($('remove-profile-photo'),async () => { const generation = sessionGeneration; await invoke('remove_profile_photo'); const next = await invoke('snapshot'); if (!unlocked || generation !== sessionGeneration) return; state = next; membersKey = ''; render(); profileAvatar($('profile-photo-preview'),state.name,state.avatar_hash,state.id);window.OchatProfiles?.settings(state); $('remove-profile-photo').hidden = true; });
$('export-backup').onclick = () => action($('export-backup'),async () => {
  const generation=sessionGeneration;
  const version=await invoke('export_backup');
  if(!version||!unlocked||generation!==sessionGeneration)return;
  if(version>=4)toast('Encrypted backup saved. Restore with this version of Ochat or later. Keep your recovery key separately.');
  else toast(version===3?'Large encrypted backup saved. Restore with Ochat 0.0.8 or later. Keep your key separately.':'Encrypted backup saved. Keep your recovery key separately.');
});
$('privacy-button').onclick = () => action($('privacy-button'),()=>openSettings('privacy'));

function insertEmoji(text) {
  const origin=document.activeElement;window.OchatPersonalization?.rememberEmoji(text);const input=$('message');input.setRangeText(text,cursor[0],cursor[1],'end');cursor=[input.selectionStart,input.selectionEnd];if(!$('emoji-dialog').classList.contains('emoji-popover'))$('emoji-dialog').close();if(origin?.closest?.('#emoji-dialog')&&$('emoji-dialog').open)origin.focus({preventScroll:true});else input.focus({preventScroll:true});onInput(); }
if(!window.OchatEmojiData)for (const emoji of unicodeEmojis) { const button = el('button','unicode-emoji',emoji); button.setAttribute('aria-label',emoji); button.onclick = () => insertEmoji(emoji); $('unicode-grid').append(button); }
function setEmojiTab(custom) { if(!custom)window.OchatCatalog?.open(); $('personal-tab').classList.toggle('selected',custom && emojiScope==='personal'); $('unicode-panel').hidden = custom; $('custom-panel').hidden = !custom; $('unicode-tab').classList.toggle('selected',!custom); $('custom-tab').classList.toggle('selected',custom && emojiScope==='room'); }
async function openEmojis(custom,scope='room',compact=$('emoji-dialog').classList.contains('emoji-popover'),keyboard=false) {
  const ticket=++emojiLoadGeneration,generation=sessionGeneration,room=selectedRoom;
  const current=()=>unlocked && generation===sessionGeneration && selectedRoom===room && ticket===emojiLoadGeneration;
  cursor=[$('message').selectionStart||0,$('message').selectionEnd||0];
  const entries=scope==='personal'?await invoke('personal_emojis'):(room?await invoke('room_emojis',{room}):[]);
  if(!current())return;
  await window.OchatPersonalization?.recentEmojis();if(!current())return;
  emojiScope=scope;emojiEntries=entries;renderEmojiLibrary();setEmojiTab(custom);if(compact)window.OchatEmojiPopover.open(keyboard);else show('emoji-dialog');
}
function renderEmojiLibrary() {
  $('custom-grid').replaceChildren(); $('add-emoji').disabled = (emojiScope==='room' && !isActiveRoom()) || emojiEntries.length >= 100; $('emoji-library-hint').textContent=emojiScope==='personal'?'Your private library. Only emojis used in sent messages are shared. A personal shortcut takes priority over a room emoji with the same name.':'Shared room library. Everyone can add, rename or remove emojis. Existing messages keep their images.'; $('add-emoji').textContent=emojiScope==='personal'?'Add personal photo emoji…':'Add to room library…';
  if (!emojiEntries.length) $('custom-grid').append(el('p','empty-small',emojiScope==='personal'?'Your personal library is empty.':selectedRoom ? 'No custom emojis in this room yet.' : 'Open a room to use its shared library.'));
  for (const entry of (window.OchatPersonalization?.recentEntries(emojiEntries) || emojiEntries)) { const row = el('div','emoji-library-row'),choose = el('button','emoji-library-choose'); customImage(entry,choose); choose.append(el('span','',`:${entry.name}:`)); choose.disabled=!isActiveRoom(); choose.onclick = () => {let chosen=chosenDraftEmojis.get(draftKey());if(!chosen){chosen=new Map();chosenDraftEmojis.set(draftKey(),chosen);}chosen.set(entry.name,{name:entry.name,hash:entry.hash});insertEmoji(`:${entry.name}:`);}; row.append(choose); const rename = el('button','text-button','Rename'),remove = el('button','text-button danger','Remove'); rename.disabled = remove.disabled = emojiScope==='room' && !isActiveRoom(); rename.onclick = () => { editingEmoji = entry; $('emoji-name').value = entry.name; $('emoji-edit-title').textContent = emojiScope==='personal'?'Rename personal emoji':'Rename room emoji'; $('emoji-edit-submit').textContent = 'Rename'; show('emoji-edit-dialog'); }; remove.onclick = () => confirm(emojiScope==='personal'?'Remove personal emoji?':'Remove this room emoji?',emojiScope==='personal'?'Existing sent messages keep their image.':`Everyone will see this change. Existing messages keep the image for :${entry.name}:.`,'Remove emoji',async () => { const scope=emojiScope;await invoke(scope==='personal'?'edit_personal_emoji':'edit_emoji',{id:entry.id,name:entry.name,removed:true}); if(scope==='personal' && unlocked){const generation=sessionGeneration;const entries=await invoke('personal_emojis');if(unlocked && generation===sessionGeneration){emojiEntries=entries;renderEmojiLibrary();}} }); row.append(rename,remove); $('custom-grid').append(row); }
}
$('emoji-button').onclick = (event) => {if($('emoji-dialog').open&&$('emoji-dialog').classList.contains('emoji-popover')){$('emoji-dialog').close();return;}return action($('emoji-button'),() => openEmojis(false,'room',true,event?.detail===0));}; $('shared-emojis-button').onclick = () => action($('shared-emojis-button'),() => openEmojis(true)); $('unicode-tab').onclick = () => setEmojiTab(false); $('custom-tab').onclick = () => action($('custom-tab'),()=>openEmojis(true,'room')); $('personal-tab').onclick=()=>action($('personal-tab'),()=>openEmojis(true,'personal')); $('my-emojis-button').onclick=()=>action($('my-emojis-button'),()=>openEmojis(true,'personal'));
$('add-emoji').onclick = () => { editingEmoji = null; $('emoji-name').value = ''; $('emoji-edit-title').textContent = emojiScope==='personal'?'Add personal emoji':'Add room emoji'; $('emoji-edit-submit').textContent = 'Choose photo…'; show('emoji-edit-dialog'); };
$('emoji-edit-form').onsubmit = event => { event.preventDefault(); formAction(event.currentTarget,async () => { if (emojiScope==='room' && !isActiveRoom()) throw new Error('Reconnect to this room to edit its shared library.'); const scope=emojiScope,generation=sessionGeneration; const name = $('emoji-name').value.trim(); if (editingEmoji) await invoke(scope==='personal'?'edit_personal_emoji':'edit_emoji',{id:editingEmoji.id,name,removed:false}); else if (!await invoke(scope==='personal'?'import_personal_emoji':'import_emoji',{name})) return; if(!unlocked || generation!==sessionGeneration)return; $('emoji-edit-dialog').close(); emojiEntries = scope==='personal'?await invoke('personal_emojis'):await invoke('room_emojis',{room:selectedRoom}); if(unlocked && generation===sessionGeneration)renderEmojiLibrary(); }); };

async function handleEvent(event) {
  if(event.type==='audio_route'){if(unlocked)window.OchatMobileVoice?.changed(event);return;}
  if(event.type==='screen_viewers_changed'||event.type==='share_toolbar'){
    if(unlocked)window.OchatAudience?.event(event);
    return;
  }
  if (event.type === 'unlock_progress') { if (!unlocked) unlockStage(event.stage); return; }
  window.OchatWorkspace?.onEvent(event);
  window.OchatProductivity?.onEvent(event);
  if(event.type==='native_camera_frame' || event.type==='native_camera_stopped' || event.type==='native_screen_frame' || event.type==='native_screen_stopped' || event.type==='visual_available' || event.type==='visual_keyframe' || event.type==='visual_frame' || event.type==='visual_stopped' || event.type==='visual_tick' || event.type==='visual_packet' || event.type==='system_audio_state'){if(unlocked && !deletedRooms.has(event.room))window.OchatFeatures?.mediaEvent(event);return;}
  if(event.type==='message_updated'){if(!unlocked || deletedRooms.has(event.room))return;rememberUpdate(event.update);applyMessageUpdate(event.update);refreshActivity().catch(()=>{});if(collectionRoom===event.room && $('collection-dialog').open){collectionEntries=collectionEntries.map(e=>e.event.type==='message'?{...e,event:projectedEvent({...e.event,room:e.room})}:e).filter(e=>!e.event.deleted);renderCollection();}return;}
  if(event.type==='delivery_changed'){if(unlocked && event.room===selectedRoom)refreshDeliveries(event.room).catch(toast);return;}
  if(event.type==='friends_changed'){if(unlocked){await refreshFriends();refreshActivity().catch(()=>{});}return;}
  const removedLocally=event.type==='room_forgotten';
  if(removedLocally && deletedRooms.has(event.room))return;
  if (event.type === 'room_deleted' || removedLocally) deletedRooms.add(event.room);
  if (!unlocked) return;
  if (event.type === 'room_deleted' || removedLocally) {
    window.OchatFriendRecency?.clear(event.room);
    for(const [key,update] of toolUpdates)if(update.room===event.room)toolUpdates.delete(key);for(const key of deliveryStates.keys())if(key.startsWith(event.room+':'))deliveryStates.delete(key);if(collectionRoom===event.room){collectionEntries=[];$('collection-results').replaceChildren();$('collection-dialog').close();}activityEntries=activityEntries.filter(e=>e.room!==event.room);renderActivity();
    const wasSelected=selectedRoom===event.room;attentionRooms.delete(event.room);endTabDrag();conversationLayout=normalizeLayout(conversationLayout);savedLayout=normalizeLayout(savedLayout);
    if(settings?.room_notifications)delete settings.room_notifications[event.room];
    if(inspectedPeer?.room===event.room){inspectedPeer=null;clearPeerCard();}
    if(wasSelected){closePanel('details-dialog',false);closePanel('room-actions-dialog',false);}
    window.OchatWorkspace?.discardThreadDrafts(event.room);
    clearRoomScopes(event.room,[drafts,replyDrafts,chosenDraftEmojis,selectedMentions,readMarkers]);
    archivedChannelViews.delete(event.room);archivedTextChannels.delete(event.room);
    if(wasSelected){selectionRevision++;pendingSelection=null;composerScope=null;}
    for(const [key,message] of messageCache)if(message.room===event.room || key.startsWith(event.room+':'))messageCache.delete(key);if(talkRoom===event.room)releaseTalk();searchGeneration++;$('search-results').replaceChildren();if(notificationRoom===event.room || $('room-notifications-dialog').dataset.parentRoom===event.room){$('room-notifications-dialog').close();notificationRoom=null;}closeMentions(); deletedRooms.add(event.room); rooms = rooms.filter(room => room.id !== event.room); roomSnapshots.delete(event.room); roomMembers.delete(event.room); unread.delete(event.room); assets.clear(); assetLoads.clear(); assetGeneration++;
    for (const [key,offer] of liveOffers) if (offer.room === event.room) liveOffers.delete(key);
    if (selectedRoom === event.room) { stopTyping(); historyGeneration++; selectedRoom = null; state = {...state,room:null,peers:[],members:[],voice:false,call:null,voice_started_at:null,speaking:false}; $('message').value = ''; emojiEntries = []; $('custom-grid').replaceChildren(); $('invitation-output').value = ''; for (const id of ['emoji-dialog','emoji-edit-dialog','invite-dialog','confirm-dialog']) $(id).close(); await loadRoom(null); }
    membersKey = ''; roomsKey = ''; render();
    if(removedLocally && wasSelected && allRooms().length)await selectRoom(allRooms()[0].id);
    if(removedLocally){$(`conversation-tab-${selectedRoom}`)?.focus({preventScroll:true});toast('Conversation and history deleted from this device.');}else toast('Room and history deleted by the owner.'); return;
  }
  if ((event.room && deletedRooms.has(event.room)) || (event.snapshot?.room && deletedRooms.has(event.snapshot.room.id))) return;
  window.OchatFriendRecency?.onEvent(event);
  if(event.type==='channels_changed'){
    const affected=!!event.deleted && event.room===selectedRoom && event.deleted===selectedChannel();
    if(affected){selectionRevision++;pendingSelection=null;composerScope=null;$('message').value='';}
    const revision=selectionRevision;
    if(event.deleted){window.OchatWorkspace?.discardThreadDrafts(event.room,event.deleted);if(notificationRoom===event.deleted){$('room-notifications-dialog').close();notificationRoom=null;}const scope=draftKey(event.room,event.deleted);for(const map of [drafts,replyDrafts,chosenDraftEmojis,selectedMentions,readMarkers])map.delete(scope);for(const [key,message]of messageCache)if(message.room===event.room && eventChannel(message)===event.deleted)messageCache.delete(key);if(toolMessage && eventChannel(toolMessage)===event.deleted)clearMessageTools();}
    await window.OchatChannels?.refresh?.();
    if(affected && unlocked && revision===selectionRevision && event.room===selectedRoom){syncComposerDraft();renderReply();await loadRoom(event.room);}return;
  }
  if (event.type === 'room_state') { const snapshot = event.snapshot; if (!snapshot.room) return; roomSnapshots.set(snapshot.room.id,snapshot); roomMembers.set(snapshot.room.id,snapshot.members || snapshot.peers);render(); }
  else if (event.type === 'room_disconnected') {
    const previous=snapshotFor(event.room);
    if(previous){
      roomMembers.set(event.room,(previous.members || previous.peers).map(p=>({...p,online:false,voice:false,typing:false})));
      if(previous.text_channel)archivedTextChannels.set(event.room,previous.text_channel);
      if(previous.channels)archivedChannelViews.set(event.room,previous.channels);
    }
    roomSnapshots.delete(event.room);roomsKey='';render();
  }
  else if (event.type === 'state') {
    const snapshot=event.snapshot,id=snapshot.room?.id;
    const moving=id && (id!==selectedRoom || id!==state?.room?.id || ('text_channel' in snapshot && snapshot.text_channel!==selectedChannel()));
    if(moving){
      if(pendingSelection!==null)return;
      // A late State notification must not undo a newer selection.
      const revision=selectionRevision,before=roomSnapshots.get(id);
      const latest=await invoke('snapshot');
      if(!unlocked || revision!==selectionRevision || deletedRooms.has(id))return;
      if(latest?.room?.id!==id || latest.text_channel!==snapshot.text_channel)return;
      // A newer RoomState can bring a call or cancellation while this IPC
      // is pending. Selecting the room invalidates the paired State handler.
      const live=roomSnapshots.get(id);
      if(live!==before && (!live || live.text_channel!==latest.text_channel))return;
      await changeSelection(async current=>{
        activateConversation(id,live!==before?live:latest);
        await refreshRooms();
        if(current())await loadRoom(id);
      });
    }else{
      state=snapshot;
      if(id){roomSnapshots.set(id,state);roomMembers.set(id,state.members || state.peers);}
      render();
    }
  }
  else if (event.type === 'message') {
    window.OchatChannels?.message(event);refreshActivity().catch(()=>{});
    if(!rememberMessage(event))return;
    promotePrivateConversation(event.room);
    const added=!showLiveEntry(event) || addMessage(event,true);
    if(added && event.peer!==state.id && isUnread(event)){
      unread.set(event.room,Math.min(999,(unread.get(event.room) || 0)+1));
      if(!conversationIsOpen(event.room))attentionRooms.add(event.room);
      roomsKey='';renderRooms();
    }
  }
  else if (event.type === 'member_joined' || event.type === 'member_left') { if (showLiveEntry(event)) addJoinNotice(event); }
  else if (event.type === 'file_offered') { if (!event.outgoing && !event.resolved) liveOffers.set(messageKey(event.room,toolReference(event)),event); if (showLiveEntry(event) && isActiveRoom()) addFile(event,true); }
  else if (event.type === 'transfer') { if (inSelectedChannel(event)) transfer(event); }
  else if (event.type === 'file_decision') { if (inSelectedChannel(event)) fileDecision(event); }
  else if (event.type === 'emoji_bank') { if (event.room === selectedRoom) { if(emojiScope==='room'){emojiEntries = event.entries; renderEmojiLibrary();} } }
  else if (event.type === 'emoji_ready') { assets.set(event.hash,event.data_url); document.querySelectorAll('[data-emoji-hash]').forEach(node => { if (node.dataset.emojiHash === event.hash) { const img = el('img','custom-emoji'); img.src = event.data_url; img.alt = `:${node.dataset.emojiName}:`; img.width = img.height = 24; node.replaceChildren(img); } }); document.querySelectorAll('[data-avatar-hash]').forEach(node => { if (node.dataset.avatarHash === event.hash) { const image = el('img','profile-photo'); image.src = event.data_url; image.alt = '';image.draggable=false; node.querySelector('.profile-photo')?.remove(); node.prepend(image); } }); }
  else if (event.type === 'call_ended') { refreshActivity().catch(()=>{});window.OchatCalls?.ended?.(event); }
  else if (event.type === 'notice') toast(event.text);
}
async function boot() {
  if (!tauri) { toast('Start the native app with cargo run -p ochat.'); return; }
  const generation = sessionGeneration;
  // app.js runs before several deferred controls have registered themselves.
  const ready = window.OchatMobile && document.readyState !== 'complete'
    ? new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true})) : null;
  let stopped = new Set();
  await tauri.event.listen('ochat',({payload}) => {
    if (stopped && payload.type==='native_screen_stopped') stopped.add(payload.request);
    handleEvent(payload).catch(toast);
  });
  if (ready) await ready;
  if (window.OchatMobile) {
    // A cold start and an explicit lock return null. Do not present password
    // fields over a live broadcast if the native bridge failed to respond.
    let resumed;
    try {
      resumed = await invoke('resume_mobile_session');
    } catch {
      stopped = null;
      if (generation !== sessionGeneration || unlocked) return;
      const dialog=el('dialog'), title=el('h2','',uiCopy('Could not restore Ochat','Impossible de reprendre Ochat'));
      const detail=el('p','',uiCopy('If you are sharing your screen, use the system controls to stop sharing.',
        'Si vous partagez votre écran, utilisez les commandes du téléphone pour arrêter le partage.'));
      const retry=el('button','primary',uiCopy('Try again','Réessayer'));
      dialog.id='resume-error';
      dialog.append(title,detail,retry);
      dialog.addEventListener('cancel',event=>event.preventDefault());
      retry.onclick=()=>window.location.reload();
      document.body.append(dialog);
      dialog.showModal();
      return;
    }
    if (generation !== sessionGeneration || unlocked) { stopped = null; return; }
    if (resumed) {
      accountExists = true;
      if (stopped.has(resumed.screen?.request)) resumed.screen = null;
      stopped = null;
      await completeAccount(resumed.account,generation,true,resumed);
      return;
    }
  }
  stopped = null;
  accountExists = await invoke('account_status');
  if (generation !== sessionGeneration || unlocked) return;
  setAuthMode(accountExists ? 'unlock' : 'create');
  applyTheme('system');
  show('auth-dialog');
}
boot().catch(toast);


// Studio conversation tools. No content is written to browser storage.
const toolUpdates=new Map(),deliveryStates=new Map(),verificationCache=new Map();
let toolMessage=null,collectionRoom=null,collectionMode='all',collectionEntries=[],collectionKind='shared',verificationTarget=null,fingerprintOpen=true,diagnosticPoll=null;
let activityEntries=[],activityFlight=null,activityDirty=false,activityLoaded=false,activityReview=false,activityError='';
function toolReference(event){return {peer:event.peer,id:event.id ?? event.offer?.id};}
function toolKey(room,reference){return `${room}:${reference.peer}:${reference.id}`;}
function updateSlot(update){return `${toolKey(update.room,update.message)}:${update.change.kind}:${update.change.kind==='reaction'?update.actor+':'+update.change.emoji:''}`;}
function rememberUpdate(update){
  const key=updateSlot(update),old=toolUpdates.get(key);
  if(old?.change.kind==='edit' && old.change.text===null)return;
  if(old && !(update.change.kind==='edit' && update.change.text===null) && (old.revision>update.revision || (old.revision===update.revision && old.actor>=update.actor)))return;
  toolUpdates.set(key,update);
  if(update.change.kind==='edit' && update.change.text===null){
    for(const [scope,draft] of replyDrafts){
      if(roomScope(scope,update.room) && draft.id===update.message.id && draft.peer===update.message.peer){
        replyDrafts.delete(scope);
        if(scope===draftKey())renderReply();
      }
    }
  }
}
function updatesFor(event){return [...toolUpdates.values()].filter(u=>u.room===event.room && u.message.id===event.id && u.message.peer===event.peer);}
function projectedEvent(event){
  let next={...event};for(const update of updatesFor(event)){if(update.change.kind==='edit')next={...next,text:update.change.text || '',emojis:update.change.emojis || [],mentions:[],edited:update.change.text!==null,deleted:update.change.text===null};}return next;
}
function messageRow(reference){return [...$('timeline').querySelectorAll('[data-message-id]')].find(row=>row.dataset.messageId===reference.id && row.dataset.peer===reference.peer);}
function toolButton(label,callback,cls='text-button'){const b=el('button',cls,label);b.type='button';b.onclick=()=>action(b,callback);return b;}
function enhanceMessage(row,event){
  event={...event,room:event.room || selectedRoom};const projected=projectedEvent(event);const body=row.querySelector('.message-body');
  const reply=body.querySelector('.reply-action');if(reply){reply.classList.add('message-reply');}
  const toolbar=el('div','message-toolbar');if(reply)toolbar.append(reply);
  const react=toolButton('React',()=>openReactions(event));react.setAttribute('aria-label',`React to message from ${event.name}`);
  const more=toolButton('•••',()=>openMessageTools(event,{anchor:more}));more.setAttribute('aria-label',`More actions for message from ${event.name}`);if(event.type!=='file_offered')toolbar.append(react,toolButton('Thread',()=>window.OchatWorkspace?.openThread(event)));toolbar.append(more);body.append(toolbar,el('div','message-reactions'));
  const status=el('div','message-delivery');status.setAttribute('aria-live','polite');body.append(status);
  row._toolEvent=event;if(projected.deleted || projected.edited){const bubble=body.querySelector('.bubble');bubble.replaceChildren();appendTextWithEmojis(bubble,projected.deleted?'Message deleted':projected.text,projected.emojis || [],[]);if(projected.deleted){body.querySelectorAll('.link-preview,.reply-quote').forEach(n=>n.remove());}}renderMessageMetadata(row);
}
function renderMessageMetadata(row){
  const event=projectedEvent(row._toolEvent);row.classList.toggle('deleted-message',!!event.deleted);
  if(event.deleted){row.classList.remove('mentions-you');row.querySelector('.mention-marker')?.remove();}
  const header=row.querySelector('.message-header');let edited=header.querySelector('.edited-label');if(!edited){edited=el('small','edited-label');header.insertBefore(edited,header.querySelector('time'));}edited.textContent=event.deleted?'Deleted':event.edited?'Edited':'';edited.hidden=!event.deleted && !event.edited;
  row.querySelector('.message-toolbar').hidden=!!event.deleted;
  const list=row.querySelector('.message-reactions');list.replaceChildren();
  const groups=new Map();if(!event.deleted)for(const update of updatesFor(event)){if(update.change.kind==='reaction' && update.change.active){const key=update.change.emoji;const people=groups.get(key)||[];people.push(update.actor);groups.set(key,people);}}
  for(const [emoji,people] of groups){const chip=toolButton('',()=>changeMessage(event,{kind:'reaction',emoji,active:!people.includes(state.id)}),'reaction-chip');chip.classList.toggle('selected',people.includes(state?.id));chip.setAttribute('aria-pressed',String(people.includes(state?.id)));const label=reactionLabel(emoji),names=people.map(peer=>peer===state?.id?'You':peerDetails(peer,event.room,peer.slice(0,8)).name);chip.title=names.join(', ');chip.setAttribute('aria-label',`${label}, ${people.length} reaction${people.length===1?'':'s'}: ${names.join(', ')}`);appendReactionIcon(chip,emoji);chip.append(el('span','',String(people.length)));list.append(chip);}
  let pin=header.querySelector('.message-pin');if(!pin){pin=el('small','message-pin','Pinned');header.insertBefore(pin,header.querySelector('time'));}pin.hidden=event.deleted || !updatesFor(event).some(u=>u.change.kind==='pin'&&u.change.active);if(!pin.hidden)row.classList.remove('continuation');
  renderDelivery(row);
}
function reactionLabel(emoji){return emoji.startsWith('custom:')?`:${emoji.split(':')[2]}:`:emoji;}
function appendReactionIcon(node,emoji){if(emoji.startsWith('custom:')){const [,hash,name]=emoji.split(':');customImage({hash,name},node);}else node.append(el('span','',emoji));}
async function changeMessage(event,change){const room=event.room || selectedRoom;await invoke('update_message',{room,message:toolReference(event),change});}
function applyMessageUpdate(update){
  const row=messageRow(update.message);if(update.room!==selectedRoom || !row)return;
  if(update.change.kind==='edit'){
    if(update.change.text===null)for(const card of row.querySelectorAll('.file-card'))window.OchatChatMedia?.remove(card);
    const event=projectedEvent(row._toolEvent),body=row.querySelector('.message-body'),bubble=body.querySelector('.bubble');bubble.replaceChildren();if(event.deleted || !window.OchatPersonalization?.image(bubble,event))appendTextWithEmojis(bubble,event.deleted?'Message deleted':event.text,event.deleted?[]:event.emojis,[]);
    body.querySelectorAll('.link-preview,.link-card,.link-preview-card,.link-preview-placeholder,.message-links').forEach(n=>n.remove());
    // Preview implementations may wrap cards; remove every preview resource in this message.
    body.querySelectorAll('[data-preview-url]').forEach(n=>n.remove());
    if(event.deleted)body.querySelector('.reply-quote')?.remove();
    cacheMessage(messageKey(update.room,event),event);
    document.querySelectorAll('.reply-quote').forEach(quote=>{if(quote.dataset.replyId===update.message.id && quote.dataset.replyPeer===update.message.peer && quote.dataset.replyRoom===update.room){const text=quote.querySelector('span');if(text)text.textContent=event.deleted?'Message deleted':messageSummary(event.text).slice(0,160);}});
    if(!event.deleted)appendLinkPreviews(body,event.text);
    row.classList.remove('continuation');
    const following=row.nextElementSibling;if(following?.classList.contains('message'))following.classList.remove('continuation');
  }
  renderMessageMetadata(row);
}
async function refreshMessageTools(room){
  if(!room || !unlocked)return;const generation=sessionGeneration,history=historyGeneration;
  const [updates]=await Promise.all([invoke('message_updates',{room}),refreshDeliveries(room)]);
  if(!unlocked || generation!==sessionGeneration || history!==historyGeneration || deletedRooms.has(room))return;
  for(const update of updates || [])rememberUpdate(update);
  if(selectedRoom===room){for(const row of $('timeline').querySelectorAll('[data-message-id]')){for(const update of updatesFor(row._toolEvent))applyMessageUpdate(update);renderMessageMetadata(row);}}
}
function renderDelivery(row){
  const event=row._toolEvent,node=row.querySelector('.message-delivery');
  node.replaceChildren();
  if(event.peer!==state?.id || projectedEvent(event).deleted){
    row.querySelector('.delivery-indicator')?.remove();
    return;
  }
  const info=deliveryStates.get(`${event.room}:${event.id}`);if(!info)return;
  const wasRead=!!settings?.read_receipts && info.expected?.length>0 && info.expected.every(p=>info.read?.includes(p));const text=wasRead?'Read':info.status==='delivered'?'Delivered':info.status==='failed'?'Not confirmed':info.status==='pending'?(info.received?.length?`Delivered to ${info.received.length}/${info.expected.length} · ${info.expected.length-info.received.length} pending`:'Pending · waiting for delivery'):info.status==='cancelled'?'Cancelled':'Sending…';node.append(el('span','',text));node.dataset.status=info.status;
  node.title=`Confirmed by ${info.received?.length || 0} of ${info.expected?.length || 0} intended recipients. This does not mean read.`;if(info.status==='pending'){const waiting=(info.expected||[]).filter(id=>!info.received?.includes(id)).map(id=>peerDetails(id,event.room).name);if(waiting.length)node.title+=' Awaiting: '+waiting.join(', ')+'. Offline recipients receive it when you are both connected.';}
  window.OchatChatRefresh?.delivery(row,node,text,info,wasRead);
  if(info.status==='pending')node.append(toolButton('Cancel',async()=>{await invoke('cancel_pending_message',{room:event.room,id:event.id});await refreshDeliveries(event.room);}));
  if(info.status==='failed' || info.status==='cancelled')node.append(toolButton('Retry',async()=>{await invoke('retry_message',{room:event.room,id:event.id});await refreshDeliveries(event.room);}));
}
async function refreshDeliveries(room,rows=$('timeline').querySelectorAll('[data-message-id]')){
  if(!unlocked || !room || selectedRoom!==room || deletedRooms.has(room))return;
  const generation=sessionGeneration,history=historyGeneration,request={};
  const pending=new Map();
  for(const row of rows){
    const event=row._toolEvent;
    if(!row.isConnected || event?.room!==room || event.type!=='message' || event.peer!==state.id || event.deleted)continue;
    // Overlapping page and live requests may complete out of order.
    row._deliveryRequest=request;
    pending.set(event.id,row);
  }
  if(!pending.size)return;
  const items=await invoke('message_deliveries',{room,ids:[...pending.keys()]});
  if(!unlocked || generation!==sessionGeneration || history!==historyGeneration || selectedRoom!==room || deletedRooms.has(room))return;
  for(const item of items || []){
    const row=pending.get(item.id);
    if(!row?.isConnected || row._deliveryRequest!==request)continue;
    deliveryStates.set(room+':'+item.id,item);
    renderDelivery(row);
  }
}
let messageMenuAnchor=null;
function closeMessageMenu(restore=true){
  const menu=$('message-tools-dialog');if(!menu.open)return;
  if(!restore)dialogReturnFocus.delete(menu.id);menu.close();messageMenuAnchor=null;
}
function placeMessageMenu(point,anchor){
  const menu=$('message-tools-dialog'),rect=menu.getBoundingClientRect(),origin=anchor?.getBoundingClientRect();
  const x=point?.x??origin?.right??12,y=point?.y??origin?.bottom??12;
  menu.style.left=Math.max(8,Math.min(innerWidth-(rect.width||224)-8,x))+'px';
  const chrome=document.querySelector('.app-header')?.getBoundingClientRect().bottom || 0;
  menu.style.top=Math.max(chrome+8,Math.min(innerHeight-(rect.height||300)-8,y))+'px';
}
function openMessageTools(event,{point,anchor}={}){
  if(!unlocked || !event || projectedEvent(event).deleted)return;
  closeMessageMenu(false);window.OchatEmojiPopover?.close(false);releaseTalk();
  const menu=$('message-tools-dialog'),room=selectedRoom,scope=draftKey(),generation=sessionGeneration;
  toolMessage=event;messageMenuAnchor=anchor||messageRow(event)?.querySelector('.message-toolbar button:last-child')||document.activeElement;
  dialogReturnFocus.set(menu.id,messageMenuAnchor);
  $('message-tools-context').textContent=`${event.name} · ${(window.OchatProductivity?.date(event.timestamp || Date.now()) || messageDate.format(new Date(event.timestamp || Date.now())))}${roomSnapshots.get(event.room)?.peers.some(p=>p.message_tools===false)?' · Some participants need Ochat 0.5 to see message changes.':''}`;
  const list=$('message-tools-actions');list.replaceChildren();
  const add=(label,callback,danger=false)=>{const b=toolButton(label,async()=>{if(!unlocked || generation!==sessionGeneration || room!==selectedRoom || scope!==draftKey())return;closeMessageMenu(false);await callback();},'message-menu-item'+(danger?' danger':''));b.setAttribute('role','menuitem');list.append(b);return b;};
  const voiceMessage=event.type==='file_offered';
  if(voiceMessage)add('Audio options',()=>{const options=messageRow(event)?.querySelector('.voice-options');if(options){options.open=true;options.querySelector('summary')?.focus();}});
  if(!voiceMessage){
  add('Reply',()=>beginReply(event));
  add('Add reaction…',()=>openReactions(event));
  add('Open thread',()=>window.OchatWorkspace?.openThread(event));
  add('Copy text',async()=>{await invoke('copy_text',{text:projectedEvent(event).text});toast('Message copied.');});
  const pinned=updatesFor(event).some(u=>u.change.kind==='pin'&&u.change.active);
  const pinButton=add(pinned?'Unpin message':'Pin message',()=>changeMessage(event,{kind:'pin',active:!pinned}));pinButton.disabled=snapshotFor(event.room)?.permissions?.pins===false;pinButton.title=pinButton.disabled?'Your role cannot pin messages':'';
  }
  if(event.peer===state.id){
    if(!voiceMessage)add('Edit message',()=>{toolMessage=event;$('edit-message-text').value=projectedEvent(event).text;$('edit-message-form').querySelector('.form-error').textContent='';show('edit-message-dialog');$('edit-message-text').focus();});
    add('Delete message…',()=>confirm('Delete this message?','Remove its content from this conversation. Deletion synchronizes when participants reconnect. Recipients may have kept copies or backups.','Delete message',()=>changeMessage(event,{kind:'edit',text:null,emojis:[]})),true);
  }
  window.OchatMenus?.decorateMessages(list);
  menu.show();placeMessageMenu(point,messageMenuAnchor);list.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
}
$('message-tools-dialog').addEventListener('close',()=>{if(!$('message-tools-dialog').open)messageMenuAnchor=null;});
$('message-tools-dialog').addEventListener('keydown',event=>{
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  const items=[...$('message-tools-actions').querySelectorAll('button:not(:disabled)')];if(!items.length)return;event.preventDefault();
  const i=items.indexOf(document.activeElement),next=event.key==='Home'?0:event.key==='End'?items.length-1:(i+(event.key==='ArrowUp'?-1:1)+items.length)%items.length;items[next].focus();
});
document.addEventListener('pointerdown',event=>{const menu=$('message-tools-dialog');if(menu.open&&!menu.contains(event.target))closeMessageMenu(false);},true);
document.addEventListener('keydown',event=>{const menu=$('message-tools-dialog');if(!menu.open || [...document.querySelectorAll('dialog[open]')].some(d=>d!==menu&&d.matches?.(':modal')))return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeMessageMenu();}else if(event.key==='Tab')closeMessageMenu(false);},true);
window.addEventListener('resize',()=>closeMessageMenu(false));
$('timeline').addEventListener('wheel',()=>closeMessageMenu(false),{passive:true});
$('edit-message-form').onsubmit=e=>{e.preventDefault();formAction(e.currentTarget,async()=>{const event=toolMessage;if(!event)throw Error('Choose a message first');await changeMessage(event,{kind:'edit',text:$('edit-message-text').value,emojis:[]});$('edit-message-dialog').close();$('edit-message-text').value='';});};
async function openReactions(event){
  toolMessage=event;const unicode=$('reaction-unicode'),custom=$('reaction-custom');unicode.replaceChildren();custom.replaceChildren();
  function button(emoji){const active=updatesFor(event).some(u=>u.actor===state.id&&u.change.kind==='reaction'&&u.change.emoji===emoji&&u.change.active);const b=toolButton('',async()=>{await changeMessage(event,{kind:'reaction',emoji,active:!active});if(!active)window.OchatPersonalization?.rememberEmoji(emoji);$('reaction-dialog').close();},'emoji-choice');b.setAttribute('aria-label',reactionLabel(emoji));b.setAttribute('aria-pressed',String(active));appendReactionIcon(b,emoji);return b;}
  if(window.OchatCatalog?.reactions)window.OchatCatalog.reactions(unicode,button);
  else for(const emoji of (window.OchatPersonalization?.orderedEmojis(unicodeEmojis) || unicodeEmojis))unicode.append(button(emoji));
  show('reaction-dialog');($('reaction-search')||unicode.querySelector('button'))?.focus();const generation=sessionGeneration,entries=await invoke('room_emojis',{room:event.room});if(!unlocked || generation!==sessionGeneration || toolMessage!==event)return;
  for(const entry of entries || [])if(!entry.removed)custom.append(button(`custom:${entry.hash}:${entry.name}`));emptyList(custom,'No room emojis yet.');
}
async function openCollection(kind){
  if(!selectedRoom)return;collectionRoom=selectedRoom;collectionKind=kind;collectionMode='all';collectionEntries=[];$('room-actions-dialog').close();$('collection-query').value='';$('collection-title').textContent=kind==='pins'?'Pinned messages':'Shared files & links';$('collection-tabs').hidden=kind==='pins';$('collection-status').textContent='Loading…';$('collection-results').replaceChildren();show('collection-dialog');const room=collectionRoom,generation=sessionGeneration;
  let loadedEntries;
  if(kind==='pins'){const updates=await invoke('message_updates',{room});const pinned=(updates || []).filter(u=>u.change.kind==='pin'&&u.change.active);loadedEntries=(await Promise.all(pinned.map(u=>invoke('message_by_id',{room,reference:u.message}).then(entry=>entry?{...entry,pinned_by:u.actor}:null)))).filter(e=>e && !e.event.deleted);}
  else loadedEntries=(await invoke('shared_items',{room})) || [];
  if(!unlocked || generation!==sessionGeneration || room!==collectionRoom || kind!==collectionKind)return;
  collectionEntries=loadedEntries;renderCollection();
}
function renderCollection(){
  const list=$('collection-results');list.replaceChildren();const query=$('collection-query').value.toLocaleLowerCase();
  for(const entry of collectionEntries){const event=entry.event,file=event.type==='file_offered',image=/^ochat-image:[a-f0-9]{64}$/.test(event.text||'');if(collectionMode==='files'&&!file || collectionMode==='links'&&(file||image) || collectionMode==='images'&&(!image && (!file || !/\.(png|jpe?g|webp|gif|avif)$/i.test(event.offer.name))))continue;const title=file?event.offer.name:messageSummary(event.text);if(!`${title} ${event.name}`.toLocaleLowerCase().includes(query))continue;
  const item=el('div','collection-item');item.append(el('strong','',file?event.offer.name:event.name),el('small','',`${event.name} · ${(window.OchatProductivity?.date(entry.timestamp) || new Date(entry.timestamp).toLocaleString('en-US'))}`));
  if(file)item.append(el('p','field-hint',`${size(event.offer.size)} · File offer, not an archived download`));else {if(image)window.OchatPersonalization?.image(item,{...event,room:entry.room});else item.append(el('p','collection-excerpt',messageSummary(event.text)));for(const url of messageLinks(event.text))item.append(linkAnchor(typeof url==='string'?url:url.url,typeof url==='string'?url:url.url));}
  if(entry.pinned_by)item.append(el('small','',`Pinned by ${entry.pinned_by===state.id?'you':peerDetails(entry.pinned_by,entry.room,entry.pinned_by.slice(0,8)).name}`));
  item.append(toolButton('View in conversation',async()=>{
    $('collection-dialog').close();
    await jumpMessage(entry.room,file?{...toolReference(event),attachment:true}:toolReference(event));
  }));list.append(item);}
  $('collection-status').textContent=`${list.children.length} item${list.children.length===1?'':'s'}`;
  if(!list.children.length){
    const labels={files:uiCopy('No shared files yet.','Aucun fichier partagé pour le moment.'),
      links:uiCopy('No links in this channel.','Aucun lien dans ce salon.'),
      images:uiCopy('No images in this channel.','Aucune image dans ce salon.'),
      all:uiCopy('No shared items yet.','Aucun élément partagé pour le moment.')};
    const message=query?uiCopy('No results for “','Aucun résultat pour « ')+$('collection-query').value+uiCopy('”.',' ».'):
      collectionKind==='pins'?uiCopy('No pinned messages. Use a message’s action menu to pin one.','Aucun message épinglé. Utilisez le menu d’un message pour l’épingler.'):labels[collectionMode];
    emptyList(list,message);
    if(query||collectionMode!=='all'&&collectionKind!=='pins'){
      const reset=el('button','text-button',uiCopy('Clear filters','Effacer les filtres'));
      reset.onclick=()=>{$('collection-query').value='';collectionMode='all';renderCollection();$('collection-query').focus();};
      list.append(reset);
    }
  }
  document.querySelectorAll('[data-collection]').forEach(b=>b.classList.toggle('selected',b.dataset.collection===collectionMode));
}
$('collection-query').oninput=renderCollection;document.querySelectorAll('[data-collection]').forEach(b=>b.onclick=()=>{collectionMode=b.dataset.collection;renderCollection();});
$('pinned-messages-button').onclick=()=>action($('pinned-messages-button'),()=>openCollection('pins'));$('shared-items-button').onclick=()=>action($('shared-items-button'),()=>openCollection('shared'));
function refreshActivity(){
  if(!unlocked)return Promise.resolve();
  // A read already in flight can predate an incoming event or Mark all.
  if(activityFlight){activityDirty=true;return activityFlight;}
  const generation=sessionGeneration;
  activityFlight=(async()=>{
    do{
      activityDirty=false;
      const items=await invoke('activity_items');
      if(!unlocked || generation!==sessionGeneration)return;
      activityEntries=(items || []).filter(entry=>!deletedRooms.has(entry.room));
      activityLoaded=true;activityError='';renderActivity();
    }while(activityDirty);
  })().catch(()=>{
    if(unlocked && generation===sessionGeneration){activityError='load';renderActivity();}
  }).finally(()=>{if(generation===sessionGeneration)activityFlight=null;});
  return activityFlight;
}
async function openActivityItem(item){
  if(!unlocked)return;
  dialogReturnFocus.delete('activity-dialog');
  $('activity-dialog').close();
  if(item.kind==='request'){
    setNavigationSection('friends');
    if($('navigation-dialog').contains($('navigation-friends')))openNavigation($('friends-button'));
    else if(navigationModal)closePanel('navigation-dialog',false);
    window.OchatCommunity?.revealFriend(item.peer);
  }else if(item.kind==='call')await selectRoom(item.entry.room);
  else{
    if(selectedRoom===item.entry.room)setNavigationSection('rooms');
    await jumpMessage(item.entry.room,toolReference(item.entry.event));
  }
}
function createActivityRow(item){
  const row=el('div','activity-row');
  row.setAttribute('translate','no');
  row.heading=el('h3','activity-group');
  row.button=el('button','activity-entry');row.button.type='button';
  const face=el('span','activity-face'),copy=el('span','activity-copy'),line=el('span','activity-line');
  face.setAttribute('aria-hidden','true');
  row.avatar=el('span','avatar');face.append(row.avatar);
  if(window.OchatActivity)face.append(window.OchatActivity.icon(item.kind));
  row.nameNode=el('strong','activity-author');row.kindLabel=el('span','activity-kind');
  row.when=el('time');line.append(row.nameNode,row.kindLabel,row.when);
  row.excerpt=el('span','activity-preview');row.context=el('span','activity-context');
  copy.append(line,row.excerpt,row.context);
  row.openLabel=el('span','activity-action');
  row.dot=el('span','activity-dot');row.dot.setAttribute('role','img');
  row.button.append(face,copy,row.openLabel,row.dot);
  row.append(row.heading,row.button);
  return row;
}
function updateActivityRow(row,item){
  row.dataset.kind=item.kind;
  row.heading.hidden=!item.group;row.heading.textContent=item.group || '';
  row.nameNode.textContent=item.name;row.nameNode.title=item.name;row.kindLabel.textContent=item.label;
  row.when.hidden=!item.time;row.when.textContent=item.time || '';row.when.title=item.date || '';
  row.excerpt.hidden=!item.text;row.excerpt.textContent=item.text || '';
  row.context.hidden=!item.context;row.context.textContent=item.context || '';
  row.openLabel.textContent=item.action;
  row.dot.hidden=!item.unseen;row.dot.setAttribute('aria-label',item.unseenLabel);
  profileAvatar(row.avatar,item.name,item.avatar,item.peer);
  row.button.onclick=()=>openActivityItem(item).catch(toast);
}
function updateActivityBadge(requests,unread=activityEntries.filter(entry=>!entry.event.activity_seen).length){
  const count=unread+requests;
  const badge=count?`Activity (${count})`:'Activity';
  if($('activity-button').textContent!==(window.OchatI18n?.t(badge) ?? badge))$('activity-button').textContent=badge;
  return count;
}
function renderActivity(){
  const t=value=>window.OchatI18n?.t(value) ?? value;
  const pending=friends.filter(friend=>friend.status==='incoming');
  const unread=activityEntries.filter(entry=>!entry.event.activity_seen).length;
  const count=updateActivityBadge(pending.length,unread);
  $('review-activity').disabled=activityReview || !unread;
  $('review-activity').hidden=!activityReview && !unread;
  const items=pending.map(friend=>({
    key:'request:'+friend.peer,kind:'request',name:friend.name,peer:friend.peer,avatar:friend.avatar_hash,
    label:t('Friend request'),action:t('Review request'),unseen:true,unseenLabel:t('Pending')
  }));
  const savedRooms=new Map(rooms.map(room=>[room.id,room]));
  for(const entry of activityEntries){
    const event=entry.event;
    const kind=event.type==='missed_call'?'call':event.reply_to?.peer===state?.id?'reply':'mention';
    const label=t(kind==='call'?'Missed call':kind==='reply'?'Reply to your message':'Mentioned you');
    const saved=savedRooms.get(entry.room);
    const room=saved?.capacity===2 && saved.name===event.name?t('Direct message'):saved?.name || t('Saved conversation');
    const channel=channelContextFor(entry.room)?.channels?.find(c=>c.id===eventChannel(event));
    items.push({
      key:[entry.room,event.type,event.peer,event.id].join(':'),kind,label,entry,
      name:event.name,peer:event.peer,avatar:event.avatar_hash,action:t('Open'),
      text:messageSummary(event.text),context:channel?room+'  ·  #'+channel.name:room,
      unseen:!event.activity_seen,unseenLabel:t('Unread')
    });
  }
  const list=$('activity-results'),focus=list.contains(document.activeElement)?document.activeElement:null;
  const shown=window.OchatActivity?.view(items,{count,loaded:activityLoaded,error:activityError}) ?? items;
  syncKeyed(list,shown,item=>item.key,createActivityRow,updateActivityRow);
  if(focus && document.activeElement!==focus)(focus.isConnected?focus:$('activity-query')).focus({preventScroll:true});
}
$('activity-button').onclick=()=>{
  if(!unlocked)return;
  window.OchatActivity?.reset();
  renderActivity();show('activity-dialog');
  dialogReturnFocus.set('activity-dialog',window.innerWidth<900?$('navigation-toggle'):$('activity-button'));
  refreshActivity();
};
$('review-activity').onclick=async()=>{
  if(!unlocked || activityReview)return;
  const generation=sessionGeneration;
  activityReview=true;$('review-activity').disabled=true;
  try{
    await invoke('review_activity');
    if(unlocked && generation===sessionGeneration)await refreshActivity();
  }catch{if(unlocked && generation===sessionGeneration)activityError='review';}
  finally{
    if(unlocked && generation===sessionGeneration){
      activityReview=false;renderActivity();window.OchatActivity?.reviewed(!activityError);
    }
  }
};
$('toggle-fingerprint').onclick=()=>{fingerprintOpen=!fingerprintOpen;renderPeerCard();};
$('copy-fingerprint').onclick=()=>action($('copy-fingerprint'),async()=>{await invoke('copy_text',{text:verificationTarget?.fingerprint || ''});toast('Fingerprint copied.');});
for(const [id,verified] of [['confirm-verification',true],['remove-verification',false]])$(id).onclick=()=>action($(id),async()=>{const data=verificationTarget;if(!data)return;await invoke('verify_identity',{peer:data.peer,fingerprint:data.fingerprint,verified});data.verified=verified;verificationCache.set(data.peer,data);fingerprintOpen=!verified;}).then(()=>{if(verificationTarget&&!$('peer-verification').hidden)$(verified?'remove-verification':'confirm-verification').focus({preventScroll:true});});
// A slow response from an earlier opening must never fill or restart a closed panel.
let diagnosticDevices=[], diagnosticEpoch=0, diagnosticRequest=0;
const diagnosticOpen=epoch=>unlocked && epoch===diagnosticEpoch && $('voice-diagnostics-dialog').open;
async function refreshDiagnostics() {
  const epoch=diagnosticEpoch, generation=sessionGeneration, request=++diagnosticRequest;
  const data=await invoke('voice_diagnostics');
  if(!diagnosticOpen(epoch) || request!==diagnosticRequest || generation!==sessionGeneration)return;
  renderDiagnostics(data,diagnosticDevices);
}
function renderDiagnostics(data, devices) {
  const t=text=>window.OchatI18n?.t(text) || text;
  const audio=data.audio || {}, snapshot=data.snapshot, network=data.network;
  const device=(input,id)=>devices.find(d=>d.input===input && (id?d.id===id:d.is_default));
  const mic=device(true,audio.input_device),output=device(false,audio.output_device);
  const channel=snapshot?.channels?.find(c=>c.id===snapshot.voice_channel);
  const room=snapshot?.room;
  $('voice-diagnostics-room').textContent=room ?
    (conversationContext(room.id).title || room.name) + (channel?' · '+channel.name:'') : t('No active voice session');
  const volume=value=>Math.round((value || 0)*100)+'%';
  for(const [meter,label,level] of [['diagnostic-level','quality-input-value',data.level],
    ['diagnostic-playback','quality-output-value',network?.playback?.level]]) {
    const value=Number.isFinite(level) ? Math.min(1,Math.max(0,level)) : null;
    $(meter).value=value ?? 0;
    $(label).textContent=value===null?'—':volume(value);
    $(meter).setAttribute('aria-valuetext',value===null?t('Not measured'):volume(value));
  }
  const peers=(snapshot?.peers || []).filter(p=>p.voice && (!snapshot.voice_channel || p.voice_channel===snapshot.voice_channel));
  const latency=p=>Number.isFinite(p.latency_ms) && p.latency_ms>0?Math.round(p.latency_ms):null;
  const latencies=peers.map(latency).filter(n=>n!==null);
  const high=latencies.some(n=>n>250);
  const participants=new Set(peers.map(p=>p.id));
  const loss=network?.peers?.some(p=>participants.has(p.id) && p.missing_percent>=5);
  const quality=$('quality-summary');
  const status=!snapshot || !peers.length ? 'idle' : high || loss ? 'poor' :
    latencies.length!==peers.length ? 'unknown' : latencies.some(n=>n>150)?'fair':'good';
  quality.dataset.quality=status;
  quality.textContent=t(({idle:snapshot?'Waiting for participants':'No active voice session',
    unknown:'Measuring connection…',poor:loss?'Packet loss detected':'High latency',
    fair:'Moderate latency',good:'Low latency'})[status]);
  const advice=!snapshot?'Join a voice room or accept a call first.':
    !mic?'Your selected microphone is unavailable. Choose a microphone in Audio settings.':
    !output?'Your selected output is unavailable. Choose speakers or headphones in Audio settings.':
    snapshot.deafened?'Turn sound back on to hear the call.':
    snapshot.muted?'Your microphone is muted. Unmute in the voice dock.':
    audio.output_volume===0?'Listening volume is zero. Increase it in Audio settings.':
    audio.input_volume===0?'Microphone volume is zero. Increase it in Audio settings.':
    network?.clipped_blocks?'Microphone clipping detected. Lower microphone volume in Audio settings.':
    high || loss?'Pause large transfers or try a more stable connection.':
    !peers.length?'No other participant has joined voice.':
    audio.push_to_talk?'Hold your push-to-talk button to transmit.':
    !latencies.length?'Waiting for latency measurements.':'';
  const hint=$('voice-diagnostics-advice');
  if(hint.textContent!==t(advice))hint.textContent=t(advice);
  const list=$('voice-diagnostics-peers');
  $('quality-count').textContent=String(peers.length);
  syncKeyed(list,peers,p=>p.id,()=>{
    const row=el('div','quality-peer');
    row.append(el('span','avatar'),el('strong'),el('span','quality-route'),el('span','quality-ping'));
    return row;
  },(row,p)=>{
    const [avatar,name,route,ping]=row.children;
    profileAvatar(avatar,p.name,p.avatar_hash,p.id);
    name.textContent=p.name;
    route.textContent=t(p.route==='direct'?'Direct':p.route==='relay'?(settings?.tor_enabled?'Tor → relay':'Relayed'):'Route unavailable');
    const ms=latency(p);
    ping.dataset.quality=ms===null?'unknown':ms>250?'poor':ms>150?'fair':'good';
    ping.textContent=ms===null?t('Not measured'):ms+' ms'+(ms>250?' · '+t('High latency'):'');
  });
  const facts=$('voice-diagnostics-facts');
  facts.replaceChildren();
  const processing=[audio.noise_suppression?'Noise suppression':null,audio.echo_cancellation?'Echo cancellation':null,
    audio.automatic_gain?'Automatic gain':null].filter(Boolean).map(t).join(' · ');
  for(const [label,value] of [
    ['Microphone',mic?.name || t('Selected device unavailable')],
    ['Speakers or headphones',output?.name || t('Selected device unavailable')],
    ['Transmission',t(!snapshot?'Stopped':snapshot.muted?'Muted':audio.push_to_talk?
      (snapshot.speaking?'Push-to-talk · transmitting':'Push-to-talk · hold to transmit'):'Open microphone')],
    ['Microphone volume',volume(audio.input_volume)],['Listening volume',volume(audio.output_volume)],
    ['Processing',processing || t('Off')]]) {
    const row=el('div');
    row.append(el('dt','',t(label)),el('dd','',value));
    facts.append(row);
  }
  $('quality-network').replaceChildren();
  window.OchatWorkspace?.diagnostics(data,$('quality-network'),participants);
}
async function refreshDiagnosticDevices(epoch=diagnosticEpoch) {
  const generation=sessionGeneration;
  const devices=await invoke('audio_devices');
  if(diagnosticOpen(epoch) && generation===sessionGeneration)diagnosticDevices=devices || [];
}
$('voice-diagnostics-button').onclick=()=>action($('voice-diagnostics-button'),async()=>{
  const epoch=++diagnosticEpoch;
  show('voice-diagnostics-dialog');
  await refreshDiagnosticDevices(epoch);
  if(!diagnosticOpen(epoch))return;
  async function poll(){
    if(!diagnosticOpen(epoch))return;
    try{await refreshDiagnostics();}catch(error){if(diagnosticOpen(epoch))toast(error,'error');}
    if(diagnosticOpen(epoch))diagnosticPoll=setTimeout(poll,1500);
  }
  await poll();
});
$('diagnostics-refresh-devices').onclick=()=>action($('diagnostics-refresh-devices'),async()=>{
  const epoch=diagnosticEpoch;
  await refreshDiagnosticDevices(epoch);
  if(diagnosticOpen(epoch))await refreshDiagnostics();
});
$('dock-audio-settings').onclick=()=>action($('dock-audio-settings'),async()=>{await openSettings();document.querySelector('[data-settings-tab="audio"]')?.click();});
$('voice-diagnostics-dialog').addEventListener('close',()=>{
  ++diagnosticEpoch; clearTimeout(diagnosticPoll); diagnosticPoll=null; diagnosticDevices=[];
  $('quality-details').open=false;
  for(const id of ['diagnostic-level','diagnostic-playback'])$(id).value=0;
  for(const id of ['quality-summary','quality-input-value','quality-output-value','quality-count','quality-network',
    'voice-diagnostics-room','voice-diagnostics-facts','voice-diagnostics-advice','voice-diagnostics-peers'])$(id).replaceChildren();
});
$('diagnostics-settings').onclick=()=>{$('voice-diagnostics-dialog').close();openSettings().then(()=>document.querySelector('[data-settings-tab="audio"]')?.click()).catch(toast);};
function clearMessageTools(){
  clearInterval(diagnosticPoll);diagnosticPoll=null;diagnosticDevices=[];toolUpdates.clear();deliveryStates.clear();verificationCache.clear();toolMessage=null;collectionEntries=[];collectionRoom=null;verificationTarget=null;
  activityEntries=[];activityFlight=null;activityDirty=false;activityLoaded=false;activityReview=false;activityError='';
  window.OchatActivity?.reset();
  for(const id of ['message-tools-dialog','edit-message-dialog','reaction-dialog','collection-dialog','activity-dialog','voice-diagnostics-dialog'])$(id).close();
  for(const id of ['message-tools-actions','message-tools-context','collection-results','activity-results','verification-fingerprint','verification-hint','voice-diagnostics-facts','voice-diagnostics-peers','voice-diagnostics-room','voice-diagnostics-advice','reaction-custom'])$(id).replaceChildren();
  $('edit-message-text').value='';$('collection-query').value='';$('peer-verification-status').textContent='';$('activity-button').textContent='Activity';$('activity-button').disabled=true;
}
setInterval(()=>{if(!unlocked)return;if([...deliveryStates].some(([key,value])=>key.startsWith(selectedRoom+':')&&value.status==='sending'))refreshDeliveries(selectedRoom).catch(()=>{});},3000);
setInterval(()=>{if(unlocked){refreshActivity().catch(()=>{});if(!$('navigation-friends').hidden)refreshFriends().catch(()=>{});}},15000);

window.OchatPresentation?.connect({
  canInteract:()=>unlocked && !hasBlockingDialog(),
  conversations:()=>{setNavigationSection('rooms');openNavigation();$('navigation-rooms-button').focus({preventScroll:true});},
  search:()=>{if(!$('search-button').disabled)$('search-button').click();},
  settings:()=>$('settings-button').click(),
  composer:()=>{if(!$('message').disabled)$('message').focus();},
  lock:()=>$('lock-button').click(),
  dismiss:dialog=>{if(['navigation-dialog','details-dialog','room-actions-dialog'].includes(dialog.id))closePanel(dialog.id);else dialog.close();},
  messageMenu:(row,event)=>{if(row._toolEvent)openMessageTools(row._toolEvent,{point:event&&(event.clientX||event.clientY)?{x:event.clientX,y:event.clientY}:undefined});}
});

window.OchatDiscord?.init();

window.OchatFeatures?.init({invoke:(command,args)=>command==='send_dropped_files'?invokeImage(command,args):invoke(command,args),toast,show,action,context:()=>({unlocked,generation:sessionGeneration,voice:activeVoice(),room:selectedRoom,channel:selectedChannel(),channelTitle:channel=>snapshotFor(selectedRoom)?.channels?.find(c=>c.id===channel&&c.kind==='text')?.name,settings,state,replyTo:replyDrafts.get(draftKey()) || null,roomTitle:id=>conversationContext(id).title}),refreshSettings:next=>{settings=next;},openVolume:peer=>peerDetails(peer,activeVoice()?.room.id,peer)});

window.OchatChannels?.init({invoke,toast,show,confirm,releaseTalk,selectText:selectTextChannel,context:()=>({unlocked,generation:sessionGeneration,room:selectedRoom,tor_enabled:!!settings?.tor_enabled,voice:activeVoice(),state:snapshotFor(selectedRoom)}),refresh:async()=>{const generation=sessionGeneration;const snapshots=await invoke('room_snapshots');if(!unlocked || generation!==sessionGeneration)return;for(const snapshot of snapshots){if(snapshot.room){roomSnapshots.set(snapshot.room.id,snapshot);if(snapshot.room.id===selectedRoom)state=snapshot;}}render();},profile:peer=>showPeer(peer.id,peer.name,selectedRoom),avatar:(node,peer)=>profileAvatar(node,peer.name,peer.avatar_hash,peer.id)});

window.OchatGifPicker?.init({invoke:(command,args)=>['send_risibank_image','send_saved_image','send_clipboard_image'].includes(command)?invokeImage(command,args):invoke(command,args),toast,show,context:()=>({unlocked,generation:sessionGeneration,room:selectedRoom,channel:selectedChannel(),replyTo:replyDrafts.get(draftKey()) || null})});
window.OchatPersonalization?.init({contactPresence,invoke:(command,args)=>command==='send_clipboard_image'?invokeImage(command,args):invoke(command,args),toast,show,profileAvatar,insert:insertEmoji,emojis:unicodeEmojis,context:()=>({unlocked,generation:sessionGeneration,state,settings,imageToken:imageRequestToken,room:selectedRoom,channel:selectedChannel(),replyTo:replyDrafts.get(draftKey()) || null}),refresh:async()=>{const generation=sessionGeneration,next=await invoke('snapshot');if(unlocked&&generation===sessionGeneration){state=next;render();}},privateUnread:()=>allRooms().filter(r=>r.capacity===2).reduce((sum,r)=>sum+(unread.get(r.id)||0),0),commonRooms:peer=>allRooms().filter(r=>r.capacity!==2 && (snapshotFor(r.id)?.members || roomMembers.get(r.id) || []).some(m=>m.id===peer)).map(r=>r.name)});

function fillSearchChannels(room=selectedRoom){const select=$('search-channel');select.replaceChildren();const all=el('option','','All channels');all.value='';select.append(all);for(const channel of channelContextFor(room)?.channels || []){if(channel.kind!=='text')continue;const option=el('option','','# '+channel.name);option.value=channel.id;select.append(option);}select.disabled=select.options.length<=1;}
function setupAudioPreferences(){
  const panel=document.querySelector('[data-settings-panel="audio"]');const section=el('div','audio-processing-options');
  const label=el('label','','Noise reduction');label.htmlFor='noise-profile';const profile=el('select');profile.id='noise-profile';for(const [value,text]of [['off','Off'],['balanced','Balanced'],['strong','Strong']]){const option=el('option','',text);option.value=value;profile.append(option);}profile.value='balanced';
  const sensitivity=el('label','checkbox-row'),automatic=el('input');automatic.id='automatic-sensitivity';automatic.type='checkbox';automatic.checked=true;sensitivity.append(automatic,el('span','','Automatic voice sensitivity'));
  const thresholdLabel=el('label','','Voice threshold (RMS)'),threshold=el('input');threshold.id='voice-threshold';threshold.type='number';threshold.min='0.0001';threshold.max='0.25';threshold.step='0.0001';threshold.value='0.02';thresholdLabel.htmlFor=threshold.id;
  const senseLabel=el('label','','Manual sensitivity'),sense=el('input'),senseValue=el('output');sense.id='voice-sensitivity';sense.type='range';sense.min='0';sense.max='100';sense.step='1';senseLabel.htmlFor=sense.id;senseValue.id='voice-sensitivity-label';sense.oninput=()=>{threshold.value=(10**(-1-Number(sense.value)*3/100)).toFixed(5);updateVoiceSensitivity();};threshold.oninput=updateVoiceSensitivity;const detection=el('p','field-hint','Waiting for speech');detection.id='microphone-detection';detection.setAttribute('role','status');threshold.disabled=true;automatic.onchange=updateVoiceSensitivity;$('noise-suppression').closest('label').hidden=true;section.append(label,profile,sensitivity,senseLabel,sense,senseValue,thresholdLabel,threshold,el('p','field-hint','Higher sensitivity detects quieter speech. Lower thresholds may also pick up more background noise. Balanced noise reduction is recommended for quiet speech.'),detection);panel.querySelector('meter')?.before(section);$('test-description').textContent='Records five seconds locally, then plays Original followed by Processed audio. Nothing is sent or saved.';
  const search=el('select');search.id='search-channel';search.setAttribute('aria-label','Search channel');$('search-scope').after(search);search.onchange=()=>{searchSummary();if($('search-query').value.trim())runSearch();};
}
function updateVoiceSensitivity(){const threshold=$('voice-threshold'),sense=$('voice-sensitivity');if(!sense)return;const value=Math.max(.0001,Math.min(.25,Number(threshold.value)||.02));sense.value=String(Math.max(0,Math.min(100,(-Math.log10(value)-1)/3*100)));sense.disabled=threshold.disabled=$('automatic-sensitivity').checked;$('voice-sensitivity-label').textContent=sense.disabled?'Automatic · adapts to quiet speech':`${Math.round(Number(sense.value))}% sensitivity · ${Math.round(20*Math.log10(value))} dBFS`;}
setupAudioPreferences();

function updateNotificationSummary(){
  const parent=$('room-notifications-dialog').dataset.parentRoom;
  if(!parent||!notificationRoom)return;
  const group=settings.room_notifications?.[parent]||{},own=settings.room_notifications?.[notificationRoom]||{};
  const inherited=parent===notificationRoom?{}:group;
  const scope=$('room-notification-scope'),resolved=inherited.scope||settings.notification_scope||'mentions_and_direct';
  const base=uiCopy('Default','Par défaut')+' · ';
  const scopes={all:uiCopy('All messages','Tous les messages'),mentions_and_direct:uiCopy('Direct & mentions','Privés et mentions'),mentions:uiCopy('Mentions only','Mentions'),muted:uiCopy('Muted','En sourdine')};
  scope.options[0].textContent=base+scopes[resolved];
  for(const [suffix,enabled] of [['sound',settings.message_sound!==false&&inherited.sound!==false],
    ['preview',!settings.hide_notification_identity&&(inherited.previews??settings.notification_previews)],
    ['ring',settings.ringtone!==false&&inherited.ringtone!==false]]){
    $('room-notification-'+suffix).options[0].textContent=base+(enabled?uiCopy('On','activé'):uiCopy('Off','désactivé'));
  }
  const workspace=settings.workspace||{},until=Math.max(own.snoozed_until||0,group.snoozed_until||0,workspace.snoozed_until||0);
  const channel=channelContextFor(parent)?.channels?.find(c=>c.id===notificationRoom);
  const details=[channel?'#'+channel.name:conversationContext(parent).direct?uiCopy('Private chat','Discussion privée'):uiCopy('Entire group','Tout le groupe')];
  if(until>Date.now())details.push(uiCopy('Paused until ','En pause jusqu’au ')+new Date(until).toLocaleString(document.documentElement.lang||'en'));
  if(workspace.quiet_enabled)details.push(uiCopy('Quiet hours scheduled','Plages de silence programmées'));
  if(settings.availability==='busy')details.push(uiCopy('Do not disturb','Ne pas déranger'));
  if(settings.hide_notification_identity)details.push(uiCopy('Names and previews hidden','Noms et aperçus masqués'));
  if(settings.desktop_notifications===false)details.push(window.OchatMobile?.ios?uiCopy('iPhone notifications off','Notifications iPhone désactivées'):window.OchatAndroid?uiCopy('Android notifications off','Notifications Android désactivées'):uiCopy('Desktop alerts off','Alertes du bureau désactivées'));
  $('notification-effective').textContent=details.join(' · ');
}
function setupNotificationTargets(){
  const label=el('label','','Apply to');label.htmlFor='notification-target';const select=el('select');select.id='notification-target';for(const [value,text]of [['room','Entire conversation'],['channel','Current text channel']]){const option=el('option','',text);option.value=value;select.append(option);}
  const title=$('room-notifications-name');title.after(label,select);
  select.onchange=()=>{const parent=$('room-notifications-dialog').dataset.parentRoom,channel=selectedChannel(parent);notificationRoom=select.value==='channel'?channel:parent;const preference=settings.room_notifications?.[notificationRoom] || {};$('room-notifications-name').textContent=conversationContext(parent).title;$('room-notification-scope').value=preference.scope || 'inherit';for(const [id,key]of [['sound','sound'],['preview','previews'],['ring','ringtone']])$('room-notification-'+id).value=preference[key]==null?'inherit':preference[key]?'on':'off';updateNotificationSummary();};
}
setupNotificationTargets();

window.OchatChatMedia?.init({invoke,toast});
window.OchatMessageMedia?.init({invoke,context:()=>({unlocked,generation:sessionGeneration,imageToken:imageRequestToken,room:selectedRoom})});
window.OchatRichText?.init?.();
window.OchatProfiles?.init({closed:()=>{inspectedPeer=null;renderPeerCard();},toast,emojis:()=>window.OchatPersonalization.orderedEmojis(unicodeEmojis),remember:value=>window.OchatPersonalization.rememberEmoji(value),avatar:(node,person)=>profileAvatar(node,person.name||'You',person.avatar_hash,person.id)});
window.OchatCommunity?.init();
window.OchatEmoji?.init();

window.OchatPhotoCrop?.init({invoke,toast,context:()=>({unlocked,generation:sessionGeneration})});

window.OchatUpdates?.init({invoke,toast,openExternalLink,context:()=>({unlocked,generation:sessionGeneration,settings})});

window.OchatDiscordWebhook?.init({invoke,context:()=>({unlocked,generation:sessionGeneration})});
window.OchatFriendRecency?.init({invoke,promote:promotePrivateConversation,context:()=>({unlocked,friends})});

window.OchatMobileVoice?.init({invoke,toast});
window.OchatVoiceMessages?.init({
  invoke, error: error => toast(String(error?.message || error)),
  context: () => ({unlocked, room:selectedRoom, channel:selectedChannel(), connected:!!selectedRoom && isActiveRoom() && (state?.room?.capacity===2 || !!selectedChannel()), voice:[...roomSnapshots.values()].some(s => s.voice || s.call)})
});

window.OchatAccountRecovery?.init({
  invoke, mode:setAuthMode, clearPasswords, toast,
  context:()=>({unlocked,generation:sessionGeneration,exists:accountExists}),
  accountRemoved:()=>{accountExists=false;}
});
