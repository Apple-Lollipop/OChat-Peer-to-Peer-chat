/* Compact mobile navigation uses the same elements, commands and focus targets
   as the permanent two-pane view. No duplicate conversations or history. */
(() => {
  if (!window.OchatMobile) return;
  const $ = id => document.getElementById(id);
  const {body} = document;
  const drawer = $('navigation-dialog'), toggle = $('navigation-toggle');
  const mark = document.querySelector('.app-header .app-mark');
  const bar = document.querySelector('#conversation-panel .topbar');
  const path = toggle.querySelector('path');
  const compact = matchMedia('(max-width:899px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ios = window.OchatMobile.ios;
  const chat = () => body.dataset.homeOpen === 'false';
  const language = () => document.documentElement.lang.startsWith('fr');
  let previous, activeSpace;
  function header() {
    const current = chat() && compact.matches;
    if (previous !== current) {
      const focused = document.activeElement === toggle;
      if (current) bar.prepend(toggle);
      else mark.after(toggle);
      if (focused && !drawer.open) toggle.focus({preventScroll:true});
      path.setAttribute('d', current ? 'M15 5l-7 7 7 7' : 'M3 5h18M3 12h18M3 19h18');
      previous = current;
    }
    const label = current ? (language()?'Retour aux conversations':'Back to conversations')
      : (language()?'Conversations':'Conversations');
    toggle.setAttribute('aria-label',label);
    toggle.title = label;
    const space = body.dataset.space;
    if (space !== activeSpace && activeSpace && drawer.open && !reduced.matches) {
      const list = $('navigation-rooms');
      const distance = space === 'friends' ? 16 : -16;
      list.animate([{opacity:.55,transform:'translateX('+distance+'px)'},{opacity:1,transform:'none'}],
        {duration:185,easing:'cubic-bezier(.2,.8,.2,1)'});
    }
    activeSpace = space;
  }
  new MutationObserver(header).observe(body,{attributes:true,attributeFilter:['data-home-open','data-space']});
  compact.addEventListener('change',header);
  window.addEventListener('ochat-language',header);
  header();

  // An edge swipe opens the current room list. An opposite swipe dismisses
  // only this drawer, preserving the selected channel, scroll and draft.
  let start;
  document.addEventListener('touchstart', event => {
    start = null;
    if (!compact.matches || event.touches.length!==1 || !body.dataset.homeOpen ||
        document.querySelector('dialog:modal:not(#navigation-dialog)') ||
        event.target.closest('input,textarea,select,video,audio,[contenteditable=true],.photo-crop,#voice-bar,#composer,[role=slider]') ||
        (window.visualViewport && Math.abs(visualViewport.scale-1)>.01)) return;
    const t = event.touches[0];
    const closing = drawer.open && drawer.matches(':modal');
    const left = parseFloat(getComputedStyle(body).paddingLeft)||0;
    if (!closing && t.clientX>left+36) return;
    start={x:t.clientX,y:t.clientY,id:t.identifier,closing,time:event.timeStamp};
  }, {passive:true});
  document.addEventListener('touchcancel',()=>{start=null;},{passive:true});
  document.addEventListener('touchmove',event=>{
    if (!start) return;
    const t=event.touches[0];
    if (event.touches.length!==1 || Math.abs(t.clientY-start.y)>28) start=null;
  },{passive:true});
  document.addEventListener('touchend',event=>{
    const from=start;
    start=null;
    if (!from || event.touches.length || event.timeStamp-from.time>700 || !compact.matches ||
        document.querySelector('dialog:modal:not(#navigation-dialog)')) return;
    const t=event.changedTouches[0];
    const dx=(t.clientX-from.x)*(from.closing?-1:1);
    if (t.identifier!==from.id || dx<56 || dx<Math.abs(t.clientY-from.y)*2.5) return;
    if (from.closing && drawer.open) drawer.close();
    else if (!from.closing && !drawer.open) toggle.click();
  },{passive:true});

  // Keep the compact drawer's heading at a stable vertical position when
  // alternating spaces in landscape or returning after an orientation change.
  drawer.addEventListener('close',()=>{ if (!drawer.open) drawer.scrollTop=0; });

  // Use one line for the public ID in both languages. Offer the legacy
  // format separately, keeping both original copy handlers and state checks.
  const copy = $('copy-contact-id'), legacy = $('copy-contact-id-legacy');
  if (legacy && copy) {
    const more = document.createElement('details');
    more.className='mobile-id-options';
    const summary=document.createElement('summary');
    summary.textContent='•••';
    legacy.before(more);
    more.append(summary,legacy);
    const labels=()=>{
      summary.setAttribute('aria-label',language()?'Autres formats':'More formats');
      copy.translate=false;
      copy.textContent=language()?'Copier':'Copy';
    };
    labels();
    window.addEventListener('ochat-language',labels);
    legacy.addEventListener('click',()=>more.open=false);
    document.addEventListener('pointerdown',event=>{
      if (more.open && !more.contains(event.target)) more.open=false;
    },true);
    more.addEventListener('keydown',event=>{
      if (event.key==='Escape') {
        event.stopPropagation();
        more.open=false;
        summary.focus({preventScroll:true});
      }
    });
  }
  // Programmatic focus after showModal() should not draw a keyboard ring
  // over a sheet opened by touch. Switch back on the next key press.
  document.addEventListener('pointerdown',e=>body.classList.toggle('phone-touch',e.pointerType==='touch'),true);
  document.addEventListener('keydown',()=>body.classList.remove('phone-touch'),true);
  if (!ios) return;
  // Audio inputs and outputs are managed by iOS. Local notification
  // preferences still apply whenever the P2P session can receive events.
  for (const id of ['input-device','output-device','talk-key']) {
    const input=$(id);
    const row=input.closest('.pref-row');
    if (row) row.hidden=true;
    input.hidden=true;
    for (const label of input.labels||[]) label.hidden=true;
  }
  $('refresh-devices').hidden=true;
  const intro=document.createElement('p');
  intro.className='field-hint mobile-alert-info';
  const notifications=$('desktop-notifications').closest('.preference-group');
  notifications.querySelector('h3').after(intro);
  const alertLabel=$('desktop-notifications').closest('label').querySelector('span');
  const privacy=$('hide-notification-identity').closest('label').nextElementSibling;
  function strings() {
    const text=(node,en,fr)=>{if(node){node.translate=false;node.textContent=language()?fr:en;}};
    text(intro,
      'Ochat can alert you while running, including during a background call. If iOS suspends Ochat, open it again to reconnect. Use the test button to check permission.',
      'Ochat peut vous alerter tant qu’il fonctionne, y compris pendant un appel en arrière-plan. Si iOS le suspend, rouvrez Ochat pour vous reconnecter. Le bouton de test permet de vérifier l’autorisation.');
    text(notifications.querySelector('h3'),'iPhone notifications','Notifications iPhone');
    text(alertLabel,'Show messages, calls and friend requests','Afficher les messages, les appels et les demandes d’ami');
    text(privacy,'Previews may appear on the lock screen.','Les aperçus peuvent apparaître sur l’écran verrouillé.');
    text($('sound-volume').closest('.pref-row')?.nextElementSibling?.matches('.field-hint') ?
      $('sound-volume').closest('.pref-row').nextElementSibling : null,
      'Sounds are available with Ochat open.','Les sons sont disponibles quand Ochat est ouvert.');
    text($('audio-device-preferences').querySelector('h3'),'Volume and microphone test','Volume et test du micro');
  }
  strings();
  window.addEventListener('ochat-language',strings);
})();
