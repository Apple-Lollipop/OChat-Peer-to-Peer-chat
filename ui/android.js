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
  window.OchatAndroid = {};
  const viewport = document.querySelector('meta[name=viewport]');
  viewport.content += ',interactive-widget=resizes-content';

  document.addEventListener('DOMContentLoaded', () => {
    const get = id => document.getElementById(id);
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
        : uiCopy('Calls continue when you switch apps. Mute the microphone or use Hang up in the Android notification to stop transmitting.',
            'L’appel continue quand vous changez d’appli. Coupez le micro ou touchez Raccrocher dans la notification Android pour arrêter de transmettre.');
    }
    audioCopy();
    window.addEventListener('ochat-language', audioCopy);
    voiceMode.addEventListener('change', audioCopy);
    get('settings-dialog').addEventListener('toggle', audioCopy);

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
  });
})();
