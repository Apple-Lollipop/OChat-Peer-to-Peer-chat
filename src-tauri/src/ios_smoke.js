// Injected only into a disposable CI simulator. Write stage names, never
// messages, invitations, recovery keys or error payloads, to the host.
window.addEventListener('load', async () => {
  const invoke = window.__TAURI__.core.invoke;
  const stage = name => invoke('ios_smoke', {stage:name});
  const check = value => { if (!value) throw new Error('iOS simulator check failed'); };
  const password = 'Disposable simulator 2026!';
  await stage('boot');
  const existing = await invoke('account_status');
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
    await stage('peer');
    await stage('exchange');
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
  await stage(existing?'restored':'created');
}, {once:true});
