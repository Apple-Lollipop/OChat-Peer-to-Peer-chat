/* Presentation for friends, privacy and shared controls. Network state is supplied by the app. */
(() => {
  const $=id=>document.getElementById(id);
  const fold=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase();
  function focusFriend(peer,retry=false){
    if($('navigation-friends').hidden||document.querySelector('dialog:modal:not(#navigation-dialog)'))return;
    const list=$(retry?'sent-friend-list':'accepted-friend-list');
    const row=[...(list?.querySelectorAll('.friend-row:not([hidden])')||[])].find(el=>el.dataset.peer===peer);
    const target=row?.querySelector(retry?'.friend-controls button':'.friend-more summary');
    const fallback=$('friends-start').hidden?$('friends-search'):$('add-friend-toggle');
    (target?.getClientRects().length?target:fallback).focus();
  }
  const node=(tag,className,text)=>{const n=document.createElement(tag);n.className=className||'';if(text!==undefined)n.textContent=text;return n;};
  let filter='friends',chosen=false,counts={accepted:0,incoming:0,outgoing:0},privacy={enabled:false,ready:false};
  function onion(){const icon=node('span','onion-glyph');icon.setAttribute('aria-hidden','true');return icon;}
  function badge(parent,person){
    let mark=[...parent.children].find(n=>n.classList.contains('peer-tor'));
    if(!person?.online || person.tor_enabled!==true){mark?.remove();return;}
    if(!mark){mark=node('span','peer-tor');mark.append(onion());mark.setAttribute('role','img');parent.append(mark);}
    const label=person.route==='self'?'Tor enabled on this device':'Tor enabled · reported by this peer';
    mark.title=label;mark.setAttribute('aria-label',label);
  }
  function matchesTab(row,kind){
    if(kind==='requests'||filter==='friends')return true;
    return filter==='online'?row.dataset.online==='true':row.dataset.favorite==='true';
  }
  function filterFriends(){
    if(!$('friends-search'))return;
    const query=fold($('friends-search').value.trim()),accepted=$('accepted-friend-list');let visible=0;
    const first=!counts.accepted&&!counts.incoming&&!counts.outgoing;
    $('friends-start').hidden=!first;
    $('friends-search').closest('.friends-toolbar').hidden=first;
    const tally=selector=>accepted?.querySelectorAll('.friend-row'+selector).length||0,favorites=tally('[data-favorite="true"]');
    $('friends-online-count').textContent=String(tally('[data-online="true"]'));$('friends-favorites-count').textContent=String(favorites);
    document.querySelector('[data-friends-filter="favorites"]').hidden=!favorites;if(!favorites&&filter==='favorites')filter='friends';
    for(const [id,kind]of [['accepted-friend-list','friends'],['received-friend-list','requests'],['sent-friend-list','requests']]){
      const list=$(id);if(!list)continue;let matches=0;
      const active=(filter==='requests')===(kind==='requests');
      for(const row of list.querySelectorAll('.friend-row')){row.hidden=!active||!matchesTab(row,kind)||(!!query&&!row.dataset.search?.includes(query));if(!row.hidden)matches++;}
      for(const group of list.querySelectorAll('.friend-group')){const shown=group.querySelectorAll('.friend-row:not([hidden])').length;group.hidden=!shown;group.firstElementChild.textContent=group.dataset.label+' — '+shown;}
      if(kind==='requests'&&active){
        const total=list.querySelectorAll('.friend-row').length;
        const counter=list.parentElement.querySelector('h3 span');
        if(counter)counter.textContent=matches===total?String(total):matches+(document.documentElement.lang==='fr'?' sur ':' of ')+total;
      }
      list.parentElement.hidden=!active||matches===0;if(active)visible+=matches;
    }
    $('friends-empty').hidden=first||visible!==0;
    $('friends-empty').textContent=query?'No matching people.':filter==='requests'?'No pending requests. New invitations will appear here.':filter==='online'?'None of your friends are online right now.':'Add a friend with their contact ID to start a private chat.';
    for(const b of document.querySelectorAll('[data-friends-filter]'))b.setAttribute('aria-pressed',String(b.dataset.friendsFilter===filter));
  }
  function friends(next){
    // On the sender's side there is no local Accept click to reveal the new
    // contact. Follow the last accepted request out of the empty requests tab.
    if(filter==='requests' && next.accepted>counts.accepted && counts.incoming+counts.outgoing && !next.incoming && !next.outgoing)filter='friends';
    counts=next;if(!$('friends-search'))return;
    if(!counts.accepted&&!counts.incoming&&!counts.outgoing){filter='friends';chosen=false;$('friends-search').value='';}
    if(!chosen&&(counts.accepted||counts.incoming||counts.outgoing)){filter=counts.accepted?'friends':'requests';chosen=true;}
    $('friends-all-count').textContent=String(counts.accepted);$('friends-requests-count').textContent=String(counts.incoming+counts.outgoing);
    $('friends-requests-count').classList.toggle('has-incoming',counts.incoming>0);
    for(const row of $('friend-list').querySelectorAll('.friend-row')){
      const controls=row.querySelector('.friend-controls'),remove=controls?.querySelector('.danger'),identity=row.querySelector('.friend-identity');
      if(remove&&!row.querySelector('.friend-more')){
        const menu=node('details','friend-more'),summary=node('summary','','•••');summary.setAttribute('aria-label','More options for '+row.querySelector('strong').textContent);
        const content=node('div','friend-more-content');if(identity)content.append(identity);const profile=controls.querySelector('.friend-profile-action');if(profile)content.append(profile);content.append(remove);menu.append(summary,content);controls.append(menu);
      }
    }
    filterFriends();
  }
  function showAddFriend(open,focus=true){
    $('add-friend-form').hidden=!open;
    $('add-friend-toggle').setAttribute('aria-expanded',String(open));
    if(focus)$(open?'friend-contact-id':'add-friend-toggle').focus();
  }
  function revealFriend(peer,kind='requests'){
    showAddFriend(false,false);
    $('friends-search').value='';filter=kind;chosen=true;filterFriends();
    const row=[...$('friend-list').querySelectorAll('.friend-row')].find(item=>item.dataset.peer===peer&&!item.hidden);
    const target=row?.querySelector('.friend-heading')||document.querySelector('[data-friends-filter="'+kind+'"]');
    target?.focus({preventScroll:true});
    (row||target)?.scrollIntoView?.({block:'nearest'});
  }
  function invitationInContactField(){
    const value=$('friend-contact-id').value.trim();
    return /^(ochat[23]|ochat-invite):/.test(value) || window.OchatInvitations?.kind(value)==='room';
  }
  function setupContactCodes(){
    const join=$('join-form'),contact=$('friend-contact-id'),invitation=$('invitation-input');
    const useContact=node('button','text-button','Add this contact instead');
    useContact.type='button';useContact.id='join-use-contact';useContact.hidden=true;
    join.querySelector('.form-error').before(useContact);
    const useInvitation=$('friend-use-invitation');
    const contactInJoinField=()=>invitation.value.trim().startsWith('ochat-contact2:') || window.OchatInvitations?.kind(invitation.value.trim())==='contact';
    // Both entry points accept pasted codes. Only forward one after the user
    // chooses the appropriate action. Neither route should ever submit a key.
    for(const field of [contact,invitation]){
      const form=field.form,submit=form.querySelector('button[type="submit"]');
      const handleCode=()=>{
        const key=field.value.trim().startsWith('ochat-recovery1:');
        if(key)field.value='';
        form.querySelector('.form-error').textContent=key?'Keep your recovery key private. Never share it as an invitation or contact ID.':'';
        const wrong=field===contact?invitationInContactField():contactInJoinField();
        const redirect=field===contact?useInvitation:useContact;
        if(field===invitation){if(!redirect.hidden||wrong)submit.disabled=wrong;}
        else if(key||wrong)submit.disabled=true;
        redirect.hidden=!wrong;
        return key||wrong;
      };
      field.addEventListener('input',handleCode);
      form.addEventListener('submit',event=>{
        if(!handleCode())return;
        event.preventDefault();event.stopImmediatePropagation();
      },true);
    }
    useInvitation.onclick=()=>{
      if(!invitationInContactField())return;
      invitation.value=contact.value.trim();contact.value='';
      for(const field of [contact,invitation])field.dispatchEvent(new Event('input'));
      showAddFriend(false);$('join-button').click();
    };
    useContact.onclick=()=>{
      if(!contactInJoinField())return;
      contact.value=invitation.value.trim();invitation.value='';
      for(const field of [contact,invitation])field.dispatchEvent(new Event('input'));
      $('join-dialog').close();$('friends-button').click();showAddFriend(true);
    };
  }
  function setupFriends(){
    $('add-friend-toggle').onclick=()=>showAddFriend($('add-friend-form').hidden);
    $('add-friend-form').addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();showAddFriend(false);}
    });
    $('friends-create').onclick=()=>$('new-room').click();
    $('friends-join').onclick=()=>$('join-button').click();
    setupContactCodes();
    const toolbar=node('div','friends-toolbar'),tabs=node('div','friends-filters');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Friends view');
    for(const [value,text,id]of [['friends','All','friends-all-count'],['requests','Requests','friends-requests-count'],['online','Online','friends-online-count'],['favorites','Favorites','friends-favorites-count']]){
      const b=node('button','friends-tab',text),count=node('span','friends-count','0');count.id=id;b.type='button';b.dataset.friendsFilter=value;b.append(count);b.onclick=()=>{filter=value;chosen=true;filterFriends();};tabs.append(b);
    }
    const search=node('input');search.type='search';search.id='friends-search';search.placeholder='Search friends';search.setAttribute('aria-label','Search friends by name or identity');search.oninput=filterFriends;const searchField=node('span','friends-search-field');searchField.append(search);
    toolbar.append(tabs,searchField);$('friend-list').before(toolbar);const empty=node('p','friends-empty');empty.id='friends-empty';empty.setAttribute('role','status');$('friend-list').after(empty);
    document.addEventListener('click',event=>{for(const menu of document.querySelectorAll('.friend-more[open]'))if(!menu.contains(event.target))menu.open=false;});
    document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented){const menu=event.target.closest?.('.friend-more[open]');if(menu){event.preventDefault();menu.open=false;menu.querySelector('summary').focus();}}});
    friends(counts);
  }
  function setupSearch(){
    const scope=$('search-scope'),channel=$('search-channel'),filters=node('div','search-filters');
    const scopeLabel=document.querySelector('label[for="search-scope"]');scope.before(filters);scopeLabel.remove();
    for(const [select,text]of [[scope,'Conversation'],[channel,'Text channel']]){const field=node('div','search-filter'),label=node('label','',text);label.htmlFor=select.id;field.append(label,select);filters.append(field);}
    const details=node('details','search-options'),summary=node('summary');
    summary.id='search-summary';summary.translate=false;
    const hint=$('search-dialog').querySelector('.field-hint');
    filters.before(details);details.append(summary,filters);
    if(hint)details.append(hint);
  }
  function privacyState(state){
    privacy=state;const card=$('tor-status-card');if(!card)return;
    card.dataset.state=!state.enabled?'off':state.ready?'active':'connecting';
    $('tor-status-title').textContent=!state.enabled?'Tor is off':state.ready?'Tor is active':'Connecting to Tor';
    $('tor-pending-change').hidden=$('tor-enabled').checked===state.enabled&&$('relay-only').checked===!!state.relay;
    $('relay-only').disabled=$('tor-enabled').checked;
  }
  function setupPrivacy(){
    const field=document.querySelector('.privacy-settings'),toggle=$('tor-enabled'),route=$('tor-route-status');if(!field)return;field.setAttribute('aria-label','Tor protection');
    const hero=node('legend','','Connection preferences');
    const toggleRow=node('label','tor-toggle-row'),toggleCopy=node('span');
    const name=node('strong','','Use Tor'),scope=node('small','','Route peer connections and in-app requests through Tor.');
    name.id='tor-toggle-title';scope.id='tor-scope';
    toggleCopy.append(name,scope);toggleRow.append(toggleCopy,toggle);
    const status=node('div','tor-status-card');status.id='tor-status-card';const title=node('strong');title.id='tor-status-title';status.append(node('span','tor-status-dot'),title,route);
    const pending=node('p','tor-pending-change','Saving locks Ochat. Unlock it to reconnect with the new mode.');pending.id='tor-pending-change';pending.setAttribute('role','status');
    const info=node('p','field-hint','Calls may be slower. If Tor is unavailable, Ochat waits or fails without connecting directly. Peers still see your Ochat identity and that you use Tor. External links use your browser’s connection.');
    info.id='tor-hint';
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-labelledby',name.id);
    toggle.setAttribute('aria-describedby',scope.id+' '+info.id);
    field.replaceChildren(hero,pending,status,toggleRow,info);
    for(const input of [toggle,$('relay-only')])input.addEventListener('change',()=>privacyState(privacy));
    privacyState(privacy);
  }
  function init(){
    setupFriends();setupSearch();setupPrivacy();
    const credit=node('p','field-hint emoji-credit','Emoji artwork: Twemoji by Twitter and contributors · CC-BY 4.0. Included locally for offline use.');$('emoji-dialog').append(credit);
    const account=document.querySelector('[data-settings-panel="account"]');account.append(credit.cloneNode(true));
  }
  function reset(){
    filter='friends';chosen=false;counts={accepted:0,incoming:0,outgoing:0};
    if($('friends-search')){
      showAddFriend(false,false);$('friend-use-invitation').hidden=$('join-use-contact').hidden=true;
      $('join-form').querySelector('button[type="submit"]').disabled=false;
      $('friends-search').value='';friends(counts);
    }
    privacyState({enabled:false,ready:false});
    for(const mark of document.querySelectorAll('.peer-tor'))mark.remove();
  }
  window.OchatCommunity={init,friends,refresh:filterFriends,badge,privacyState,reset,revealFriend,invitationInContactField,fold,focusFriend};
})();
