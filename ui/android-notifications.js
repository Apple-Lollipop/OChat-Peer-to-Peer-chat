// The system permission and the optional connection service have immediate
// effects. The normal notification preferences still use Settings → Save.
(() => {
  if (!window.OchatAndroid) return;
  document.addEventListener('DOMContentLoaded', () => {
    const get = id => document.getElementById(id);
    const dialog = get('settings-dialog');
    const panel = get('settings-panel-notifications');
    const test = get('test-notification');
    const scope = get('desktop-notifications').closest('label');
    const heading = scope.closest('.preference-group').querySelector('h3');
    const privacy = get('hide-notification-identity').closest('label').nextElementSibling;
    const sound = get('message-sound').closest('label');
    // Keep the existing fields for account compatibility, but hide audio
    // previews that rely on the desktop mixer.
    get('sound-volume').closest('.preference-group').hidden = true;
    test.before(sound, get('ringtone').closest('label'));

    function control(id, tag = 'button') {
      const e = document.createElement(tag);
      e.id = id;
      if (tag === 'button') {
        e.type = 'button';
        e.className = 'secondary full';
        e.dataset.settingsIndependent = 'true';
      } else {
        e.className = 'field-hint';
      }
      return e;
    }

    const status = control('android-notification-status', 'p');
    status.setAttribute('role', 'status');
    const allow = control('android-notification-access');
    const system = control('android-notification-settings');
    const connection = control('android-connection-service');
    const explanation = control('android-connection-explanation', 'p');
    test.before(status, allow, system);
    get('notification-test-status').after(explanation, connection);

    let response, operation = 0, pending = false;
    function render() {
      heading.textContent = uiCopy('Android notifications', 'Notifications Android');
      scope.querySelector('span').textContent = uiCopy('Show message and call notifications', 'Afficher les notifications de messages et d’appels');
      privacy.textContent = uiCopy(
        'Android may keep previews in notification history after Ochat is locked.',
        'Android peut conserver les aperçus dans l’historique des notifications après le verrouillage d’Ochat.'
      );
      sound.querySelector('span').textContent = uiCopy('Use the Android notification sound', 'Utiliser le son de notification Android');
      allow.textContent = uiCopy('Allow notifications', 'Autoriser les notifications');
      system.textContent = uiCopy('Open Android notification settings', 'Ouvrir les réglages de notification Android');
      explanation.textContent = uiCopy(
        'Keep this session connected while you use other apps. Android shows a persistent notification and may still pause the network. Locking Ochat stops the service.',
        'Gardez cette session connectée pendant l’utilisation d’autres applis. Android affiche une notification permanente et peut suspendre le réseau. Verrouiller Ochat arrête le service.'
      );
      connection.textContent = response?.active
        ? uiCopy('Stop background connection', 'Arrêter la connexion en arrière-plan')
        : uiCopy('Keep connected in the background', 'Rester connecté en arrière-plan');
      connection.setAttribute('aria-pressed', String(!!response?.active));
      allow.hidden = !!response?.allowed;
      allow.disabled = system.disabled = pending;
      test.disabled = pending || !response?.allowed || !response.messages;
      connection.disabled = pending || (!response?.active && (!response?.allowed || !response.connection));
      status.textContent = !response ? '' : !response.allowed
        ? uiCopy('Android notifications are off.', 'Les notifications Android sont désactivées.')
        : !response.messages || !response.silent || !response.connection
          ? uiCopy('Some categories are blocked in Android settings.', 'Certaines catégories sont bloquées dans les réglages Android.')
          : uiCopy('Android notifications are allowed.', 'Les notifications Android sont autorisées.');
    }

    async function update(action = 'status') {
      if (!unlocked || !dialog.open || panel.hidden) {
        ++operation;
        pending = false;
        response = null;
        return;
      }
      if (pending) return;
      const session = sessionGeneration, request = ++operation;
      pending = true;
      render();
      let next;
      try {
        next = action === 'service'
          ? await invoke('android_connection_service', {enabled: !response?.active})
          : await invoke('android_notification_status', {request: action === 'allow', openSettings: action === 'system'});
      } catch {
        // Keep the last known state if Android refused a foreground service.
      }
      if (request !== operation) return;
      pending = false;
      if (!unlocked || session !== sessionGeneration || !dialog.open || panel.hidden) return;
      if (next) response = next;
      render();
      if (!next) status.textContent = uiCopy(
        'Android could not complete this action. Check notification settings.',
        'Android n’a pas pu effectuer cette action. Vérifiez les réglages de notification.'
      );
    }

    allow.onclick = () => update('allow');
    system.onclick = () => update('system');
    connection.onclick = () => update('service');
    const refresh = () => update();
    const watch = new MutationObserver(refresh);
    watch.observe(dialog, {attributes:true, attributeFilter:['open']});
    watch.observe(panel, {attributes:true, attributeFilter:['hidden']});
    window.addEventListener('ochat-language', render);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    render();
  });
})();
