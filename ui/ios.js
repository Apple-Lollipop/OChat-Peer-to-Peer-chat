/* The iPhone client shares account, draft, calling and navigation state
   with the other clients. iOS manages the audio route for private calls. */
(() => {
  if (!window.OchatMobile?.ios) return;
  const get = id => document.getElementById(id);
  const root = document.documentElement;
  const nav = get('navigation-toggle');
  const mark = document.querySelector('.app-header .app-mark');
  const bar = document.querySelector('#conversation-panel .topbar');
  const path = nav.querySelector('path');
  const sidebar = path.getAttribute('d');

  // Keep the drawer and its focus target. One row leaves room for the keyboard.
  function header() {
    const chat = document.body.dataset.homeOpen === 'false';
    if (chat === (nav.parentElement === bar)) return;
    if (chat) bar.prepend(nav);
    else mark.after(nav);
    path.setAttribute('d',chat ? 'M15 5l-7 7 7 7' : sidebar);
  }
  new MutationObserver(header).observe(document.body,{attributes:true,attributeFilter:['data-home-open']});
  header();

  // WebKit can move focus to the containing dialog on mousedown. These menus
  // close on focusout, losing the tap before its click reaches the button.
  for (const id of ['conversation-create-menu','account-status-menu','composer-add-menu']) {
    get(id).addEventListener('mousedown',event=>{
      if (event.target.closest('button')) event.preventDefault();
    });
  }

  // Forms are shared with desktop. Leave their values intact for serialization
  // and exclude unsupported actions from focus, search and assistive navigation.
  const unavailable = [
    '.window-controls','#workspace-focus','#workspace-restore','#rail-mode',
    '#update-settings','#discord-webhook-settings','.privacy-settings',
    '#account-recovery-choice .field-hint','#auth-import','#recovery-backup','#export-backup',
    '#change-password-button + .field-hint','#my-emojis-button','#my-emojis-button + .field-hint',
    '.profile-photo-controls','.profile-photo-controls + .field-hint','#room-illustration-actions',
    '#room-notifications-button','label:has(#global-snooze)','.pref-row:has(#window-opacity,#chat-image-size)',
    '#sidebar-voice','#voice-message-button','#room-voice-roster','#voice-roster',
    '#talk-button','#deafen-button','#camera-button','#screen-button','#voice-diagnostics-button',
    '#dock-audio-settings','#voice-bar .quick-device-menu','#dock-technical',
    '#transfers-button','#shared-items-button','[data-inspector-target="shared-items-button"]','#sidebar-files','#attach-button',
    '#add-emoji','#emoji-library-hint','#personal-tab','.emoji-credit'
  ];
  for (const element of document.querySelectorAll(unavailable.join(','))) {
    element.inert = true;
    element.dataset.iosUnavailable = '';
  }

  // Native copy_text sets localOnly and expires recovery keys. A native
  // selection menu or a hardware keyboard must not bypass that protection.
  for (const id of ['recovery-value','recover-account-key']) {
    const field = get(id);
    field.autocomplete = 'off';
    field.setAttribute('autocorrect','off');
    for (const event of ['copy','cut','dragstart']) field.addEventListener(event,e=>e.preventDefault());
  }
  for (const id of ['friend-contact-id','invitation-input']) {
    const input = get(id);
    input.autocapitalize = 'none';
    input.setAttribute('autocorrect','off');
    input.autocomplete = 'off';
    input.spellcheck = false;
  }
  get('thread-message').enterKeyHint = 'enter';

  const warning = document.createElement('p');
  warning.id = 'ios-preview';
  get('create-account-form').prepend(warning);
  const local = (node,en,fr) => {
    if (!node) return;
    node.translate = false;
    node.textContent = uiCopy(en,fr);
  };
  function language() {
    local(warning,
      'iPhone preview. Create a test account. Keep Ochat open to receive calls and messages. Backups and push notifications are unavailable.',
      'Version d’essai pour iPhone. Créez un compte de test. Gardez Ochat ouvert pour recevoir les appels et les messages. Sauvegardes et notifications push indisponibles.');
    for (const hint of [document.querySelector('#call-description + .field-hint'),get('join-privacy')]) {
      local(hint,'Keep Ochat open during the call.','Gardez Ochat ouvert pendant l’appel.');
    }
    local(get('recovery-explanation'),
      'Keep this key in a safe place. It lets you reset your password while your account is on this iPhone.',
      'Conservez cette clé en lieu sûr. Elle permet de réinitialiser votre mot de passe tant que votre compte est sur cet iPhone.');
    local(document.querySelector('#recovery-dialog .field-hint'),
      'The key alone cannot restore a deleted account. Never share it.',
      'La clé seule ne permet pas de restaurer un compte supprimé. Ne la partagez jamais.');
    local(get('my-emojis-button').parentElement.querySelector('h3'),'Account','Compte');
    local(document.querySelector('.pref-recovery + .field-hint'),
      'Backups are unavailable in this preview. Deleting Ochat will erase this account.',
      'Cette version d’essai ne permet pas de sauvegarde. Supprimer Ochat effacera ce compte.');
    local(document.querySelector('.connection-route-settings label span'),'Use Iroh relays only','Utiliser uniquement les relais Iroh');
    local(document.querySelector('.connection-route-settings .field-hint'),
      'Disables direct connections. Relays can see your IP address and routing information. Web requests use your normal connection. Changing this setting locks Ochat.',
      'Désactive les connexions directes. Les relais voient votre adresse IP et les données de routage. Les requêtes web suivent votre connexion habituelle. Changer ce réglage verrouille Ochat.');
  }
  window.addEventListener('ochat-language',language);
  language();

  // Additional protection for the web content while the native cover is
  // visible. Do not retain messages or account state in browser storage.
  function shield(hidden) { root.classList.toggle('ios-shield',hidden); }
  window.addEventListener('pagehide',()=>shield(true));
  window.addEventListener('pageshow',()=>shield(document.hidden));
  document.addEventListener('visibilitychange',()=>shield(document.hidden));
  shield(document.hidden);
})();
