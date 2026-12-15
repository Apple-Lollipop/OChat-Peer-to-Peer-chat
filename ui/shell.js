/* One navigation tree in both the desktop sidebar and compact drawer. */
(() => {
  const $ = id => document.getElementById(id);
  const body = document.body;
  const nav = $('navigation-dialog');
  const quick = $('quick-switcher');
  const heading = nav.querySelector('.panel-heading');
  const makeButton = (id, label, action) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'icon-button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.onclick = action;
    return button;
  };
  const t = text => window.OchatI18n?.t(text) ?? text;

  for(const id of ['privacy-button','archived-conversations-button'])$(id).title=$(id).textContent;
  // Keep the full explanation visible even at the minimum desktop width.
  $('composer').before($('composer-delivery-hint'));
  const shortcuts = nav.querySelector('.sidebar-shortcuts');
  shortcuts.prepend(quick);
  shortcuts.append($('transfers-button'));
  quick.textContent = 'Search';
  const shortcut = document.createElement('kbd');
  shortcut.textContent = /Mac/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  quick.append(shortcut);
  const rail = makeButton('rail-mode','Separate group bar', () => {
    rail.disabled=true;
    window.OchatProductivity.saveLayoutOptions({room_rail:body.dataset.roomRail!=='true'})
      .then(recalculate).catch(toast).finally(()=>{rail.disabled=false;});
  });
  rail.setAttribute('aria-pressed','false');
  heading.querySelector('.conversation-create').before(rail);
  const focus = $('workspace-focus');
  focus.setAttribute('aria-label','Focus mode');
  focus.title = 'Focus mode';
  heading.querySelector('.conversation-create').after(focus);
  // Keep the exit available on Home and in a small window as well.
  document.querySelector('.app-header-spacer').before($('workspace-restore'));
  $('encryption-info').onclick = () => window.OchatSettings.open('privacy');
  $('settings-button').innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.3"/><path d="M10 2h4l.7 2.4 2 .9 2.3-1.1 2.7 3.5-1.6 2 .2 2.2 1.8 1.7-1.8 4-2.6-.4-1.8 1.4-.3 2.6H9.2l-.4-2.5L7 17.3l-2.6.4-1.9-4 1.9-1.8.2-2.2-1.7-2 2.7-3.5L8 5.3l1.5-.9Z"/></svg>';
  const skip = document.querySelector('.skip-link');
  skip.addEventListener('click', event => {
    const target = body.dataset.homeOpen === 'true'
      ? $('home-content')?.querySelector('section:not([hidden])>header button:not(:disabled),#spaces-welcome:not([hidden]) button')
      : body.dataset.voiceView === 'true' ? $('voice-channel-view').querySelector('button') : null;
    if(target){ event.preventDefault(); event.stopImmediatePropagation(); target.focus(); }
  },true);
  const syncSkip = () => {
    const form = body.dataset.homeOpen !== 'true' && body.dataset.voiceView !== 'true';
    skip.href = form ? '#message' : '#conversation-panel';
    skip.textContent = t(form ? 'Skip to message' : 'Skip to main content');
  };
  new MutationObserver(syncSkip).observe(body,{attributes:true,attributeFilter:['data-home-open','data-voice-view']});

  // Keep the destructive action behind a separate, named confirmation path.
  const menu = document.createElement('dialog');
  menu.id = 'conversation-options';
  menu.innerHTML = '<h2 id="conversation-options-title" translate="no"></h2><button class="secondary full" type="button" id="option-pin"></button><button type="button" class="secondary full danger" id="option-remove">Remove from this device…</button><button type="button" class="text-button" id="option-close">Cancel</button>';
  menu.setAttribute('aria-labelledby','conversation-options-title');
  body.append(menu);
  let current, returnTarget;
  const openOptions = (entry, origin = entry._options) => {
    if (!entry?.isConnected || !unlocked) return;
    current = entry;
    returnTarget = origin;
    entry._options.setAttribute('aria-expanded','true');
    $('conversation-options-title').textContent = entry._tab._name.textContent;
    $('option-pin').textContent = t(entry.classList.contains('pinned')?'Remove from favorites':'Add to favorites');
    menu.showModal();
    window.OchatMenus?.positionOptions(entry._options);
  };
  $('option-close').onclick = () => menu.close();
  for(const [id,action] of [['option-remove','_remove'],['option-pin','_pin']]){
    $(id).onclick = () => {
      const row = current;
      menu.close();
      if (row?.isConnected && unlocked) row[action].click();
    };
  }
  menu.onclose = () => {
    if(menu.open)return;
    current?._options.setAttribute('aria-expanded','false');
    if(unlocked && returnTarget?.isConnected && !document.querySelector('dialog:modal:not(#navigation-dialog)')){
      returnTarget.focus({preventScroll:true});
    }
    current = returnTarget = null;
    $('conversation-options-title').textContent = '';
  };
  const enhance = entry => {
    if (!entry._pin || entry._options) return;
    const trigger = makeButton('','Conversation actions',()=>openOptions(entry));
    trigger.removeAttribute('id');
    trigger.classList.add('tab-more');
    trigger.textContent = '•••';
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.setAttribute('aria-controls',menu.id);
    trigger.setAttribute('aria-expanded','false');
    entry.append(trigger);
    entry._options=trigger;
    entry.addEventListener('contextmenu',e=>{ e.preventDefault(); openOptions(entry,entry._tab); });
  };
  function updateTabs() {
    for(const category of [$('private-conversation-tabs'),$('room-conversation-tabs')]){
      const entries = [...category.children].filter(row=>row._tab && !row.hidden);
      category.parentElement.classList.toggle('no-items',!entries.length);
      const selected = entries.find(row=>row._tab.getAttribute('aria-selected')==='true');
      for(const row of entries){
        enhance(row);
        row._tab.tabIndex = row===(selected || entries[0]) ? 0 : -1;
        if(row._options)row._options.tabIndex = row._tab.tabIndex;
      }
    }
  }
  const tabsChanged = new MutationObserver(updateTabs);
  for(const id of ['private-conversation-tabs','room-conversation-tabs']){
    tabsChanged.observe($(id),{childList:true});
  }
  document.addEventListener('keydown', event=>{
    const row=event.target.closest?.('.conversation-tab-entry');
    if(!row?._options)return;
    if(event.key==='ContextMenu' || (event.shiftKey && event.key==='F10')){
      event.preventDefault();openOptions(row,event.target);
    }
  });
  // Navigate directly from the compact drawer, without leaving it over the new page.
  $('friends-button').addEventListener('click',()=>{
    if(!window.OchatSpaces && innerWidth<900 && body.classList.contains('channel-navigation'))nav.close();
  });
  // The draggable header changes height at compact widths and moves into
  // the top layer while a modal is open. Keep the inspector below it.
  const chrome=document.querySelector('.app-header');
  let chromeFrame;
  new ResizeObserver(()=>{
    // Resizing a modal during observer delivery can invalidate its other
    // observed children (notably the photo viewport) in the same WebKit pass.
    if(chromeFrame)return;
    chromeFrame=requestAnimationFrame(()=>{
      chromeFrame=null;
      const height=chrome.getBoundingClientRect().height;
      if(height && body.style.getPropertyValue('--inspector-chrome')!==height+'px'){
        body.style.setProperty('--inspector-chrome',height+'px');
      }
    });
  }).observe(chrome);
  const inspectorHandles=[];
  const availableWidth=()=>innerWidth-nav.offsetWidth-$('conversation-rail').offsetWidth-680;
  const maxDetails=()=>Math.max(260,Math.min(420,availableWidth()));
  const canDock = () => {
    if(body.dataset.workspaceFocus==='true')return false;
    const panel = parseInt(document.documentElement.style.getPropertyValue('--workspace-details'))||260;
    return innerWidth >= 1180 && panel<=availableWidth();
  };
  function recalculate(){
    body.dataset.narrowInspector=String(!canDock());
    const max=maxDetails();
    for(const handle of inspectorHandles){
      handle.setAttribute('aria-valuemax',max);
      handle.hidden=max===260;
    }
  }
  function resizeHandle(panel,key,min,max,sign){
    const handle = document.createElement('div');
    handle.className = 'resize-panel';
    handle.setAttribute('role','separator');
    handle.setAttribute('aria-label',sign>0?'Resize conversations':'Resize details');
    handle.setAttribute('aria-orientation','vertical');
    handle.setAttribute('aria-valuemin',min);
    handle.setAttribute('aria-valuemax',max);
    handle.tabIndex=0;
    panel.append(handle);
    if(sign<0)inspectorHandles.push(handle);
    const cssVar = sign>0?'--workspace-sidebar':'--workspace-details';
    // A drag must not collapse its own dock and lose pointer capture.
    const clamp = value => Math.round(Math.max(min,Math.min(sign<0?maxDetails():max,value)));
    const paint = width => {
      document.documentElement.style.setProperty(cssVar,width+'px');
      handle.setAttribute('aria-valuenow',width);
      recalculate();
    };
    const persist = width => {
      paint(width);
      window.OchatProductivity.saveLayoutOptions({[key]:width}).catch(()=>{window.OchatProductivity.sync();toast(t('Could not save the panel width.'));});
    };
    let drag;
    handle.onpointerdown = e=>{
      if(e.button!==0)return;
      drag={x:e.clientX,width:panel.offsetWidth};
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    handle.onpointermove = e=>{ if(drag)paint(clamp(drag.width+(e.clientX-drag.x)*sign)); };
    handle.onpointerup = e=>{ if(drag){const width=clamp(drag.width+(e.clientX-drag.x)*sign);drag=null;persist(width);} };
    handle.onlostpointercapture=()=>{if(drag){paint(drag.width);drag=null;}};
    handle.onkeydown = e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();
      persist(clamp(e.key==='Home'?min:e.key==='End'?max:panel.offsetWidth+(e.key==='ArrowRight'?10:-10)*sign));
    };
    handle.ondblclick=()=>persist(sign>0?240:260);
    new ResizeObserver(()=>{handle.setAttribute('aria-valuenow',clamp(panel.offsetWidth));recalculate();}).observe(panel);
  }
  resizeHandle(nav,'sidebar_width',216,360,1);
  for(const id of ['details-dialog','collection-dialog','search-dialog','thread-dialog']){
    if($(id))resizeHandle($(id),'details_width',260,420,-1);
  }
  window.addEventListener('resize',recalculate);
  document.addEventListener('keydown', e=>{
    if(e.key==='Escape' && !document.querySelector('dialog:modal') && !e.defaultPrevented){
      const inspector = document.querySelector('.workspace-side-panel[open]');
      if(inspector){e.preventDefault(); e.stopImmediatePropagation(); inspector.close();}
    }
  },true);
  function sync(){
    updateTabs();
    for(const id of ['privacy-button','archived-conversations-button'])$(id).title=t($(id).textContent);
    recalculate();
    syncSkip();
    const direct = body.dataset.conversationKind==='direct';
    $('details-toggle').title = t(direct?'Profile':'Members');
    $('details-toggle').setAttribute('aria-label',$('details-toggle').title);
    $('voice-button').setAttribute('aria-label',$('voice-button').title);
  }
  window.OchatShell={sync,canDock,updateTabs};
  sync();
})();
