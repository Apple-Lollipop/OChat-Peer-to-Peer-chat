/* Only status crosses back from the encrypted vault; stored webhook tokens stay native. */
(() => {
  let api, url, enabled, status, save, test, remove, configured = false, loaded = false, epoch = 0, busy = false, savedEnabled = false, loading = null;
  let prompt, cancelRemoval, confirmRemoval;
  const text=(en,fr)=>document.documentElement.lang==='fr'?fr:en;
  const waitMessage=()=>text('Wait for the current webhook action, then save settings again.','Attendez la fin de l’action Discord avant d’enregistrer à nouveau.');
  const savedMessage=()=>text('Webhook settings saved.','Réglages du webhook enregistrés.');
  const make = (tag, text, className) => {
    const value = document.createElement(tag);
    if (text) value.textContent = text;
    if (className) value.className = className;
    return value;
  };
  function valid(generation, requestEpoch) {
    const context = api.context();
    return context.unlocked && context.generation === generation && epoch === requestEpoch;
  }
  function controls() {
    url.disabled = enabled.disabled = save.disabled = !loaded || busy;
    test.disabled = !loaded || busy || !configured || !!url.value.trim();
    remove.disabled = !loaded || busy || !configured;
    url.placeholder = configured ? text('Webhook saved securely — paste to replace','Webhook enregistré. Collez une autre URL pour le remplacer.') : 'https://discord.com/api/webhooks/…';
    if(busy||!loaded||!configured)showRemoval(false);
  }
  function changed() { return loaded && (!!url.value.trim() || enabled.checked !== savedEnabled); }
  function refreshDirty() { document.getElementById('settings-dialog').dispatchEvent(new Event('change', { bubbles: true })); }
  function fill() {
    if (window.OchatAndroid) return;
    const request = load(); loading = request;
    return request.finally(() => { if (loading === request) loading = null; });
  }
  async function load() {
    const generation = api.context().generation, requestEpoch = ++epoch;
    url.value = ''; url.type = 'password'; loaded = false; busy = false; controls(); status.textContent = text('Loading webhook settings…','Chargement des réglages du webhook…');
    try {
      const result = await api.invoke('discord_webhook_status');
      if (!valid(generation, requestEpoch)) return;
      configured = !!result.configured; enabled.checked = savedEnabled = !!result.enabled;
      loaded = true; status.textContent = configured ? text('A webhook is saved on this account.','Un webhook est enregistré pour ce compte.') : text('No Discord webhook configured.','Aucun webhook Discord configuré.');
    } catch (_) { if (valid(generation, requestEpoch)) status.textContent = text('Could not load webhook settings. Close Settings and try again.','Chargement du webhook impossible. Fermez les réglages et réessayez.'); }
    finally { if (valid(generation, requestEpoch)) controls(); }
  }
  async function perform(kind, propagate = false, announce = true) {
    if (!api.context().unlocked || !loaded || busy) {
      if (propagate) throw Error(waitMessage());
      return;
    }
    if (kind === 'test' && url.value.trim()) { status.textContent = text('Save the new webhook before testing.','Enregistrez le nouveau webhook avant le test.'); return; }
    const generation = api.context().generation, requestEpoch = epoch;
    busy = true; controls(); status.textContent = kind === 'test' ? text('Sending test announcement…','Envoi de l’annonce de test…') : text('Saving webhook…','Enregistrement du webhook…');
    try {
      if (kind === 'test') {
        await api.invoke('notify_discord_online', { test: true });
        if (valid(generation, requestEpoch)) status.textContent = text('Test announcement sent to Discord.','Annonce de test envoyée à Discord.');
      } else {
        const result = await api.invoke('save_discord_webhook', {
          enabled: kind === 'remove' ? false : enabled.checked,
          url: kind === 'remove' ? '' : url.value.trim() || null
        });
        if (!valid(generation, requestEpoch)) return;
        configured = !!result.configured; enabled.checked = savedEnabled = !!result.enabled; url.value = '';
        status.textContent = kind === 'remove' ? text('Webhook removed.','Webhook supprimé.') : savedMessage();
        refreshDirty();
        if (result.enabled && announce) accountOpened();
      }
    } catch (error) {
      // Native errors are deliberately sanitized and never include the webhook URL.
      if(valid(generation,requestEpoch)){
        status.textContent=/rate limit/i.test(String(error))
          ?text('Discord rate limit reached. Wait before testing again.','Limite de Discord atteinte. Patientez avant de réessayer.')
          :text('Discord action failed. Check the webhook and try again.','Échec de l’action Discord. Vérifiez le webhook et réessayez.');
      }
      if (propagate) throw error;
    } finally {
      if (valid(generation, requestEpoch)) { busy = false; controls(); }
    }
  }
  async function savePending() {
    if (loading) await loading;
    if (busy) throw Error(waitMessage());
    if (changed()) await perform('save', true, false);
  }
  async function saveWithSettings(submit){
    const generation=api.context().generation,requestEpoch=epoch;
    if(loading)await loading;
    if(!valid(generation,requestEpoch)||busy)throw Error(waitMessage());
    if(!changed())return submit(null);
    const next={enabled:enabled.checked,url:url.value.trim()||null};
    busy=true;controls();
    try{
      const reconnect=await submit(next);
      if(valid(generation,requestEpoch)){
        configured=configured||!!next.url;
        savedEnabled=enabled.checked=next.enabled;
        url.value='';status.textContent=savedMessage();refreshDirty();
      }
      return reconnect;
    }finally{
      if(valid(generation,requestEpoch)){busy=false;controls();}
    }
  }
  function showRemoval(open){
    prompt.hidden=!open;remove.setAttribute('aria-expanded',String(open));
    if(!open)return;
    prompt.firstChild.textContent=text('Remove the saved webhook immediately? Cancel in Settings will not restore it.','Supprimer immédiatement le webhook enregistré ? Annuler dans les réglages ne le rétablira pas.');
    cancelRemoval.textContent=text('Keep webhook','Conserver le webhook');
    confirmRemoval.textContent=text('Remove now','Supprimer maintenant');
    cancelRemoval.focus();
  }
  async function accountOpened() {
    if (window.OchatAndroid || !api.context().unlocked) return;
    try { await api.invoke('notify_discord_online', { test: false }); }
    catch (_) { /* An external service must never interrupt account unlock or chat. */ }
  }
  function clear() {
    epoch++; url.value = ''; url.type = 'password'; enabled.checked = false;
    loaded = configured = busy = savedEnabled = false; loading = null; status.textContent = ''; controls();
  }
  window.OchatDiscordWebhook = {
    init(callbacks) {
      api = callbacks;
      const section = make('section', '', 'discord-webhook-settings'); section.id = 'discord-webhook-settings'; section.dataset.settingsIndependent = '';
      section.append(make('h3', 'Discord online announcement'));
      const label = make('label', '', 'checkbox-row');
      enabled = make('input'); enabled.id = 'discord-webhook-enabled'; enabled.type = 'checkbox';
      label.append(enabled, make('span', 'Announce when I open Ochat'));
      const urlLabel = make('label', 'Discord webhook URL'); urlLabel.htmlFor = 'discord-webhook-url';
      url = make('input'); url.id = 'discord-webhook-url'; url.type = 'password'; url.maxLength = 512; url.autocomplete = 'off'; url.spellcheck = false; url.dataset.privatePassword = '';
      url.oninput = controls;
      save = make('button', 'Save webhook', 'secondary'); test = make('button', 'Send test', 'secondary'); remove = make('button', 'Remove', 'text-button danger');
      for (const [button, kind] of [[save, 'save'], [test, 'test'], [remove, 'remove']]) { button.type = 'button'; button.onclick = () => perform(kind); }
      const actions = make('div', '', 'webhook-actions'); actions.append(save, test, remove);
      prompt=make('div','','webhook-confirm');prompt.id='webhook-confirm';prompt.setAttribute('role','group');
      const warning=make('p','','field-hint');warning.id='webhook-confirm-title';prompt.setAttribute('aria-labelledby',warning.id);
      cancelRemoval=make('button','','secondary');confirmRemoval=make('button','','secondary danger');
      cancelRemoval.type=confirmRemoval.type='button';remove.setAttribute('aria-controls',prompt.id);
      remove.onclick=()=>showRemoval(true);
      cancelRemoval.onclick=()=>{showRemoval(false);remove.focus();};
      confirmRemoval.onclick=async()=>{const token=epoch;await perform('remove');if(token===epoch)(configured?remove:url).focus();};
      prompt.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancelRemoval.click();}};
      prompt.append(warning,cancelRemoval,confirmRemoval);
      status = make('p', '', 'field-hint'); status.id = 'discord-webhook-status'; status.setAttribute('role', 'status');
      section.append(label, urlLabel, url, make('p', 'Example: “Your name is online on Ochat”. Sent once per app launch after unlocking, except while Invisible. Your name and online activity are shared with Discord and the webhook channel. Uses Tor when enabled.', 'field-hint'), actions, status, make('p', 'Use Save below to save all settings, including this announcement. Save webhook saves just this section before a test. Leave the URL empty to keep your saved webhook. The URL stays encrypted and is never shared with peers.', 'field-hint'));
      actions.after(prompt);document.querySelector('[data-settings-panel="account"]').append(section);
      document.getElementById('settings-dialog').addEventListener('close', clear); controls();
    },
    accountOpened, fill, savePending, saveWithSettings, isDirty: changed, reset: clear
  };
})();
