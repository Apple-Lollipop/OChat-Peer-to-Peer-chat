/* Desktop community tools. All durable state belongs to the encrypted native vault. */
(() => {
  const $=id=>document.getElementById(id),make=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls||'';if(text!==undefined)n.textContent=text;return n;};
  const labels={available:'Available',away:'Away',busy:'Do not disturb',invisible:'Invisible',offline:'Offline'};
  let managementRoom=null,management=null,thread=null,threadOffset=0,threadGeneration=0,dashboardTimer=null,threadTimer=null;
  const request=(command,args)=>invoke(command,args);
  const button=(text,fn,cls='secondary')=>{const b=make('button',cls,text);b.type='button';b.onclick=()=>action(b,fn);return b;};
  function modal(id,title,body){const d=make('dialog','workspace-dialog');d.id=id;d.setAttribute('aria-labelledby',id+'-title');d.innerHTML=`<header class="workspace-heading"><h2 id="${id}-title">${title}</h2><button type="button" class="icon-button workspace-close" aria-label="Close">×</button></header>${body}`;document.body.append(d);d.querySelector('.workspace-close').onclick=()=>d.close();d.addEventListener('click',event=>{if(event.target!==d)return;const r=d.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)d.close();});let origin;d.addEventListener('close',()=>{const target=origin;origin=null;if(target?.isConnected)target.focus({preventScroll:true});});d.openPanel=()=>{origin=document.activeElement;show(id);};return d;}
  const dashboard=modal('privacy-dashboard','Privacy dashboard','<p>Connection details stay on this device. Encryption protects content; direct connections reveal your IP address to the other participant.</p><div id="privacy-summary" class="workspace-facts"></div><div id="privacy-connections"></div><h3>Blocked contacts</h3><p>Blocked identities cannot establish new connections to you. Removing a friend and blocking them are separate actions.</p><div id="blocked-contacts"></div>');
  async function refreshDashboard(){const generation=sessionGeneration,data=await request('privacy_dashboard');if(!unlocked||generation!==sessionGeneration||!dashboard.open)return;const summary=$('privacy-summary');summary.replaceChildren();
    for(const [name,value] of [['Tor',data.tor_enabled?(data.tor_ready?'Connected · direct fallback disabled':'Connecting · traffic is held'):'Disabled'],['Relays',data.tor_enabled?'Used through Tor':data.relay_only?'Iroh relay only · direct connections disabled':data.relay_enabled?'Available when needed':'Disabled'],['Link previews',data.external_previews?'Enabled · linked websites may receive requests':'Disabled'],['Meme search','Risibank is contacted when you browse, search or fetch its images'],['Storage','Profile, history and pending messages are encrypted locally']]){const row=make('div','workspace-fact');row.append(make('strong','',name),make('span','',value));summary.append(row);}
    const list=$('privacy-connections');list.replaceChildren();for(const session of data.sessions||[]){const group=make('section','workspace-card');group.append(make('h3','',session.room?.name||'Conversation'));for(const peer of session.peers||[]){group.append(make('p','',`${peer.name} · ${routeLabel(peer,data)} · ${peer.latency_ms} ms`));}if(!session.peers?.length)group.append(make('p','','No connected peers'));list.append(group);}
    const blocked=$('blocked-contacts');blocked.replaceChildren();for(const peer of data.blocked||[]){const row=make('div','workspace-member');row.append(make('code','',peer),button('Unblock',async()=>{await request('block_peer',{peer,blocked:false});await refreshDashboard();await refreshFriends();}));blocked.append(row);}if(!blocked.children.length)blocked.append(make('p','','No blocked contacts.'));
  }
  async function openDashboard(){dashboard.openPanel();await refreshDashboard();clearInterval(dashboardTimer);dashboardTimer=setInterval(()=>refreshDashboard().catch(toast),3000);}
  dashboard.addEventListener('close',()=>{clearInterval(dashboardTimer);dashboardTimer=null;});
  const privacyPanel=document.querySelector('[data-settings-panel="privacy"]');
  const connection=make('div','privacy-connection'),activeMode=make('strong'),roomTitle=make('strong'),privacyPeers=make('div'),groups=make('div','privacy-group');
  activeMode.id='privacy-mode';roomTitle.id='privacy-room-title';privacyPeers.id='privacy-peers';
  const modeRow=make('div','privacy-mode-row');modeRow.append(make('span','','Active connection mode'),activeMode);
  const conversation=make('div','privacy-mode-row');conversation.append(make('span','','Current conversation'),roomTitle);
  connection.append(modeRow,conversation,privacyPeers,groups);
  // A group can have many peers. Keep routing controls within reach on phones.
  if(window.OchatMobile)privacyPanel.append(connection);
  else privacyPanel.prepend(connection);
  const allConnections=button('Privacy dashboard…',openDashboard,'secondary');
  connection.append(allConnections);
  let privacyTimer,privacyEpoch=0,previousPrivacy='';
  function routeLabel(peer,data){
    if(peer.route==='direct')return 'Direct';
    if(peer.route==='relay')return data?.tor_enabled?'Tor → encrypted relay':'Encrypted relay';
    return peer.route==='offline'?'Offline':'Route unavailable';
  }
  function routeHint(route,data){
    if(route==='direct')return 'This peer can see your IP address.';
    if(route==='relay'&&data?.tor_enabled)return 'Tor masks your IP on this route. Your public identity stays the same.';
    if(route==='relay')return 'The relay sees your IP. A direct connection can also reveal it to this peer.';
    if(route==='offline')return 'No active connection.';
    return 'IP visibility cannot be confirmed.';
  }
  function showPrivacy(visible){
    const token=++privacyEpoch,generation=sessionGeneration;
    clearTimeout(privacyTimer);
    previousPrivacy='';
    activeMode.textContent=roomTitle.textContent='';
    privacyPeers.replaceChildren();groups.replaceChildren();
    if(!visible||!unlocked)return;
    const valid=()=>token===privacyEpoch&&unlocked&&generation===sessionGeneration&&$('settings-dialog').open&&!privacyPanel.hidden;
    async function refresh(){
      if(!valid())return;
      const data=await request('privacy_dashboard').catch(()=>null);
      if(!valid())return;
      const room=selectedRoom,ctx=room&&conversationContext(room);
      const session=data?.sessions?.find(s=>s.room?.id===room);
      // Only a live diagnostic for this conversation can attest to its route.
      const peers=(session?.peers||[]).map(({id,name,route})=>({id,name,route}));
      if(ctx?.direct&&ctx.peer&&!peers.some(p=>p.id===ctx.peer.id)){
        peers.push({id:ctx.peer.id,name:ctx.peer.name,route:session?'offline':'unknown'});
      }
      const mode=data||settings;
      const key=JSON.stringify([room,ctx?.title,peers,ctx?.snapshot?.permissions?.invitations,
        mode.tor_enabled,mode.relay_only,mode.relay_enabled,!!session]);
      if(key!==previousPrivacy){
        previousPrivacy=key;
        activeMode.textContent=mode.tor_enabled?'Tor':mode.relay_only?'Relay only':mode.relay_enabled?'Automatic':'Direct only';
        conversation.hidden=!ctx?.room;
        roomTitle.textContent=ctx?.title||'';
        privacyPeers.replaceChildren();groups.replaceChildren();
        if(ctx?.room&&!peers.length)privacyPeers.append(make('p','field-hint',session?'No connected peers':'Route unavailable'));
        const checks=[];
        for(const peer of peers){
          const row=make('div','privacy-peer'),identity=make('span','privacy-identity','Checking identity…');
          const compare=make('button','text-button','Compare identity');compare.type='button';
          compare.onclick=()=>showPeer(peer.id,peer.name,room,compare);
          const route=make('div','privacy-mode-row');
          route.append(make('span','','Current route'),make('strong','',routeLabel(peer,data)));
          row.append(make('strong','privacy-peer-name',peer.name),identity,compare,route,make('p','field-hint',routeHint(peer.route,data)));
          privacyPeers.append(row);
          checks.push(async()=>{
            const result=verificationCache.get(peer.id)?.fingerprint?verificationCache.get(peer.id):await request('peer_verification',{peer:peer.id}).catch(()=>null);
            if(!valid()||!identity.isConnected)return;
            const known=result?.peer===peer.id&&result?.fingerprint;
            if(known&&!verificationCache.has(peer.id))verificationCache.set(peer.id,result);
            identity.textContent=!known?'Identity unavailable':result.verified?'Identity verified':result.same_name_verified?'Different identity with a familiar name':'Identity not verified';
            identity.classList.toggle('verified',!!(known&&result.verified));
          });
        }
        // Avoid issuing one simultaneous IPC request per group member.
        async function verify(){while(checks.length&&valid()&&key===previousPrivacy)await checks.pop()();}
        for(let i=0;i<Math.min(3,peers.length);i++)void verify();
        if(ctx?.room&&!ctx.direct){
          groups.append(make('strong','','Group access'),
            make('p','field-hint','A group code contains the shared access secret. A controlled invitation can expire and its issuer can revoke it. Existing members keep their access.'),
            make('p','field-hint',ctx.snapshot?.permissions?.invitations===false?'Your role cannot invite people.':'The owner manages roles and can grant permission to invite people.'));
        }
      }
      privacyTimer=setTimeout(refresh,4000);
    }
    void refresh();
  }
  $('floating-profile').addEventListener('close',()=>{if($('settings-dialog').open&&!privacyPanel.hidden)showPrivacy(true);});
  $('settings-dialog').addEventListener('close',()=>{if(!$('settings-dialog').open)showPrivacy(false);});

  const manage=modal('room-management','Room access','<p id="room-management-name"></p><p id="room-management-note" class="field-hint"></p><section><h3>Roles</h3><div id="role-members"></div><h3>Role permissions</h3><div id="role-permissions"></div><h3>Role names &amp; colors</h3><p class="field-hint">Customize the four role labels. Their permission types stay unchanged. Leave a name empty to restore its default.</p><div id="room-role-colors" class="room-role-colors"></div><button id="save-room-access" class="primary">Save roles &amp; permissions</button></section><section><h3>Controlled invitations</h3><p>The issuing application must be online to accept a new member. Existing members keep their access when an invitation expires or is revoked.</p><div class="invite-controls"><label>Expires after<select id="invite-lifetime"><option value="3600">1 hour</option><option value="86400" selected>1 day</option><option value="604800">7 days</option><option value="2592000">30 days</option></select></label><label>Maximum new members<input id="invite-uses" type="number" min="1" max="10000" value="1"></label></div><button id="create-controlled-invite" class="primary">Create invitation</button><label for="controlled-invitation-output">Invitation</label><textarea id="controlled-invitation-output" readonly rows="3" placeholder="Create an invitation to copy it"></textarea><button id="copy-controlled-invite" class="secondary">Copy invitation</button><h4>Issued on this device</h4><div id="issued-invitations"></div></section>');
  const defaults=role=>({invitations:role==='administrator',channels:role==='administrator',calls:true,pins:role!=='member'});
  const rolePanel=$('role-members').closest('section'),invitePanel=$('invite-uses').closest('section');
  const accessText=(en,fr)=>document.documentElement.lang==='fr'?fr:en;
  const roleSave=$('save-room-access'),roleIssue=make('p','form-error'),roleReload=make('button','secondary');
  roleIssue.id='access-save-error';roleIssue.setAttribute('role','alert');roleIssue.hidden=true;
  roleReload.type='button';roleReload.id='reload-room-access';roleReload.hidden=true;
  roleSave.before(roleIssue);roleSave.after(roleReload);
  let managementEpoch=0,roleBase=null,rolesDirty=false,rolesBusy=false;
  const activeAccess=(room,epoch)=>unlocked&&manage.open&&managementRoom===room&&managementEpoch===epoch;
  function roleFeedback(message='',conflict=false){
    roleIssue.hidden=!message;roleIssue.textContent=message;
    roleReload.hidden=!conflict;
    roleReload.textContent=accessText('Discard draft and reload','Abandonner le brouillon et recharger');
    roleSave.textContent=message&&!conflict?accessText('Retry','Réessayer'):accessText('Save roles & permissions','Enregistrer les rôles et autorisations');
    roleSave.disabled=conflict||rolesBusy||management?.owner!==state?.id;
    if(message)roleSave.setAttribute('aria-describedby',roleIssue.id);
    else roleSave.removeAttribute('aria-describedby');
  }
  function markRoleChange(){rolesDirty=true;}
  rolePanel.addEventListener('input',markRoleChange);
  rolePanel.addEventListener('change',markRoleChange);
  rolePanel.addEventListener('click',e=>{if(e.target.closest('.role-color-control button'))markRoleChange();});
  roleReload.onclick=()=>{if(management&&!rolesBusy)renderRoles(managementRoom,management);};
  function samePolicy(value){
    const original=roleBase?.policy,next=value.policy;
    if(value.owner!==roleBase?.owner)return false;
    if(original?.revision!==undefined)return original.revision===next?.revision;
    // Issuing the first invitation enables the default policy, with no role overrides.
    if(!original&&next && !Object.keys(next.roles||{}).length && !Object.keys(next.role_names||{}).length &&
      !Object.keys(next.role_colors||{}).length && Object.entries(next.permissions||{}).every(([role,rights])=>
        Object.entries(rights).every(([key,v])=>defaults(role)[key]===v)))return true;
    return JSON.stringify(original)===JSON.stringify(next);
  }
  function conflictNotice(){
    roleFeedback(accessText('Permissions changed elsewhere. Your draft is still here. Review the current permissions before saving.',
      'Les droits ont changé ailleurs. Votre brouillon est conservé. Vérifiez les droits actuels avant d’enregistrer.'),true);
  }
  let currentTicket=null,expiryTimer;
  const codeStatus=make('p','field-hint');
  codeStatus.id='invitation-code-status';codeStatus.setAttribute('role','status');codeStatus.hidden=true;
  $('controlled-invitation-output').after(codeStatus);
  function setTicket(code='',status=''){
    currentTicket=code?window.OchatInvitations?.issuedTicketId?.(code):null;
    $('controlled-invitation-output').value=code;
    $('copy-controlled-invite').disabled=!code;
    const legacy=$('copy-controlled-invite-legacy');
    if(legacy)legacy.disabled=!code||!!legacy.dataset.busy;
    codeStatus.textContent=status;codeStatus.hidden=!status;
  }
  const accessTabs=make('div','access-tabs');
  function chooseAccessPanel(invites){
    rolePanel.hidden=invites;invitePanel.hidden=!invites;
    for(const tab of accessTabs.children)tab.setAttribute('aria-pressed',String(tab.id===(invites?'access-invites':'access-roles')));
  }
  for(const [id,title,invites] of [['access-invites','Invitations',true],['access-roles','Roles and permissions',false]]){
    const tab=make('button','access-tab',title);tab.type='button';tab.id=id;
    tab.onclick=()=>chooseAccessPanel(invites);accessTabs.append(tab);
  }
  $('room-management-name').after(accessTabs);
  invitePanel.querySelector('h3').textContent='Revocable invitation';
  const inviteNote=make('p','field-hint');inviteNote.id='invitation-rights';
  invitePanel.querySelector('.invite-controls').before(inviteNote);
  const codeButton=button('Show group code',async()=>{
    const generation=sessionGeneration,room=managementRoom;
    if(!management||management.policy||room!==selectedRoom)return;
    const value=await request('get_invitation');
    if(unlocked&&generation===sessionGeneration&&manage.open&&room===managementRoom&&room===selectedRoom&&!management?.policy){
      manage.close();showInvitationCode(value);
    }
  });
  codeButton.id='show-group-code';codeButton.hidden=true;invitePanel.prepend(codeButton);
  const limited=button('Create a revocable invitation…',()=>{
    $('invite-dialog').close();return openManagement(true);
  });
  limited.id='invite-with-limits';$('invite-dialog').querySelector('.dialog-actions').before(limited);
  $('invitation-input').maxLength=32000;
  $('invitation-input').placeholder='ochat:…';
  $('invite-uses').required=true;
  async function openManagement(invites=false){
    if(!selectedRoom||!isActiveRoom())throw Error('Reconnect to this room first.');
    managementRoom=selectedRoom;management=null;
    managementEpoch++;rolesDirty=false;roleBase=null;rolesBusy=false;rolePanel.inert=false;roleFeedback();
    setTicket();
    $('invite-uses').value='1';$('invite-lifetime').value='86400';
    $('create-controlled-invite').disabled=true;$('save-room-access').disabled=true;
    for(const id of ['role-members','role-permissions','room-role-colors','issued-invitations','room-management-name','room-management-note','invitation-rights'])$(id).replaceChildren();
    codeButton.hidden=true;chooseAccessPanel(invites);manage.openPanel();manage.scrollTop=0;await refreshManagement();
  }
  async function refreshManagement(){
    const room=managementRoom,epoch=managementEpoch,value=await request('room_management',{room});
    if(!activeAccess(room,epoch))return;
    management=value;
    if(!rolesDirty&&!rolesBusy)renderRoles(room,value);
    else if(!samePolicy(value))conflictNotice();
    else roleBase=value;
    renderInvitations(value);
  }
  function renderRoles(room,value){
    rolesDirty=false;roleBase=value;roleFeedback();
    const names={
      owner:accessText('Owner','Propriétaire'),administrator:accessText('Administrator','Administrateur'),
      moderator:accessText('Moderator','Modérateur'),member:accessText('Member','Membre')
    };
    const actions={
      invitations:accessText('Invite members','Inviter des membres'),channels:accessText('Manage channels','Gérer les salons'),
      calls:accessText('Join calls and share media','Participer aux appels et partager des médias'),pins:accessText('Pin messages','Épingler des messages')
    };
    function roleTitle(tag,role){
      const label=make(tag,'',value.policy?.role_names?.[role]||names[role]);
      label.setAttribute('translate','no');return label;
    }
    const own=value.owner===state.id;$('room-management-name').textContent=conversationContext(room).title;$('room-management-note').textContent=value.policy?'Only the owner can assign roles and change their permissions.':'Saving these settings enables role permissions. Existing members keep access; new members then need a controlled invitation.';
    const members=$('role-members');members.replaceChildren();const people=[{id:state.id,name:state.name},...(value.members||[]).filter(p=>p.id!==state.id)];for(const peer of people){const row=make('label','workspace-member');const name=make('span','access-member-info'),avatar=make('span','avatar access-member-avatar'),identity=peerDetails(peer.id,room,peer.name);profileAvatar(avatar,identity.name,identity.avatar_hash,peer.id);name.setAttribute('translate','no');name.append(make('strong','',peer.name),make('small','',peer.id.slice(0,8)));const select=make('select','');select.dataset.peer=peer.id;select.setAttribute('aria-label',accessText('Role for ','Rôle de ')+peer.name);for(const role of peer.id===value.owner?['owner']:['administrator','moderator','member']){const o=roleTitle('option',role);o.value=role;select.append(o);}select.value=peer.id===value.owner?'owner':value.policy?.roles?.[peer.id]||'member';select.disabled=!own||peer.id===value.owner;row.append(avatar,name,select);members.append(row);}
    const permissions=$('role-permissions');permissions.replaceChildren();for(const role of ['administrator','moderator','member']){const section=make('fieldset','role-permission');section.append(roleTitle('legend',role));const values=value.policy?.permissions?.[role]||defaults(role);for(const key of ['invitations','channels','calls','pins']){const label=make('label','');const input=make('input','');input.type='checkbox';input.checked=!!values[key];input.disabled=!own;input.dataset.role=role;input.dataset.permission=key;label.append(input,make('span','',actions[key]));section.append(label);}permissions.append(section);}
    let colors=$('room-role-colors');if(!colors){colors=make('div','room-role-colors');colors.id='room-role-colors';$('role-permissions').after(colors);}colors.replaceChildren();
    const palette={owner:'#D69B36',administrator:'#5865F2',moderator:'#309B79',member:'#80848E'};
    for(const role of ['owner','administrator','moderator','member']){const label=make('label','role-color-control'),name=make('span','',names[role]),input=make('input');input.type='color';input.dataset.roleColor=role;input.value=value.policy?.role_colors?.[role]||palette[role];input.disabled=!own;input.setAttribute('aria-label',accessText(name.textContent+' role color','Couleur du rôle '+name.textContent));input.dataset.explicit=String(!!value.policy?.role_colors?.[role]);input.oninput=()=>{input.dataset.explicit='true';};const reset=button('Reset',()=>{input.value=palette[role];input.dataset.explicit='false';},'text-button');reset.disabled=!own;const custom=make('input','role-name-input');custom.type='text';custom.maxLength=32;custom.dataset.roleName=role;custom.value=value.policy?.role_names?.[role]||'';custom.placeholder=name.textContent;custom.disabled=!own;custom.setAttribute('aria-label',accessText(name.textContent+' custom name','Nom personnalisé du rôle '+name.textContent));const identity=make('span','role-identity-fields');identity.append(name,custom);label.append(identity,input,reset);colors.append(label);}
  }
  function renderInvitations(value){
    const own=value.owner===state.id;
    const canInvite=value.policy?!!value.permissions?.invitations:own;
    codeButton.hidden=!!value.policy;
    $('create-controlled-invite').disabled=!canInvite;
    $('invite-uses').disabled=$('invite-lifetime').disabled=!canInvite;
    inviteNote.textContent=!canInvite?'Your role cannot issue revocable invitations.':value.policy
      ? 'Choose how long the invitation works and how many people can join.'
      : 'Creating this invitation enables role permissions. New members will need a revocable invitation instead of the group code.';
    renderTickets(value.invitations||[]);
  }
  function ticketState(record){
    if(record.revoked)return accessText('Revoked','Révoquée');
    if(record.ticket.expires_at<=Date.now())return accessText('Expired','Expirée');
    if(record.redeemed.length>=record.ticket.maximum_uses)return accessText('All uses claimed','Limite atteinte');
    return '';
  }
  function renderTickets(records){
    clearTimeout(expiryTimer);
    const invites=$('issued-invitations'),room=managementRoom,epoch=managementEpoch;
    const previous=document.activeElement?.dataset?.revoke;
    invites.replaceChildren();
    const date=new Intl.DateTimeFormat(document.documentElement.lang||undefined,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
    let earliest=Infinity;
    for(const record of records){
      const ticket=record.ticket,state=ticketState(record),ref='#'+ticket.id.slice(0,8);
      const row=make('div','workspace-card'),expiry=date.format(ticket.expires_at);
      const uses=record.redeemed.length+' / '+ticket.maximum_uses;
      const title=make('strong','',ref+' · '+uses+accessText(' uses',' utilisations'));
      title.setAttribute('translate','no');row.append(title);
      const detail=make('p','',state||accessText('Expires ','Expire le ')+expiry);
      detail.setAttribute('translate','no');row.append(detail);
      if(!state){
        earliest=Math.min(earliest,ticket.expires_at);
        const revoke=button('Revoke',()=>{
          confirm(accessText('Revoke invitation ','Révoquer l’invitation ')+ref+accessText('?',' ?'),
            accessText('This link will stop working immediately. Existing members keep access.','Ce lien cessera immédiatement de fonctionner. Les membres actuels garderont leur accès.')+' '+uses+' · '+expiry,
            accessText('Revoke','Révoquer'),async()=>{
              if(!activeAccess(room,epoch)||ticketState(record))return;
              await request('revoke_invitation',{room,id:ticket.id});
              if(!activeAccess(room,epoch))return;
              record.revoked=true;
              if(!currentTicket||currentTicket===ticket.id)setTicket('',accessText('Invitation revoked.','Invitation révoquée.'));
              renderTickets(records);
              const next=invites.querySelector('button')||(!$('create-controlled-invite').disabled?$('create-controlled-invite'):$('access-invites'));
              next.focus();
            });
        },'secondary danger');
        revoke.dataset.revoke=ticket.id;
        revoke.setAttribute('aria-label',accessText('Revoke invitation ','Révoquer l’invitation ')+ref);
        row.append(revoke);
      }else if(currentTicket===ticket.id)setTicket('',state);
      invites.append(row);
    }
    if(!records.length)invites.append(make('p','','No invitations issued here.'));
    if(previous)([...invites.querySelectorAll('button')].find(b=>b.dataset.revoke===previous)||$('access-invites')).focus();
    if(Number.isFinite(earliest))expiryTimer=setTimeout(()=>{
      if(activeAccess(room,epoch))renderTickets(records);
    },Math.min(2147483647,Math.max(1,earliest-Date.now()+1)));
  }
  window.addEventListener('ochat-language',()=>{
    if(manage.open&&management)renderTickets(management.invitations||[]);
  });
  roleSave.onclick=async()=>{
    if(!management||management.owner!==state.id||rolesBusy||roleSave.disabled)return;
    const room=managementRoom,epoch=managementEpoch;
    const roles={...(roleBase.policy?.roles||{})},permissions={},roleColors={},roleNames={};
    for(const select of $('role-members').querySelectorAll('select'))if(select.value!=='owner')roles[select.dataset.peer]=select.value;
    for(const check of $('role-permissions').querySelectorAll('input')){
      const row=permissions[check.dataset.role]??={};
      row[check.dataset.permission]=check.checked;
    }
    for(const input of $('room-role-colors').querySelectorAll('[data-role-color]'))if(input.dataset.explicit==='true')roleColors[input.dataset.roleColor]=input.value;
    for(const input of $('room-role-colors').querySelectorAll('[data-role-name]'))if(input.value.trim())roleNames[input.dataset.roleName]=input.value.trim();
    rolesBusy=true;rolePanel.inert=true;roleSave.disabled=true;
    try{
      const latest=await request('room_management',{room});
      if(!activeAccess(room,epoch))return;
      management=latest;
      if(!samePolicy(latest)){conflictNotice();return;}
      const saved=await request('save_room_roles',{room,roles,permissions,roleColors,roleNames});
      if(!activeAccess(room,epoch))return;
      management={...latest,policy:saved||{...latest.policy,roles,permissions,role_colors:roleColors,role_names:roleNames}};
      renderRoles(room,management);renderInvitations(management);
      toast('Room permissions saved.');
    }catch(error){
      if(!activeAccess(room,epoch))return;
      roleFeedback(accessText('Could not save roles. Your edits are still here.','Échec de l’enregistrement des rôles. Vos modifications sont conservées.')+' '+String(error?.message||error));
    }finally{
      if(activeAccess(room,epoch)){
        rolesBusy=false;rolePanel.inert=false;
        roleSave.disabled=!roleReload.hidden||management.owner!==state.id;
        if(!rolePanel.hidden){
          const target=roleReload.hidden?roleSave:roleReload;
          target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});
        }
      }
    }
  };
  $('create-controlled-invite').onclick=()=>action($('create-controlled-invite'),async()=>{
    const epoch=managementEpoch,room=managementRoom,uses=$('invite-uses');
    if(!uses.value||!uses.reportValidity()){uses.focus();return;}
    const value=await request('create_controlled_invitation',{room,lifetimeSeconds:Number($('invite-lifetime').value),maximumUses:Number(uses.value)});
    if(!activeAccess(room,epoch))return;
    setTicket(value);
    $('copy-controlled-invite').focus();
    await refreshManagement();
  });
  $('copy-controlled-invite').onclick=()=>action($('copy-controlled-invite'),async()=>{
    const text=$('controlled-invitation-output').value,generation=sessionGeneration;
    if(!text)return;
    await request('copy_text',{text});
    if(unlocked&&generation===sessionGeneration&&text===$('controlled-invitation-output').value)toast('Invitation copied.');
  }).finally(()=>{if(!$('controlled-invitation-output').value)$('copy-controlled-invite').disabled=true;});
  const accessButton=button('Roles & invitations…',()=>{$('room-actions-dialog').close();return openManagement();},'secondary full');accessButton.id='room-access-button';$('room-actions-dialog').insertBefore(accessButton,$('room-notifications-button'));
  const oldInvite=$('invite-button').onclick;$('invite-button').onclick=()=>state?.room?.capacity===2?oldInvite():action($('invite-button'),async()=>{$('room-actions-dialog').close();await openManagement(true);});
  manage.addEventListener('close',()=>{if(manage.open)return;managementEpoch++;roleBase=null;rolesDirty=false;roleIssue.textContent='';management=null;managementRoom=null;clearTimeout(expiryTimer);setTicket();});

  const block=button('Block contact…',async()=>{const peer=inspectedPeer?.id;if(!peer||peer===state.id)return;const menu=$('profile-more');menu.open=false;
    const origin=menu.querySelector('summary');origin.focus();
    $('confirm-dialog').addEventListener('close',()=>{if($('floating-profile')?.open&&inspectedPeer?.id===peer)origin.focus();},{once:true});
    confirm('Block contact?','This person will no longer be able to connect, call or send messages to you. You can unblock them in Settings → Privacy dashboard.','Block',async()=>{await request('block_peer',{peer,blocked:true});window.OchatProfiles?.close();await refreshFriends();toast('Contact blocked.');});},'text-button danger');block.id='block-profile-peer';$('profile-more-menu').append(block);

  const threadDialog=modal('thread-dialog','Discussion thread','<p id="thread-context"></p><div id="thread-messages" class="thread-messages" aria-live="polite"></div><div class="thread-pages"><button id="thread-previous" class="secondary">Previous</button><output id="thread-page"></output><button id="thread-next" class="secondary">Next</button></div><form id="thread-composer"><label for="thread-message">Reply in this thread</label><textarea id="thread-message" spellcheck="false" autocorrect="off" autocomplete="off" rows="3" maxlength="8000" placeholder="Write a reply…"></textarea><button class="primary" type="submit">Send reply</button></form>');
  // Drafts stay in memory, scoped to a single root and conversation.
  const threadDrafts=new Map();
  const threadPositions=new Map();
  const backToThread=button('Back to thread',async()=>{
    const event=backToThread.source;
    backToThread.hidden=true;
    if(event&&selectedRoom===event.room)await openThread(event);
  },'text-button thread-return');
  backToThread.hidden=true;
  $('history-context').before(backToThread);
  const discardReply=button('Discard draft',()=>{
    if(!thread||!threadField.value)return;
    const context=thread;
    confirm('Discard this reply?','Your unsent reply will be lost.','Discard draft',()=>{
      if(context!==thread)return;
      threadField.value='';saveThreadDraft();threadField.focus();
    });
  },'text-button discard-thread-reply');
  $('thread-composer').querySelector('label').after(discardReply);
  discardReply.hidden=true;
  const threadField=$('thread-message');
  const draftId=ctx=>JSON.stringify([ctx.room,ctx.channel,ctx.root.peer,ctx.root.id]);
  function saveThreadDraft(){
    if(!thread)return;
    const key=draftId(thread),text=threadField.value;
    const list=$('thread-messages');
    // A closed dialog reports scrollTop = 0. Keep the last visible coordinate.
    if(threadDialog.open&&list.clientHeight)thread.scroll=list.scrollTop;
    const position={offset:threadOffset,scroll:thread.scroll??0};
    discardReply.hidden=!text;
    threadPositions.set(key,position);
    if(threadPositions.size>100)threadPositions.delete(threadPositions.keys().next().value);
    if(text)threadDrafts.set(key,{text,...position});
    else threadDrafts.delete(key);
  }
  threadField.addEventListener('input',saveThreadDraft);
  $('thread-messages').addEventListener('scroll',event=>{
    if(thread&&threadDialog.open)thread.scroll=event.currentTarget.scrollTop;
  },{passive:true});
  function discardThreadDrafts(room,channel){
    const matches=(targetRoom,targetChannel)=>(!room||room===targetRoom)&&(!channel||channel===targetChannel);
    if(!backToThread.source||matches(backToThread.source.room,backToThread.source.channel)){
      backToThread.hidden=true;backToThread.source=null;
    }
    for(const store of [threadPositions,threadDrafts]){
      for(const key of store.keys())if(matches(...JSON.parse(key)))store.delete(key);
    }
    if(!thread||matches(thread.room,thread.channel)){
      threadField.value='';thread=null;threadGeneration++;
      $('thread-context').title='';$('thread-context').textContent='';
      if(threadDialog.open)threadDialog.close();
    }
  }
  async function refreshThread(){const context=thread;if(!context)return;const generation=++threadGeneration,session=sessionGeneration,data=await request('thread_history',{room:context.room,channel:context.channel,root:context.root,offset:threadOffset});if(!unlocked||session!==sessionGeneration||generation!==threadGeneration||thread!==context||!threadDialog.open)return;
    const list=$('thread-messages'),atBottom=list.scrollHeight-list.scrollTop-list.clientHeight<30,position=list.scrollTop;list.replaceChildren();for(const entry of data.entries||[]){const event=projectedEvent(entry.event),card=make('article','thread-message');card.append(make('strong','',event.name),make('time','',(window.OchatProductivity?.date(event.timestamp||entry.timestamp)||new Date(event.timestamp||entry.timestamp).toLocaleString('en-US'))));const body=make('div','thread-message-body');if(event.deleted){body.classList.add('thread-deleted');body.textContent='Message deleted';}else if(!window.OchatMessageMedia?.renderThread(body,event,{room:context.room,channel:context.channel}))appendTextWithEmojis(body,event.text||'',event.emojis||[],event.mentions||[]);card.append(body);
      if(!event.deleted)card.append(button('View in channel',async()=>{
        saveThreadDraft();
        threadDialog.close();
        await jumpMessage(context.room,toolReference(event));
        if(!unlocked||session!==sessionGeneration||selectedRoom!==context.room)return;
        backToThread.source={...context.root,room:context.room,channel:context.channel,name:context.name};
        backToThread.hidden=false;
      },'text-button'));list.append(card);}if(!list.children.length)list.append(make('p','','The original message is no longer available.'));if(atBottom)list.scrollTop=list.scrollHeight;else list.scrollTop=position;
    $('thread-previous').disabled=threadOffset===0;$('thread-next').disabled=threadOffset+50>=data.total;$('thread-page').textContent=`${data.total} message${data.total===1?'':'s'}`;
  }
  async function openThread(event){
    saveThreadDraft();
    backToThread.hidden=true;
    const context=thread={room:event.room||selectedRoom,channel:event.channel||selectedChannel(event.room||selectedRoom)||null,root:toolReference(event),name:event.name};
    const saved=threadDrafts.get(draftId(context))||threadPositions.get(draftId(context));
    threadOffset=saved?.offset??0;
    threadField.value=saved?.text??'';
    discardReply.hidden=!threadField.value;
    $('thread-messages').replaceChildren();
    $('thread-context').textContent=$('thread-context').title=event.name+' · '+conversationContext(context.room).title;
    threadDialog.openPanel();
    await refreshThread();
    if(thread!==context||!threadDialog.open)return;
    if(saved)context.scroll=$('thread-messages').scrollTop=saved.scroll;
    threadField.focus({preventScroll:true});
  }
  $('thread-previous').onclick=()=>{threadOffset=Math.max(0,threadOffset-50);refreshThread().catch(toast);};$('thread-next').onclick=()=>{threadOffset+=50;refreshThread().catch(toast);};
  $('thread-composer').onsubmit=event=>{
    event.preventDefault();
    const context=thread,raw=threadField.value,text=raw.trim(),session=sessionGeneration;
    const send=$('thread-composer').querySelector('button[type=submit]');
    if(!context||!text||send.disabled||context.sending)return;
    saveThreadDraft();
    context.sending=true;
    action(send,async()=>{
      try{
        await request('send_text',{room:context.room,channel:context.channel,text,mentions:[],emojis:[],replyTo:context.root});
        if(session!==sessionGeneration)return;
        const key=draftId(context);
        if(threadDrafts.get(key)?.text===raw)threadDrafts.delete(key);
        if(thread && draftId(thread)===key){
          if(threadField.value===raw){threadField.value='';saveThreadDraft();}
          await refreshThread();
        }
      }finally{context.sending=false;}
    });
  };
  $('thread-message').onkeydown=event=>{if(!window.OchatMobile && event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();if(!event.repeat)$('thread-composer').requestSubmit();}};
  threadDialog.addEventListener('close',()=>{if(threadDialog.open)return;saveThreadDraft();$('thread-context').title='';$('thread-context').textContent='';thread=null;threadGeneration++;$('thread-message').value='';$('thread-messages').replaceChildren();});

  const tr=text=>window.OchatI18n?.t(text) || text;
  const echo=button('Run local echo check…',async()=>{
    const result=$('echo-check-result'),generation=sessionGeneration;
    result.textContent=tr('Playing a quiet test tone and checking your microphone locally. Stay quiet for a few seconds.');
    const data=await request('echo_check');
    if(!unlocked || generation!==sessionGeneration || !$('voice-diagnostics-dialog').open)return;
    result.textContent=tr(({
      possible_echo:'Possible acoustic echo detected. Try headphones, lower speaker volume, and keep echo cancellation enabled.',
      quiet_or_inconclusive:'The microphone was quiet. Verify the input and output devices.',
      no_clear_echo_detected:'No clear echo detected in this short check. A real call is still the best confirmation.'
    })[data.result] || 'Check complete.');
  });
  echo.id='echo-check-button';
  echo.disabled=true;
  const echoResult=make('p','field-hint');
  echoResult.id='echo-check-result';
  echoResult.setAttribute('role','status');
  $('quality-details').append(echo,echoResult);
  $('voice-diagnostics-dialog').addEventListener('close',()=>{request('stop_microphone_test').catch(()=>{});echoResult.textContent='';});
  function renderWorkspace(){if(backToThread.source&&backToThread.source.room!==selectedRoom){backToThread.hidden=true;backToThread.source=null;}window.OchatPresence?.sync();accessButton.hidden=state?.room?.capacity===2;window.OchatAccountMenu?.render();block.hidden=!inspectedPeer||inspectedPeer.id===state?.id;
  }
  function reset(){discardThreadDrafts();showPrivacy(false);window.OchatPresence?.reset();clearInterval(dashboardTimer);clearTimeout(threadTimer);for(const d of [dashboard,manage,threadDialog])if(d.open)d.close();management=null;managementRoom=null;thread=null;threadGeneration++;for(const id of ['privacy-summary','privacy-connections','blocked-contacts','role-members','role-permissions','room-role-colors','issued-invitations','thread-messages','room-management-name','room-management-note','thread-context','thread-page','echo-check-result'])$(id).replaceChildren();$('controlled-invitation-output').value='';$('thread-message').value='';window.OchatAccountMenu?.reset();block.hidden=true;}
  function diagnostics(data,peers=$('voice-diagnostics-peers'),participants=null){
    const network=data.network, transport=network?.transport, playback=network?.playback;
    const metric=(value,unit)=>String(value??0)+' '+tr(unit);
    const fact=(label,values)=>{
      const row=make('div','');
      row.append(make('dt','',tr(label)),make('dd','',values.join(' · ')));
      $('voice-diagnostics-facts').append(row);
    };
    if(transport)fact('Voice packets',[
      metric(transport.produced,'encoded'),metric(transport.queued,'queued for sending'),metric(transport.received,'received'),
      metric(transport.rejected,'rejected'),metric(transport.errors,'send errors')
    ]);
    if(playback)fact('Playback',[
      metric(playback.decoded_frames,'decoded frames'),metric(playback.decode_errors,'decode errors'),
      metric(playback.receive_queue_drops,'receive queue drops'),metric(playback.rendered_samples,'samples queued for output')
    ]);
    for(const [id,stats] of Object.entries(playback?.jitter || {})){
      if(participants && !participants.has(id))continue;
      peers.append(make('p','',[
        peerDetails(id,data.snapshot?.room?.id || selectedRoom).name,
        metric(stats.late_packets,'late packets'),metric(stats.concealed_frames,'concealed frames'),
        tr('buffer target')+' '+stats.target_ms+' ms',tr('queued')+' '+stats.queued_ms+' ms',
        metric(stats.rebuffer_events,'rebuffer events'),metric(stats.discarded_packets,'overflow drops')
      ].join(' · ')));
    }
    for(const peer of network?.peers || []){
      if(participants && !participants.has(peer.id))continue;
      const loss=peer.missing_percent==null?tr('Waiting for voice packets'):
        peer.missing_percent.toFixed(1)+'% '+tr('recent missing packets');
      peers.append(make('p','',peer.name+' · '+loss));
    }
    if(network)fact('Microphone saturation',[network.clipped_blocks?
      metric(network.clipped_blocks,'clipped audio blocks'):tr('No clipping detected')]);
    echo.disabled=!!data.snapshot;
    echo.hidden=!!data.snapshot;
  }
  window.OchatWorkspace={render:renderWorkspace,openThread,discardThreadDrafts,openDashboard,showPrivacy,reset,onEvent:event=>{if(thread&&event.room===thread.room&&['message','message_updated'].includes(event.type)){clearTimeout(threadTimer);threadTimer=setTimeout(()=>refreshThread().catch(toast),150);}},diagnostics};
  reset();
})();
