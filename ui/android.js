/* Loaded before the deferred desktop modules. Keep one conversation tree
   and one account session across rotations, tablet mode and keyboard changes. */
(() => {
  if (!/\bAndroid\b/i.test(navigator.userAgent)) return;
  const root = document.documentElement;
  // Keep the entry check parseable by old WebViews. The main scripts use
  // newer JavaScript syntax, and the navigation needs :has() and :modal.
  if (!window.CSS || !CSS.supports('selector(:has(*))') || !CSS.supports('selector(:modal)') ||
      !Array.prototype.at || !Object.hasOwn) {
    root.hidden = true;
    location.replace('android-webview.html' + (/^fr\b/i.test(navigator.language) ? '#fr' : ''));
    return;
  }
  root.classList.add('ochat-android');
  window.OchatAndroid = { desktopSections: new Set(['shortcuts']) };
  const viewport = document.querySelector('meta[name=viewport]');
  viewport.content += ',interactive-widget=resizes-content';

  document.addEventListener('DOMContentLoaded', () => {
    const get = id => document.getElementById(id);
    const message = get('message');
    message.enterKeyHint = 'enter';
    // Keep focus on the editor while tapping Send.
    get('send-button').addEventListener('mousedown', event => event.preventDefault());

    // Audio routing follows Android. Keep the desktop fields in the form for
    // shared settings serialization but omit them from settings search.
    for (const id of ['input-device','output-device','talk-key','refresh-devices']) {
      get(id).hidden = true;
      for (const label of get(id).labels || []) label.hidden = true;
    }
    const voiceMode = get('voice-mode');
    const audioHint = document.createElement('p');
    audioHint.className = 'field-hint';
    voiceMode.after(audioHint);
    function audioCopy() {
      get('audio-device-preferences').querySelector('h3').textContent =
        uiCopy('Volume and microphone test', 'Volume et test du micro');
      audioHint.textContent = voiceMode.value === 'ptt'
        ? uiCopy('Hold the talk button during the call to speak.',
            'Pendant l’appel, maintenez le bouton de parole enfoncé pour parler.')
        : uiCopy('Mute the microphone to stop transmitting during a call.',
            'Coupez le micro pour arrêter de transmettre pendant un appel.');
    }
    audioCopy();
    window.addEventListener('ochat-language', audioCopy);
    voiceMode.addEventListener('change', audioCopy);
    get('settings-dialog').addEventListener('toggle', audioCopy);

    // Some WebViews resize only the visual viewport for the keyboard. Leave
    // pinch zoom independent and preserve the reader's place in older history.
    const visual = window.visualViewport;
    function resize() {
      if (!visual || visual.scale !== 1) return;
      const height = Math.round(Math.min(innerHeight, visual.height));
      const timeline = get('timeline');
      const latest = timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop < 24;
      root.style.setProperty('--android-height', height + 'px');
      if (latest) timeline.scrollTop = timeline.scrollHeight;
      const input = document.activeElement;
      if (input && input.matches('input,textarea') && input !== message) {
        input.scrollIntoView({block:'nearest'});
      }
    }
    if (visual) visual.addEventListener('resize', resize);
    resize();

    // A LAN connection is optional. Only the button may trigger an Android prompt.
    const join = get('join-dialog'), preferences = get('settings-dialog');
    const privacy = get('settings-panel-privacy');
    const tor = get('tor-enabled'), relay = get('relay-only');
    const lan = document.createElement('div');
    lan.id = 'android-local-network';
    lan.hidden = true;
    const hint = document.createElement('p');
    hint.className = 'field-hint';
    hint.setAttribute('role','status');
    const allow = document.createElement('button');
    allow.type = 'button';
    allow.className = 'secondary';
    lan.append(hint, allow);
    let revision = 0;
    async function localNetwork(request = false) {
      const current = ++revision;
      const inSettings = preferences.open && !privacy.hidden;
      if ((!join.open && !inSettings) || !unlocked || !settings || settings.tor_enabled ||
          settings.relay_only || (inSettings && (tor.checked || relay.checked))) {
        lan.hidden = true;
        return;
      }
      if (request) allow.disabled = true;
      else lan.hidden = true;
      let granted;
      try {
        granted = await window.__TAURI__.core.invoke('local_network_access', {request});
      } catch {
        if (!request) return;
        granted = false;
      }
      if (current !== revision) return;
      allow.disabled = false;
      lan.hidden = granted !== false;
      if (lan.hidden) return;
      hint.textContent = request
        ? uiCopy('You can enable local network access in Android settings for Ochat.',
          'Vous pouvez autoriser le réseau local dans les réglages Android d’Ochat.')
        : uiCopy('Allow direct connections to other devices on the same Wi-Fi.',
          'Autorisez les connexions directes aux appareils sur le même Wi-Fi.');
      allow.textContent = uiCopy('Allow local network access', 'Autoriser le réseau local');
      if (join.open) join.querySelector('.form-error').before(lan);
      else relay.closest('.connection-route-settings').append(lan);
    }
    allow.addEventListener('click', () => localNetwork(true));
    const refreshNetwork = () => localNetwork();
    const networkObserver = new MutationObserver(refreshNetwork);
    for (const dialog of [join, preferences]) networkObserver.observe(dialog, {attributes:true, attributeFilter:['open']});
    networkObserver.observe(privacy, {attributes:true, attributeFilter:['hidden']});
    for (const input of [tor, relay]) input.addEventListener('change', refreshNetwork);
    window.addEventListener('ochat-language', refreshNetwork);

    // Use a single history entry whenever Back has an in-app destination.
    // Keep room IDs, drafts and login data out of WebView history entirely.
    let stack = [...document.querySelectorAll('dialog[open]')], returning = false;
    const auth = get('auth-dialog');
    const panels = () => stack.filter(dialog => dialog.open && dialog.isConnected &&
      dialog !== auth && (dialog.id !== 'navigation-dialog' || dialog.matches(':modal')));
    const inChat = () => document.body.dataset.homeOpen === 'false';
    function syncBack() {
      if (returning) return;
      const needed = auth.open ? !get('auth-back').hidden : panels().length > 0 || inChat();
      const pushed = history.state && history.state.ochatBack;
      if (needed && !pushed) history.pushState({ochatBack:true}, '');
      else if (!needed && pushed) {
        returning = true;
        history.back();
      }
    }
    new MutationObserver(changes => {
      for (const {target} of changes) {
        if (!(target instanceof HTMLDialogElement)) continue;
        stack = stack.filter(dialog => dialog !== target && dialog.isConnected);
        if (target.open) stack.push(target);
      }
      syncBack();
    }).observe(document.body, {subtree:true, attributes:true, attributeFilter:['open','data-home-open','data-mode']});
    window.addEventListener('popstate', () => {
      if (returning) returning = false;
      else if (auth.open) get('auth-back').click();
      else {
        const dialog = panels().at(-1);
        if (dialog) {
          // Respect dialogs which veto cancellation, e.g. first recovery key.
          if (dialog.dispatchEvent(new Event('cancel', {cancelable:true}))) dialog.close();
        } else if (inChat()) get('friends-button').click();
      }
      syncBack();
    });
    syncBack();
  });
})();
