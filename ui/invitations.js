/* Codes stay plain text in the encrypted history. A local inspection can
   produce a card, but only an explicit user action can contact another peer. */
(() => {
  const $ = id => document.getElementById(id);
  const t = value => window.OchatI18n?.t(value) ?? value;
  Object.assign(window.OchatFR, {
    'Copy for older versions':'Copier pour les anciennes versions',
    'Copy a compatible code without the text channel destination':'Copier un code compatible sans destination de salon',
    'Compatible code copied.':'Code compatible copié.',
    'Checking invitation…':'Vérification de l’invitation…',
    'Unsupported or incomplete invitation':'Invitation non reconnue ou incomplète',
    'Invitation to join':'Invitation à rejoindre',
    'Invitation to join channel':'Invitation à rejoindre le salon',
    'Private conversation invitation':'Invitation à une conversation privée',
    'Join channel':'Rejoindre le salon',
    'Join group':'Rejoindre le groupe',
    'Join conversation':'Rejoindre la conversation',
    'Open':'Ouvrir',
    'Ignore':'Ignorer',
    'Invitation ignored':'Invitation ignorée',
    'Show invitation':'Afficher l’invitation',
    'Invitation expired':'Invitation expirée',
    'Expires':'Expire le',
    'No expiration date':'Sans date d’expiration',
    'Contact invitation':'Invitation de contact',
    'Add a friend':'Ajouter un ami',
    'Send a friend request?':'Envoyer une demande d’amitié ?',
    'Send request':'Envoyer la demande',
    'Incoming friend request':'Demande d’amitié reçue',
    'Request sent':'Demande envoyée',
    'Request saved for retry':'Demande enregistrée en attente de connexion',
    'Already friends':'Déjà amis',
    'Your contact ID':'Votre identifiant de contact',
    'Request declined':'Demande refusée',
    'Blocked contact':'Contact bloqué',
    'Join this conversation?':'Rejoindre cette conversation ?',
    'The issuer must be online. Only continue if you trust this invitation.':'La personne qui a créé l’invitation doit être en ligne. Continuez uniquement si cette invitation est fiable.',
    'This invitation is no longer available.':'Cette invitation n’est plus disponible.',
    'Could not join. Check that the issuer is online and the invitation is still valid.':'Connexion impossible. Vérifiez que la personne qui invite est en ligne et que l’invitation reste valide.',
    'The requested channel is unavailable. The default text channel is open.':'Le salon demandé est indisponible. Le salon textuel par défaut est ouvert.',
    'This code is too long for a message. Paste the complete code into Join or Add friend.':'Ce code dépasse la taille d’un message. Collez le code entier dans Rejoindre ou Ajouter un ami.',
    'The invitation is too long.':'L’invitation est trop longue.',
    'Keep your recovery key private. Never send it in a message.':'Gardez la clé de récupération secrète. Ne l’envoyez jamais dans un message.',
    '[Invitation]':'[Invitation]',
    '[Private key]':'[Clé privée]'
  });

  // Header routing only. The native decoder is authoritative for the payload.
  function kind(value) {
    if (!value.startsWith('ochat:')) return null;
    try {
      const header = atob(value.slice(6,10).replace(/-/g,'+').replace(/_/g,'/'));
      if (header.charCodeAt(0) !== 1) return null;
      return {c:'contact', r:'room', t:'room'}[header[1]] || null;
    } catch { return null; }
  }

  const prefix = /(?:ochat(?:[123]|-contact2|-invite)?):/;
  const recovery = /ochat-recovery1:/;
  function summary(value) {
    return value.replace(/ochat-recovery1:[A-Za-z0-9._=-]*/g,t('[Private key]'))
      .replace(/ochat(?:[123]|-contact2|-invite)?:[A-Za-z0-9_=-]*/g,t('[Invitation]'));
  }
  const inFlight = new Map();
  let active = 0, queued = false;
  function inspect(code) {
    if (!inFlight.has(code)) {
      const task = invoke('inspect_invitation',{code}).finally(() => {
        if (inFlight.get(code) === task) inFlight.delete(code);
      });
      inFlight.set(code,task);
    }
    return inFlight.get(code);
  }

  const span = (cls,value) => {
    const node = document.createElement('span');
    node.className = cls;
    node.textContent = value;
    return node;
  };
  function button(label, type, callback) {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = type;
    control.textContent = t(label);
    control.onclick = callback;
    return control;
  }
  function destination(info) {
    const room = allRooms().find(r => r.id === info.room);
    const channels = room ? channelContextFor(info.room)?.channels : null;
    const channel = channels?.find(c => c.kind === 'text' && c.id === info.channel);
    return {room, channel, name:room?.name || info.name, hint:channel?.name || info.channel_name};
  }
  async function openKnown(info) {
    const generation = sessionGeneration;
    if (selectedRoom !== info.room && !await selectRoom(info.room)) return;
    if (!unlocked || generation !== sessionGeneration || selectedRoom !== info.room) return;
    const channels = channelContextFor(info.room)?.channels || [];
    const text = channels.filter(c => c.kind === 'text');
    const target = text.find(c => c.id === info.channel);
    const selected = target || (info.channel && (text.find(c => c.name === 'general') || text[0]));
    if (selected && selected.id !== selectedChannel()) await selectTextChannel(selected.id);
    if (info.channel && !target && unlocked && generation === sessionGeneration && selectedRoom === info.room)
      toast(t('The requested channel is unavailable. The default text channel is open.'),'info');
  }
  function renderCard(card, info, code, generation) {
    let ignored = false, declined = false, busy = false, previous = '';
    const contact = info.kind === 'contact';
    const current = () => unlocked && generation === sessionGeneration && card.isConnected;
    const friend = () => friends.find(f => f.peer === info.peer);
    const expired = () => info.expires_at != null && Number(info.expires_at) <= Date.now();
    function run(fn) {
      if (busy || !current()) return;
      busy = true;
      for (const b of card.querySelectorAll('button')) b.disabled = true;
      Promise.resolve().then(() => current() && fn()).catch(error => {
        if (unlocked && generation === sessionGeneration) toast(error,'error');
      }).finally(() => {
        busy = false;
        if (current()) refreshCard(true);
      });
    }
    function refreshCard(force = false) {
      if (busy) return;
      const person = contact ? friend() : null;
      const local = contact ? null : destination(info);
      const status = person?.status;
      const name = contact ? peerDetails(info.peer,selectedRoom,'').name : local.name;
      const key = JSON.stringify([ignored,declined,status,person?.request_delivered,name,!!local?.room,
        local?.hint,expired(),document.documentElement.lang]);
      if (!force && previous === key) return;
      previous = key;
      card.replaceChildren();
      card.dataset.kind = info.kind;
      const controls = span('invitation-controls','');
      function add(label, callback, primary = false) {
        controls.append(button(label,primary ? 'primary' : 'secondary',callback));
      }
      function line(value,cls = 'invitation-detail') { card.append(span(cls,value)); }
      if (ignored) {
        line(t('Invitation ignored'));
        add('Show invitation',() => { ignored = false; refreshCard(); controlsFocus(); });
      } else if (contact) {
        const id = info.peer;
        const identity = id.slice(0,8) + '…' + id.slice(-8);
        line(t('Contact invitation'),'invitation-kicker');
        line(name || identity,'invitation-title');
        if (name) line(identity);
        if (id === state.id) line(t('Your contact ID'));
        else if (status === 'accepted') line(t('Already friends'));
        else if (status === 'outgoing') line(t(person.request_delivered === false ? 'Request saved for retry' : 'Request sent'));
        else if (status === 'incoming') {
          line(t('Incoming friend request'));
          for (const accept of [true,false]) add(accept ? 'Accept' : 'Decline',() => run(async () => {
            if (friend()?.status !== 'incoming') return;
            await invoke('respond_friend',{peer:id,accept});
            if (!current()) return;
            declined = !accept;
            await refreshFriends();
          }),accept);
        } else if (declined) line(t('Request declined'));
        else if (status === 'blocked') line(t('Blocked contact'));
        else {
          add('Add a friend',() => confirm(t('Send a friend request?'),(name ? name + '\n' : '') + id,
            t('Send request'),() => run(async () => {
              if (friend()) return;
              await invoke('send_friend_request',{identifier:code});
              if (current()) await refreshFriends();
            })),true);
          ignore();
        }
      } else {
        const {room,name:roomName,hint} = local;
        line(info.direct ? t('Private conversation invitation') : hint
          ? t('Invitation to join channel') + ' #' + hint : t('Invitation to join'),'invitation-kicker');
        line(roomName,'invitation-title');
        if (info.expires_at != null) {
          const until = new Date(info.expires_at);
          if (expired()) line(t('Invitation expired'),'invitation-expired');
          else if (Number.isFinite(until.getTime())) line(t('Expires') + ' ' + until.toLocaleString(document.documentElement.lang));
        } else line(t('No expiration date'));
        if (room) add('Open',() => run(async () => {
          card.closest('dialog')?.close();
          await openKnown(info);
        }),true);
        else if (!expired()) {
          const label = info.direct ? 'Join conversation' : hint ? 'Join channel' : 'Join group';
          add(label,() => confirm(t('Join this conversation?'),roomName + (hint ? ' · #' + hint : '') +
            '\n' + t('The issuer must be online. Only continue if you trust this invitation.'),t(label),() => run(async () => {
              if (expired()) { toast(t('Invitation expired'),'warning'); return; }
              card.closest('dialog')?.close();
              if (destination(info).room) return openKnown(info);
              try {
                const entered = await enterInvitation(false,code);
                if (entered && selectedRoom === info.room && info.channel && selectedChannel() !== info.channel)
                  toast(t('The requested channel is unavailable. The default text channel is open.'),'info');
              } catch {
                if (unlocked && generation === sessionGeneration) toast(t('Could not join. Check that the issuer is online and the invitation is still valid.'),'error');
              }
            })),true);
          ignore();
        }
      }
      if (controls.childElementCount) card.append(controls);
      function controlsFocus() { card.querySelector('button')?.focus({preventScroll:true}); }
      function ignore() {
        add('Ignore',() => { ignored = true; refreshCard(); controlsFocus(); });
      }
    }
    card._refreshInvitation = refreshCard;
    refreshCard();
    if (info.expires_at) scheduleExpiry(info.expires_at);
  }

  let expiryTimer, nextExpiry = Infinity;
  function scheduleExpiry(until) {
    if (until <= Date.now() || until >= nextExpiry) return;
    clearTimeout(expiryTimer);
    nextExpiry = until;
    expiryTimer = setTimeout(() => {
      nextExpiry = Infinity;
      refresh();
    },Math.min(until - Date.now() + 10, 2_147_483_647));
  }
  function refresh() {
    if (!active || queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const cards = document.querySelectorAll('.invitation-card');
      active = cards.length;
      for (const card of cards) {
        card._refreshInvitation?.();
        if (card._expires) scheduleExpiry(card._expires);
      }
    });
  }
  function reset() {
    inFlight.clear();
    clearTimeout(expiryTimer);
    nextExpiry = Infinity;
    active = 0;
  }
  function append(parent, text, plain) {
    text = text.replace(/ochat-recovery1:[A-Za-z0-9._=-]*/g,t('[Private key]'));
    let pos = 0;
    for (const match of text.matchAll(/(?:^|[\s([{"'«>])((?:ochat(?:[123]|-contact2|-invite)?):[A-Za-z0-9_-]+)(?=$|[\s.,!?;:)\]}"'»<])/gu)) {
      const code = match[1], start = match.index + match[0].length - code.length;
      plain(text.slice(pos,start));
      pos = start + code.length;
      const card = span('invitation-card',t('Checking invitation…'));
      card.setAttribute('translate','no');
      card.setAttribute('role','group');
      parent.append(card);
      const generation = sessionGeneration;
      // The rich-text renderer attaches nested nodes to their spoiler after
      // invoking the plain-text callback. Wait until ancestry is complete.
      queueMicrotask(async () => {
        if (!unlocked || generation !== sessionGeneration) return;
        if (card.closest('code,pre,.spoiler-content')) {
          card.replaceWith(document.createTextNode(code));
          return;
        }
        if (code.startsWith('ochat:') && !kind(code)) {
          card.textContent = t('Unsupported or incomplete invitation');
          return;
        }
        try {
          const info = await inspect(code);
          if (unlocked && generation === sessionGeneration) {
            active++;
            card._expires = info.expires_at;
            renderCard(card,info,code,generation);
          }
        } catch {
          if (unlocked && generation === sessionGeneration) card.textContent = t('Unsupported or incomplete invitation');
        }
      });
    }
    plain(text.slice(pos));
  }

  // Match a locally issued ticket to its row. Never use these bytes to
  // validate a received invitation or decide whether to admit a member.
  function issuedTicketId(code) {
    try {
      const current=code.startsWith('ochat:');
      if ((!current&&!code.startsWith('ochat-invite:'))||code.length>32000) return null;
      const encoded=code.slice(code.indexOf(':')+1).replace(/-/g,'+').replace(/_/g,'/');
      const bytes=Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0));
      if (current&&(bytes[0]!==1||bytes[1]!==116)) return null;
      const offset=current?3+(bytes[2]?16+bytes[2]:0):0;
      const ticket=JSON.parse(new TextDecoder().decode(bytes.subarray(offset)));
      return typeof ticket.id==='string' ? ticket.id : null;
    } catch { return null; }
  }
  function copyButton(anchor, getCode, contact = false) {
    if (!anchor) return;
    const control = button('Copy for older versions','text-button invitation-compatible',() => action(control,async () => {
      const generation = sessionGeneration;
      const code = await getCode();
      if (!code || !unlocked || generation !== sessionGeneration) return;
      await invoke('copy_legacy_invitation',{code});
      if (unlocked && generation === sessionGeneration) toast(t('Compatible code copied.'),'success');
    }));
    control.id = anchor.id + '-legacy';
    if (!contact) control.title = 'Copy a compatible code without the text channel destination';
    anchor.after(control);
    const sync = () => { control.disabled = anchor.disabled || !!control.dataset.busy; };
    const observer=new MutationObserver(sync);
    observer.observe(anchor,{attributes:true,attributeFilter:['disabled']});
    observer.observe(control,{attributes:true,attributeFilter:['data-busy']});
    sync();
  }
  const encoder = new TextEncoder();
  function guard(field,value,event,message) {
    let error = '';
    if (message && recovery.test(value)) error = 'Keep your recovery key private. Never send it in a message.';
    else if (prefix.test(value) && encoder.encode(value).length > (message ? 8000 : 32000))
      error = message ? 'This code is too long for a message. Paste the complete code into Join or Add friend.' : 'The invitation is too long.';
    if (!error) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    field.focus();
    toast(t(error),'warning');
  }
  for (const id of ['message','thread-message','edit-message-text','invitation-input','friend-contact-id']) {
    const field = $(id);
    if (!field) continue;
    const message = !['invitation-input','friend-contact-id'].includes(id);
    if (!message) field.maxLength = 32000;
    field.addEventListener('paste',event => {
      const text = event.clipboardData?.getData('text/plain');
      if (text) guard(field,field.value.slice(0,field.selectionStart) + text + field.value.slice(field.selectionEnd),event,message);
    },true);
    field.form?.addEventListener('submit',event => guard(field,field.value,event,message),true);
  }
  copyButton($('copy-invite'),() => $('invitation-output').value);
  copyButton($('copy-controlled-invite'),() => $('controlled-invitation-output').value);
  copyButton($('copy-contact-id'),() => invoke('contact_id'),true);
  window.addEventListener('ochat-language',refresh);
  window.OchatInvitations = {kind,summary,append,refresh,reset,issuedTicketId};
})();
