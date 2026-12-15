/* UI text only. Never translate message bodies, form values, device or contact names.
   Original strings live with their DOM nodes and are released with those nodes. */
(() => {
  const catalogue = Object.assign(Object.create(null),window.OchatFR,window.OchatFRSettings,window.OchatFRSocial,window.OchatFRChat);
  const original = new WeakMap();
  const attrs = ['title','placeholder','aria-label','aria-description'];
  const preference = document.getElementById('language-select');
  const excluded = [
    '[translate=no]','code','pre','script','style','textarea','.avatar','.message-text','.rich-text',
    '.member-role','.message-author','.tab-copy','.channel-name','.channel-person-name','.member-name','.friend-name',
    '.command-result strong','.voice-channel-person','.profile-name','.peer-name','.privacy-peer-name',
    '#profile-name','#privacy-room-title','#bio-preview-name','#bio-preview-text','#privacy-connections',
    '#voice-label','#voice-channel-title','#peer-name','#peer-identity','#peer-bio','#room-title','#conversation-kind',
    '.archive-row>button:first-child','#room-management-name',
    '#room-actions-name','#illustration-name','#sidebar-room-name','#room-notifications-name','.conversation-folder-heading',
    '#input-device','#output-device','#quick-input','#quick-output','#search-results','#thread-messages','#collection-results',
    '#external-link-url','#mention-picker','#drop-file-list','#message-tools-context','#toast','[contenteditable=true]'
  ].join(',');
  // These labels sit next to user-provided names and excerpts. Keep the
  // exception local to the controls, never the surrounding text.
  const inspectorLabels=[
    '.message-spoiler>.spoiler-toggle','.link-preview>button','.link-preview>.link-description[data-hint]',
    '#thread-messages button.text-button','#thread-messages>p','#thread-messages .thread-deleted',
    '.member-name>.member-you','#collection-results>.empty-small',
    '#collection-results>.collection-item>:is(button.text-button,p.field-hint,small:nth-of-type(2))'
  ].join(',');
  const dynamic = [
    inspectorLabels,'#collection-title','#collection-status','#channel-editor-title','#confirm-title','#confirm-description',
    '#emoji-edit-title','#custom-grid>.empty-small','#reaction-custom>.empty-small','#room-management-note','#invitation-rights',
    '#room-role-colors .role-identity-fields>span',
    'button:not(.conversation-tab,.member-profile,.friend-heading,.voice-channel-person,.channel-person,.room-item,.channel-select)',
    '.file-progress','.message-pin','.edited-label','#voice-message-status','.message-image-placeholder>span','#risibank-results-status',
    '#privacy-mode','.privacy-identity','.privacy-mode-row strong','.privacy-mode-row span','.privacy-group strong',
    '#tor-status-title','#tor-connecting-label','.workspace-fact strong','.workspace-fact span','#voice-sensitivity-label','#blocked-contacts p',
    '.request-status','.request-help','#friends-empty','#invite-dialog h2','#issued-invitations strong','#issued-invitations p',
    '#add-friend-form .form-error','#join-form .form-error','.friend-unread','.activity-title','button .nav-label','button .account-status-label','label','summary','legend','option','.channel-category','.member-meta',
    '.field-hint','.friend-presence','.friend-action','.friend-section-heading','.friends-section-title','.friend-controls span',
    '#voice-state','#voice-hint','#profile-status','#room-subtitle','#details-room-summary','#details-encryption-label',
    '#join-voice-title','#call-description','#call-title','#capture-options-title','#capture-options-hint','#capture-options-error',
    '#search-status','#activity-results .activity-title','#composer-delivery-text','#composer-status',
    '#settings-dialog .form-error','#settings-dialog [role=status]','#settings-dialog .field-hint','#settings-dialog .settings-tab',
    '#settings-dialog .checkbox-row span','#settings-dialog .settings-section-title','#settings-dialog .setting-name',
    '#settings-dialog .preference-group h3','#auth-dialog h2','#auth-dialog p','#settings-dialog label small',
    '.inspector-tabs button','.command-result small','.friend-section h3','.friends-list-heading','.friend-group-title',
    '#navigation-friends h1','#navigation-friends h2','#navigation-friends h3','.tab-category-heading','#conversation-options button',
    '#peer-presence','#peer-relationship','#peer-connection','#peer-voice','#profile-bio-status','#update-status',
    '.day-divider','.day-divider span','.unread-divider','#room-management legend'
  ].join(',');
  let language;
  const patterns = [
    [/^Shared rooms · (.+)$/,'Groupes en commun · $1'],[/^More options for (.+)$/,'Autres options pour $1'],
    [/^Original name: (.+)$/,'Nom d’origine · $1'],[/^Paused until (.+)$/,'En pause jusqu’au $1'],
    [/^Delete (.+) from this device\?$/,'Supprimer « $1 » de cet appareil ?'],[/^Delete (.+)\?$/,'Supprimer « $1 » ?'],
    [/^(\d+)% sensitivity · (.+) dBFS$/,'Sensibilité de $1 % · $2 dBFS'],[/^(\d+) new$/,'$1 nouv.'],[/^Friends \((\d+)\)$/,'Amis ($1)'],[/^Activity \((\d+)\)$/,'Activité ($1)'],
    [/^(.+) sent a friend request$/,'$1 vous demande en ami'],
    [/^Recent conversations — (\d+)$/,'Conversations récentes — $1'],
    [/^Online — (\d+)$/,'En ligne — $1'],[/^Offline — (\d+)$/,'Hors ligne — $1'],
    [/^Message from (.+)$/,'Message de $1'],[/^Message (.+)$/,'Écrire à $1'],[/^View profile of (.+)$/,'Voir le profil de $1'],
    [/^Retry friend request to (.+)$/,'Renvoyer la demande à $1'],
    [/^(\d+) \/ (\d+) members$/,'$1 / $2 membres'],[/^Expires (.+)$/,'Expire le $1'],
    [/^(\d+) members? · (\d+) online$/,'$1 membres · $2 en ligne'],
    [/^(\d+) items$/,'$1 éléments'],[/^(\d+)–(\d+) of (\d+) results$/,'$1–$2 sur $3 résultats'],
    [/^(.+) · File offer, not an archived download$/,'$1 · Proposition de fichier, sans copie archivée'],
    [/^Pinned by you$/,'Épinglé par vous'],[/^Pinned by (.+)$/,'Épinglé par $1'],
    [/^Online in this chat · (.+)$/,'En ligne · $1'],[/^Offline in this chat · (.+)$/,'Hors ligne · $1'],
    [/^In (.+)$/,'Dans $1'],[/^(.+) is calling$/,'Appel de $1'],[/^Calling (.+)…$/,'Appel de $1…'],
    [/^Open text channel (.+)$/,'Ouvrir le salon $1'],[/^Open voice channel (.+)$/,'Afficher le salon vocal $1'],
    [/^Join voice channel (.+)$/,'Rejoindre le salon vocal $1'],[/^Manage (.+)$/,'Gérer $1'],
    [/^Write in (.+)…$/,'Écrire dans $1…'],[/^Send to (.+)$/,'Envoyer à $1'],
    [/^(\d+) unread messages$/,'$1 messages non lus'],[/^(\d+) new messages$/i,'$1 nouveaux messages'],
    [/^1 new message$/i,'1 nouveau message'],[/^Ochat ([\w.\-]+) is up to date\.$/,'Ochat $1 est à jour.']
  ];
  function t(value) {
    if(language!=='fr' || !value || typeof value!=='string')return value;
    if(Object.hasOwn(catalogue,value))return catalogue[value];
    for(const [pattern,replacement] of patterns)if(pattern.test(value))return value.replace(pattern,replacement);
    return value;
  }
  function applyText(node,initial=false) {
    const parent=node.parentElement;
    if(!parent || !node.data.trim() || node.data.length>1200 || (parent.closest(excluded) && !parent.matches(inspectorLabels)))return;
    const saved=original.get(node);
    if(!initial && !saved && !parent.matches(dynamic))return;
    const source=saved && node.data===saved.last?saved.source:node.data;
    const key=source.trim();
    const last=source.replace(key,()=>t(key));
    if(initial || saved || node.data!==last)original.set(node,{source,last});
    if(node.data!==last)node.data=last;
  }
  function applyAttributes(el) {
    if(!el.matches('button,input,textarea,select,dialog,nav,[role],a,summary,[tabindex]') || el.closest('[translate=no],.tab-copy,.message-text,.friend-name'))return;
    let saved=original.get(el);
    for(const attr of attrs){
      const value=el.getAttribute(attr);if(!value)continue;
      const source=saved?.[attr]?.last===value?saved[attr].source:value;
      const last=t(source);
      if(last===value)continue;
      if(!saved){saved={};original.set(el,saved);}
      saved[attr]={source,last};
      el.setAttribute(attr,last);
    }
  }
  function walk(root,initial=false){
    if(root.nodeType===Node.TEXT_NODE){applyText(root,initial);return;}
    if(root.nodeType!==Node.ELEMENT_NODE)return;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
    for(let n=root;n;n=walker.nextNode()){
      if(n.nodeType===Node.TEXT_NODE)applyText(n,initial);
      else applyAttributes(n);
    }
  }
  function use(choice='system'){
    const next=choice==='system' ? (/^fr\b/i.test(navigator.language)?'fr':'en') : choice==='fr'?'fr':'en';
    if(next===language)return;
    const first=!language;
    language=next;
    document.documentElement.lang=next;
    walk(document.body,first);
    window.dispatchEvent(new CustomEvent('ochat-language',{detail:next}));
  }
  window.OchatI18n={t,use};
  use();
  preference.addEventListener('change',()=>use(preference.value));
  document.getElementById('settings-dialog').addEventListener('close',()=>{
    use(unlocked?settings?.workspace?.language:'system');
    if(unlocked)render();
  });
  const observer=new MutationObserver(records=>{
    if(language!=='fr')return;
    for(const r of records){
      if(!r.target.isConnected)continue;
      if(r.type==='attributes'){applyAttributes(r.target);continue;}
      for(const node of r.addedNodes)if(node.isConnected)walk(node);
    }
  });
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:attrs});
})();
