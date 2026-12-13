/* Compact menus share the application's original commands and confirmation paths. */
(() => {
  const $ = id => document.getElementById(id);
  const actions = $('room-actions-dialog'), options = $('conversation-options');
  const trigger = $('room-actions-toggle');
  const chrome = document.querySelector('.app-header');
  const t = text => window.OchatI18n?.t(text) ?? text;
  const make = (tag, cls, ...children) => {
    const node = document.createElement(tag);
    node.className = cls;
    node.append(...children);
    return node;
  };

  // Masks keep the icon intact when a button gets a new textContent or language.
  const paths = {
    pin:'M14 3l7 7-3 1-4 4-1 5-9-9 5-1 4-4z M8.5 15.5 3 21',
    unpin:'M4 3l17 17 M9 10l-5 1 9 9 1-5 M14 7l1-4 6 6-4 1 M8 16l-5 5',
    folder:'M3 19V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 10h18',
    invite:'M3 20v-1a6 6 0 0 1 12 0v1M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 10h6m-3-3v6',
    roles:'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8.5 11.5l2.5 2.5 4.5-5',
    bell:'M10 20q2 2 4 0M18 10a6 6 0 0 0-12 0c0 3-1 5-2 7h16c-1-2-2-4-2-7M12 2v2',
    organize:'M3 6h7m4 0h7M3 12h2m4 0h12M3 18h11m4 0h3M14 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M9 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    archive:'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
    leave:'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5',
    device:'M3 5h18v12H3zM9 21h6m-3-4v4M9 11h6',
    erase:'m3 14 11-11 7 7-10 10H9zM8 9l8 8m-5 3h10',
    trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
    star:'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.3-5.6-3-5.6 3L7.5 14 3 9.6l6.2-.9z',
    chat:'M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H9l-6 4zM8 9h8m-8 4h5',
    attach:'M20 11 11 20a6 6 0 1 1-8-9l8-8a4 4 0 0 1 6 6l-8 8a2 2 0 0 1-3-3l8-8',
    media:'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M17 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
    format:'M3 7V4h18v3M12 4v16M8 20h8',
    reply:'m9 5-6 6 6 6v-4c6 0 9 1 12 6-1-10-6-10-12-10z',
    emoji:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8.5 14q3.5 5 7 0M9 9h.1m5.9 0h.1',
    copy:'M9 9h12v12H9zM15 5V3H3v12h2',
    edit:'m4 15 12-12 5 5-12 12-6 1zM13 6l5 5',
    group:'M2 20v-1a6 6 0 0 1 12 0v1M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4q6 3 0 7m1 3q5 1 5 6',
    person:'M4 20a8 7 0 0 1 16 0M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    remove:'M3 20v-1a6 6 0 0 1 12 0v1M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 10h6',
    block:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12',
    volume:'M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6M19 6q6 6 0 12',
    join:'M14 4h6v16h-6M3 12h12m-5-5 5 5-5 5',
    up:'M12 20V4m-7 7 7-7 7 7', down:'M12 4v16m-7-7 7 7 7-7',
    close:'m6 6 12 12M6 18 18 6', back:'M20 12H4m7-7-7 7 7 7'
  };
  const masks = new Map();
  function icon(node, name) {
    if (!node || !Object.hasOwn(paths,name)) return;
    if (!masks.has(name)) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
      masks.set(name,'url("data:image/svg+xml,'+encodeURIComponent(svg)+'")');
    }
    node.style.setProperty('--menu-symbol',masks.get(name));
    node.classList.add('menu-symbol');
  }
  const symbols = {
    'pinned-messages-button':'pin','shared-items-button':'folder','invite-button':'invite',
    'room-access-button':'roles','room-notifications-button':'bell','organize-conversation':'organize',
    'archive-conversation':'archive','leave-button':'leave','forget-room':'device','clear-history':'erase',
    'delete-room':'trash','option-pin':'star','option-remove':'device','new-room':'group',
    'new-direct-chat':'invite','join-button':'join','peer-copy':'copy','channel-move-up':'up',
    'channel-move-down':'down','channel-delete':'trash','block-profile-peer':'block'
  };
  for (const [id,name] of Object.entries(symbols)) icon($(id),name);
  for (const [id,name] of [['attach-button','attach'],['formatting-toggle','format']]) {
    icon(document.querySelector('#composer-add-menu [data-control="'+id+'"]'),name);
  }
  function decorateMessages(list) {
    const names = {'Reply':'reply','Add reaction…':'emoji','Open thread':'chat','Copy text':'copy',
      'Pin message':'pin','Unpin message':'unpin','Edit message':'edit','Delete message…':'trash','Audio options':'organize'};
    // Commands are built synchronously, before the translation observer runs.
    for (const item of list.children) icon(item,names[item.textContent]);
  }
  function closeButton(button) {
    button.classList.add('menu-dismiss');
    button.setAttribute('aria-label','Close');
    button.title='Close';
    icon(button,'close');
    return button;
  }
  const group = (...ids) => make('div','menu-section',...ids.map($).filter(Boolean));
  const risk = make('button','menu-next','Leave or delete');
  risk.id='room-actions-risk';
  risk.type='button';
  risk.setAttribute('aria-controls','room-actions-sensitive');
  icon(risk,'leave');
  const back = make('button','menu-back','Back');
  back.id='room-actions-back';
  back.type='button';
  icon(back,'back');
  const primary = make('div','menu-page',
    group('pinned-messages-button','shared-items-button'),
    group('invite-button','room-access-button'),
    group('room-notifications-button','organize-conversation','archive-conversation'),
    make('div','menu-section',risk)
  );
  const sensitive = make('div','menu-page',make('div','menu-section',back),
    group('leave-button','clear-history','forget-room'),group('delete-room'));
  sensitive.id='room-actions-sensitive';
  sensitive.hidden=true;
  const name = $('room-actions-name');
  icon(name,'chat');
  const close=closeButton(actions.querySelector('.close-dialog'));
  actions.replaceChildren($('room-actions-title'),make('div','menu-caption',name,close),primary,sensitive);
  actions.setAttribute('aria-describedby',name.id);
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.setAttribute('aria-expanded','false');
  trigger.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'){e.preventDefault();trigger.click();}
  });
  const optionClose = closeButton($('option-close'));
  options.replaceChildren(make('div','menu-caption',$('conversation-options-title'),optionClose),group('option-pin','option-remove'));
  options.addEventListener('click',event=>{
    if(event.target!==options)return;
    const rect=options.getBoundingClientRect();
    if(event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom)options.close();
  });
  function page(second, focus) {
    primary.hidden=second;
    sensitive.hidden=!second;
    risk.setAttribute('aria-expanded',String(second));
    actions.scrollTop=0;
    focus?.focus({preventScroll:true});
  }
  risk.onclick=()=>page(true,back);
  back.onclick=()=>page(false,risk);
  actions.addEventListener('cancel',e=>{
    if(!sensitive.hidden){e.preventDefault();back.click();}
  });
  function navigate(e, menu, selector) {
    if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
    const items=[...menu.querySelectorAll(selector)].filter(n=>n.getClientRects().length);
    if(!items.length)return;
    e.preventDefault();
    const i=items.indexOf(e.target),last=items.length-1;
    const next=e.key==='Home'?0:e.key==='End'?last:e.key==='ArrowDown'?(i+1)%items.length:i<=0?last:i-1;
    items[next].focus();
  }
  for (const menu of [actions,options]) {
    menu.addEventListener('keydown',e=>{
      if(e.altKey || e.ctrlKey || e.metaKey || e.target.closest('.app-header'))return;
      if(menu===actions && e.key==='ArrowLeft' && !sensitive.hidden){e.preventDefault();back.click();return;}
      if(e.target===risk && e.key==='ArrowRight'){e.preventDefault();risk.click();return;}
      navigate(e,menu,'.menu-section button:enabled');
    });
  }
  // Body chrome moves to the top layer with modal dialogs. Measure the trigger
  // in viewport coordinates and reserve space for that chrome even on resize.
  const clamp = (x,lo,hi) => Math.max(lo,Math.min(x,hi));
  // Friend rows and profile actions are created on demand, often near the
  // bottom of a scrollable panel. Keep their native <details> disclosure.
  const disclosures='.friend-more, #profile-more';
  document.addEventListener('toggle',e=>{
    const details=e.target;
    if(!details.open || !details.matches(disclosures))return;
    const menu=details.querySelector('.friend-more-content, .profile-more-menu');
    const parent=details.closest('#floating-profile,#navigation-friends,#details-dialog');
    if(!menu || !parent)return;
    if(details.id==='profile-more')icon($('participant-volume-button'),'volume');
    else {
      icon(menu.querySelector('.friend-profile-action'),'person');
      icon(menu.querySelector('.friend-favorite'),'star');
      icon(menu.querySelector('.danger'),'remove');
    }
    const rect=details.querySelector('summary').getBoundingClientRect();
    const bounds=parent.getBoundingClientRect();
    const above=rect.top-Math.max(bounds.top,chrome.getBoundingClientRect().height)-9;
    const below=Math.min(innerHeight,bounds.bottom)-rect.bottom-9;
    const flip=below<menu.scrollHeight+2 && above>below;
    menu.classList.toggle('open-above',flip);
    menu.style.maxHeight=Math.max(50,flip?above:below)+'px';
  },true);
  document.addEventListener('keydown',e=>{
    const details=e.target.closest?.(disclosures);
    if(details?.open && !e.altKey && !e.ctrlKey && !e.metaKey)navigate(e,details,'button:enabled');
  });
  let anchor;
  function place(menu,button,side) {
    const rect=button?.getBoundingClientRect();
    if(!rect?.width){menu.close();return;}
    const pad=8, safeTop=chrome.getBoundingClientRect().height+pad;
    const width=menu.offsetWidth;
    const x=side ? rect.right+pad : rect.right-width;
    const y=side ? rect.top : Math.max(safeTop,rect.bottom+6);
    menu.style.left=clamp(x,pad,innerWidth-width-pad)+'px';
    menu.style.maxHeight=Math.max(0,innerHeight-(side?safeTop:y)-pad)+'px';
    menu.style.top=clamp(y,safeTop,innerHeight-menu.offsetHeight-pad)+'px';
  }
  function positionOptions(button) {
    anchor=button;
    place(options,anchor,true);
    $('option-pin').focus({preventScroll:true});
  }
  function positionActions() {
    risk.textContent=t($('leave-button').hidden?'Delete options':'Leave or delete');
    page(false,$('pinned-messages-button'));
    place(actions,trigger,false);
  }
  options.addEventListener('close',()=>{if(!options.open)anchor=null;});
  window.addEventListener('resize',()=>{
    if(actions.open)place(actions,trigger,false);
    if(options.open)place(options,anchor,true);
  });
  window.OchatMenus={positionActions,positionOptions,decorateMessages};

  // Keep the actual fields in place in the tab order, with actions at the end.
  const notices=$('room-notifications-dialog');
  const snooze=$('notification-snooze').closest('label');
  const pauseInfo=snooze.nextElementSibling;
  const fields=make('div','notice-fields');
  for(const select of notices.querySelectorAll(':scope > select')){
    const label=notices.querySelector('label[for="'+select.id+'"]');
    fields.append(make('div','notice-row',label,select));
  }
  snooze.classList.add('notice-row');
  fields.append(snooze,pauseInfo);
  $('room-notifications-name').after(fields);
  const form=$('channel-editor-form');
  const moves=make('div','channel-tools',$('channel-move-up'),$('channel-move-down'),$('channel-delete'));
  form.querySelector('.dialog-actions').before(moves);

  for(const button of document.querySelectorAll('.productivity-heading>.icon-button,#organization-close,#room-management>.workspace-heading>.icon-button')){
    closeButton(button);
  }
  for(const dialog of [$('emoji-dialog'),$('reaction-dialog')]){
    const heading=dialog.querySelector('h2'),footer=dialog.querySelector('.dialog-actions');
    const button=closeButton(footer.querySelector('.close-dialog'));
    if(!heading.id)heading.id=dialog.id+'-title';
    dialog.setAttribute('aria-labelledby',heading.id);
    dialog.prepend(make('div','menu-caption',heading,button));
    footer.remove();
  }
  // Only one Tab stop per grid, including when recent emojis are reordered.
  for(const grid of [$('unicode-grid'),$('reaction-unicode'),$('reaction-custom')]){
    const targets=()=>[...grid.querySelectorAll('button:enabled')];
    function select(active){
      for(const item of targets())item.tabIndex=item===active?0:-1;
    }
    const sync=()=>select(grid.querySelector('button:focus') || grid.querySelector('button:enabled'));
    new MutationObserver(sync).observe(grid,{childList:true});
    sync();
    grid.addEventListener('focusin',e=>select(e.target));
    grid.addEventListener('keydown',e=>{
      if(!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      const buttons=targets(),i=buttons.indexOf(e.target);
      if(i<0)return;
      const cols=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      const next={ArrowDown:i+cols,ArrowUp:i-cols,ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:buttons.length-1};
      e.preventDefault();
      buttons[clamp(next[e.key],0,buttons.length-1)]?.focus();
    });
  }
})();
