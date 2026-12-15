/* The iPhone client shares account, draft, calling and navigation state
   with the other clients. iOS manages available audio devices. */
(() => {
  if (!window.OchatMobile?.ios) return;
  const get = id => document.getElementById(id);
  const root = document.documentElement;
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
    '#update-settings','.privacy-settings','.pref-row:has(#window-opacity)',
    '#voice-bar .quick-device-menu','#dock-technical'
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
      'iPhone preview. Create a test account. Keep Ochat open to receive calls and messages. Push notifications are unavailable.',
      'Version d’essai pour iPhone. Créez un compte de test. Gardez Ochat ouvert pour recevoir les appels et les messages. Les notifications push sont indisponibles.');
    for (const hint of [document.querySelector('#call-description + .field-hint'),get('join-privacy')]) {
      local(hint,'Keep Ochat open during the call.','Gardez Ochat ouvert pendant l’appel.');
    }
    local(get('recovery-explanation'),
      'Keep this key in a safe place. It lets you reset your password while your account is on this iPhone.',
      'Conservez cette clé en lieu sûr. Elle permet de réinitialiser votre mot de passe tant que votre compte est sur cet iPhone.');
    local(document.querySelector('#recovery-dialog .field-hint'),
      'The key alone cannot restore a deleted account. Never share it.',
      'La clé seule ne permet pas de restaurer un compte supprimé. Ne la partagez jamais.');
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
