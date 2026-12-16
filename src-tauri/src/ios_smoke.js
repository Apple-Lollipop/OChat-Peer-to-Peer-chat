// Injected only into a disposable CI simulator. Write stage names, never
// messages, invitations, recovery keys or error payloads, to the host.
window.addEventListener('load', () => {
  runSimulatorChecks().catch(() => window.__TAURI__.core.invoke('ios_smoke',{stage:'failure'}));
}, {once:true});

async function runSimulatorChecks() {
  const invoke = window.__TAURI__.core.invoke;
  const stage = name => invoke('ios_smoke', {stage:name});
  const check = value => { if (!value) throw new Error('iOS simulator check failed'); };
  const until = async predicate => {
    for (let i=0; i<150; i++) {
      if (predicate()) return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    check(false);
  };
  const password = 'Disposable simulator 2026!';
  await stage('boot');
  const existing = await invoke('account_status');
  // A full document reload must reuse the unlocked native account. On a
  // separate app launch there is no native session and a password is required.
  const live = existing && await invoke('snapshot').catch(()=>null);
  if (live) {
    await stage('web-resume');
    await until(()=>!document.getElementById('lock-button').disabled);
    check(!document.getElementById('auth-dialog').open);
    check(document.getElementById('profile-name').textContent===live.name);
    const resumed = await invoke('resume_mobile_session');
    check(resumed.account.snapshot.id===live.id && !resumed.account.recovery_key && !resumed.screen);
    await stage('web-lock');
    await window.lockAccount();
    check(document.getElementById('auth-dialog').open && !(await invoke('resume_mobile_session')));
    await stage('created');
    return;
  }
  const mode = existing ? 'unlock' : 'create';
  for(let i=0;i<100 && !document.querySelector('#auth-dialog[open][data-mode="'+mode+'"]');i++){
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  check(window.OchatMobile?.ios && document.querySelector('#auth-dialog[open][data-mode="'+mode+'"]'));
  if (!existing) {
    await stage('account');
    const reply = await invoke('create_account',{name:'Simulator phone',password});
    check(reply.recovery_key && reply.snapshot.id);
    await invoke('lock_account');
    await stage('unlock');
    let rejected = false;
    try { await invoke('unlock_account',{password:'deliberately wrong'}); }
    catch { rejected = true; }
    check(rejected);
    const opened = await invoke('unlock_account',{password});
    check(opened.snapshot.id === reply.snapshot.id);
    await window.completeAccount(opened);
    await stage('peer');
    await stage('exchange');
    const dialog = document.getElementById('call-dialog');
    const answer = document.getElementById('accept-call');
    const decline = document.getElementById('decline-call');
    const ringing = () => dialog.open && answer.getClientRects().length && decline.getClientRects().length;
    const ring = async () => {
      await stage('ring');
      await stage('ring-sent');
      // Observe the native peer separately from WebKit. Do not select or
      // refresh the room here. That would hide ordering bugs at first join.
      for (let i=0; i<150; i++) {
        const rooms = await invoke('room_snapshots');
        if (rooms.some(s=>s.call?.status==='incoming')) {
          await stage('ring-received');
          await until(ringing);
          await stage('ring-visible');
          return;
        }
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      check(false);
    };
    await stage('incoming');
    await ring();
    check(!(await invoke('snapshot')).voice);
    await stage('cancelling');
    await stage('cancel');
    await stage('cancel-received');
    await until(()=>!dialog.open);
    await stage('cancelled');
    await ring();
    await stage('answer');
    // The test runner denies microphone access before launching. The
    // incoming call must remain dismissible, without transmitting audio.
    answer.click();
    await until(()=>/micro/i.test(document.getElementById('call-error').textContent));
    check(!(await invoke('snapshot')).voice && dialog.open);
    await stage('denied');
    decline.click();
    await until(()=>!dialog.open);
    await stage('declined');
  } else {
    await stage('unlock');
    await invoke('unlock_account',{password});
  }
  await stage('history');
  const snapshot = await invoke('snapshot');
  const rooms = await invoke('list_rooms');
  check(rooms.length === 1);
  const history = await invoke('history',{room:rooms[0].id,channel:null});
  const messages = history.map(item=>item.event).filter(event=>event.type==='message');
  check(messages.length===2);
  check(messages.some(event=>event.peer===snapshot.id && event.text==='Bonjour 👋'));
  check(messages.some(event=>event.peer!==snapshot.id && event.text==='Réponse 🐈'));
  if (existing) {
    // Keep the first-launch vault and its restoration check unchanged. Only
    // this disposable second session creates a group, with no other members.
    await stage('group');
    await invoke('create_room',{name:'Simulator group',direct:false});
    const group = await invoke('snapshot');
    const room = group.room?.id;
    check(room && room!==rooms[0].id && group.id===snapshot.id);
    const channels = await invoke('list_channels',{room});
    const voice = channels.find(c=>c.kind==='voice');
    const text = channels.find(c=>c.kind==='text');
    check(voice && text);
    await invoke('select_text_channel',{room,channel:text.id});
    const denied = async (command,args) => {
      try { await invoke(command,args); }
      catch (error) {
        const message = String(error);
        check(/micro/i.test(message) && /settings|réglages/i.test(message));
        return;
      }
      check(false);
    };
    await stage('group-call');
    await denied('join_voice_channel',{room,channel:voice.id,muted:false});
    check(!(await invoke('snapshot')).voice);
    await stage('voice-message');
    await denied('start_voice_message',{room,channel:text.id});
    await stage('audio-idle');
    const current = await invoke('snapshot');
    check(current.id===snapshot.id && current.room.id===room && current.text_channel===text.id);
    const restored = await invoke('history',{room:rooms[0].id,channel:null});
    check(restored.filter(item=>item.event.type==='message').length===2);
    // Exercise both changes of transport through the same account and vault.
    await stage('tor-config');
    const settings = await invoke('get_settings');
    check(!settings.tor_enabled);
    check(await invoke('save_settings',{settings:{...settings,tor_enabled:true,relay_only:false},webhook:null}));
    await stage('tor-unlock');
    const torAccount = await invoke('unlock_account',{password});
    check(torAccount.snapshot.id===snapshot.id && torAccount.settings.tor_enabled);
    const route = await invoke('network_privacy_status');
    check(route.enabled && (await invoke('privacy_dashboard')).tor_enabled);
    let refused = false;
    try { await invoke('open_link',{url:'https://example.com/',torBrowserConfirmed:false}); }
    catch { refused=true; }
    check(refused);
    await stage('tor-active');
    await stage('tor-stop');
    check(await invoke('save_settings',{settings,webhook:null}));
    await stage('tor-closed');
    const plain = await invoke('unlock_account',{password});
    check(plain.snapshot.id===snapshot.id && !plain.settings.tor_enabled);
    check(!(await invoke('network_privacy_status')).enabled);
    const saved = await invoke('history',{room:rooms[0].id,channel:null});
    check(saved.filter(item=>item.event.type==='message').length===2);
  }
  if (existing) await stage('restored');
  else {
    await stage('web-reload');
    location.reload();
  }
}
