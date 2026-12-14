/* Local organization never changes remote identities or room names. */
(() => {
  const $ = id => document.getElementById(id);
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  let target = null, generation = 0, origin = null;
  const dialog = make('dialog', 'organization-dialog');
  dialog.id = 'conversation-organization'; dialog.setAttribute('aria-labelledby', 'organization-title');
  const t = text => window.OchatI18n?.t(text) || text;
  dialog.innerHTML = `<form method="dialog">
    <header><h2 id="organization-title"></h2><button type="button" id="organization-close" class="icon-button" aria-label="Close">×</button></header>
    <div class="organization-identity"><span class="avatar" aria-hidden="true"></span>
      <div><strong id="organization-current" translate="no"></strong><p id="organization-original" translate="no"></p></div>
    </div>
    <div class="organization-name">
      <label id="organization-label" for="organization-nickname"></label>
      <button type="button" class="text-button" id="organization-reset">Restore original name</button>
      <input id="organization-nickname" maxlength="80" autocomplete="off" aria-describedby="organization-hint">
      <p class="field-hint" id="organization-hint">Only visible to you.</p>
    </div>
    <label>Folder<input id="organization-folder" maxlength="80" list="organization-folders" placeholder="No folder" autocomplete="off"></label>
    <datalist id="organization-folders"></datalist>
    <div class="organization-color-row"><label for="organization-color">Conversation color</label>
      <input id="organization-color" type="color" value="#007AFF">
      <label><input id="organization-use-color" type="checkbox"> Use color</label>
    </div>
    <p id="organization-error" class="error" role="alert"></p>
    <footer><button type="button" id="organization-cancel" class="secondary">Cancel</button><button type="submit" id="organization-save" class="primary">Save</button></footer>
    </form>`;
  document.body.append(dialog);
  const trigger = make('button', 'secondary full', 'Organize conversation…'); trigger.type = 'button'; trigger.id = 'organize-conversation';
  $('room-actions-dialog').append(trigger);
  const close = () => dialog.close();
  $('organization-close').onclick = close; $('organization-cancel').onclick = close;
  dialog.addEventListener('click', e => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close(); } });
  const avatar = dialog.querySelector('.avatar');
  dialog.addEventListener('close', () => {
    target = null;
    for (const id of ['organization-nickname','organization-folder','organization-current','organization-original','organization-error']) {
      const n=$(id); if('value' in n)n.value=''; else n.textContent='';
    }
    profileAvatar(avatar,'');
    $('organization-folders').replaceChildren();
    if (origin?.isConnected && origin.getClientRects().length) origin.focus({preventScroll:true});
    else if (unlocked && !document.querySelector('dialog[open]')) $('room-actions-toggle').focus({preventScroll:true});
    origin=null;
  });
  function preference(id) { return conversationLayout.preferences?.[id] || {}; }
  function editLabel(direct) { return t(direct ? 'Edit conversation' : 'Personalize for me'); }
  function labels() {
    if (!target) return;
    const context=conversationContext(target);
    $('organization-title').textContent=editLabel(context.direct);
    $('organization-label').textContent=t(context.direct?'Local nickname':'Group name on this device');
    $('organization-nickname').placeholder=t(context.direct?'Enter a nickname':'Enter a room name');
    $('organization-original').textContent=context.title!==context.originalTitle
      ? t('Original name · {name}').replace('{name}',()=>context.originalTitle) : '';
  }
  window.addEventListener('ochat-language',labels);
  trigger.onclick = () => {
    if(!unlocked || !selectedRoom) return;
    target=selectedRoom; generation=sessionGeneration; origin=document.activeElement;
    const context=conversationContext(target), current=preference(target);
    profileAvatar(avatar,context.originalTitle,context.direct?context.peer?.avatar_hash:context.room?.image_hash,context.peer?.id || '');
    avatar.classList.toggle('group-avatar',!context.direct);
    $('organization-current').textContent=context.title;
    labels();
    $('organization-nickname').value=current.nickname || ''; $('organization-folder').value=current.folder || '';
    $('organization-use-color').checked=!!current.color; $('organization-color').value=current.color || '#007AFF';
    $('organization-folders').replaceChildren();
    for(const name of [...new Set(Object.values(conversationLayout.preferences || {}).map(p=>p.folder).filter(Boolean))].sort()) {const option=make('option');option.value=name;$('organization-folders').append(option);}
    $('room-actions-dialog').close();show(dialog.id);$('organization-nickname').focus();
  };
  $('organization-reset').onclick=()=>{
    $('organization-nickname').value='';
    $('organization-nickname').focus();
  };
  $('organization-color').oninput=()=>{ $('organization-use-color').checked=true; };
  dialog.querySelector('form').onsubmit = async e => {
    e.preventDefault();if(!target || !unlocked || generation!==sessionGeneration)return;
    const room=target, epoch=generation, value={...preference(target),nickname:$('organization-nickname').value.trim(),folder:$('organization-folder').value.trim(),color:$('organization-use-color').checked?$('organization-color').value.toUpperCase():null};
    if([value.nickname,value.folder].some(v=>[...v].length>80 || /[\x00-\x1f\x7f]/.test(v))) {$('organization-error').textContent=t('Use up to 80 characters without control characters.');return;}
    const preferences={...(conversationLayout.preferences || {})}; if(value.nickname || value.folder || value.color || value.archived)preferences[room]=value;else delete preferences[room];
    $('organization-save').disabled=true;
    try {
      await saveLayout({...conversationLayout,preferences});
      if(!unlocked || epoch!==sessionGeneration || room!==target || !dialog.open)return;
      const saved=preference(room);
      if(JSON.stringify(saved)!==JSON.stringify(preferences[room] || {})){
        $('organization-error').textContent=t('Could not save these changes. Please try again.');
        return;
      }
      render();close();
      toast('Changes saved.','success');
    }
    finally {$('organization-save').disabled=false;}
  };
  function decorate() {
    trigger.disabled=!unlocked || !selectedRoom;
    const text=editLabel(allRooms().find(r=>r.id===selectedRoom)?.capacity===2);
    if(trigger.textContent!==text)trigger.textContent=text;
    for(const node of document.querySelectorAll('.room-item,.conversation-tab-entry')) {
      const id=node.dataset.key, value=preference(id); node.style.removeProperty('--conversation-color');node.classList.toggle('has-conversation-color',!!value.color);
      if(/^#[0-9a-f]{6}$/i.test(value.color || ''))node.style.setProperty('--conversation-color',value.color);
    }
    for(const container of [$('direct-room-list'),$('group-room-list')]) {
      container.querySelectorAll('.conversation-folder-heading').forEach(n=>n.remove());
      const rows=[...container.children].filter(n=>n.matches('.room-item'));
      const groups=new Map(); for(const row of rows){const folder=preference(row.dataset.key).folder || '';if(!groups.has(folder))groups.set(folder,[]);groups.get(folder).push(row);}
      // Folder order follows the first conversation; keyed rows and drag order remain intact.
      for(const [folder,items] of groups){if(folder){const heading=make('h4','conversation-folder-heading',folder);container.append(heading);}for(const row of items)container.append(row);}
    }
  }
  function reset() {if(dialog.open)dialog.close();target=null;origin=null;decorate();}
  window.OchatOrganization={title:(id,fallback)=>preference(id).nickname || fallback,decorate,reset};
})();
