// Read-only smoke test of the installed debug APK. Does not launch, close or reset it.
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');

const app = 'app.ochat.mobile.debug';
const entry = /^https:\/\/tauri\.localhost\/(?:index\.html)?$/;

function device(serial) {
  if (!/^emulator-\d+$/.test(serial)) throw Error('Specify an emulator serial, e.g. emulator-5554.');
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
    (process.platform === 'win32' && path.join(process.env.LOCALAPPDATA, 'Android/Sdk'));
  const adb = sdk ? path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : 'adb';
  return (...args) => execFileSync(adb, ['-s',serial,...args], {
    encoding:'utf8', windowsHide:true, timeout:10000, stdio:['ignore','pipe','pipe']
  }).trim();
}

async function findPage(port) {
  for (let attempt=0;attempt<30;attempt++) {
    const response = await fetch('http://127.0.0.1:'+port+'/json/list', {
      redirect:'error', signal:AbortSignal.timeout(3000)
    }).catch(()=>null);
    if (response?.ok) {
      const pages = await response.json();
      const page = pages.find(p=>p.type==='page' && entry.test(p.url));
      if (page && /^[a-zA-Z0-9._-]+$/.test(page.id)) return page.id;
      if (pages.some(p=>/^https:\/\/tauri\.localhost\/android-webview\.html/.test(p.url))) {
        throw Error('Ochat requires a newer Android System WebView.');
      }
    }
    await delay(250);
  }
  throw Error('The local Ochat page was not found in the debug WebView.');
}

function evaluator(socket) {
  let nextId = 0;
  return (fn, timeout=20000) => new Promise((resolve,reject) => {
    const id = ++nextId;
    const source = typeof fn === 'function' ? '('+fn.toString()+')()' : fn;
    // Recheck after attaching in case the document has navigated.
    const expression = '(() => { if (!'+entry+'.test(location.href)) throw Error(); return ('+source+'); })()';
    const timer = setTimeout(()=>finish('WebView evaluation timed out.'), timeout);
    function finish(error,value) {
      clearTimeout(timer);
      socket.removeEventListener('close', closed);
      socket.removeEventListener('message', received);
      if (error) reject(Error(error));
      else resolve(value);
    }
    function closed() { finish('The WebView connection closed unexpectedly.'); }
    function received(event) {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      // Avoid outputting WebView exception descriptions or application data.
      if (message.error || message.result?.exceptionDetails) return finish('WebView evaluation failed.');
      finish(null, message.result.result.value);
    }
    if (socket.readyState !== WebSocket.OPEN) return closed();
    socket.addEventListener('close',closed);
    socket.addEventListener('message',received);
    socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
  });
}

async function withWebView(serial, run) {
  const adb = device(serial);
  const pid = adb('shell','pidof',app);
  if (!/^\d+$/.test(pid)) throw Error('Start the debug Ochat APK on the selected emulator.');
  const port = adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);
  if (!/^\d+$/.test(port)) throw Error('ADB could not allocate a local port.');
  let socket;
  try {
    const id = await findPage(port);
    // Never connect to a host supplied by a DevTools target.
    socket = new WebSocket('ws://127.0.0.1:'+port+'/devtools/page/'+id);
    await new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>reject(Error('WebView connection timed out.')),10000);
      socket.onopen = () => {clearTimeout(timer);resolve();};
      socket.onerror = () => {clearTimeout(timer);reject(Error('WebView connection failed.'));};
    });
    return await run({evaluate:evaluator(socket)});
  } finally {
    socket?.close();
    adb('forward','--remove','tcp:'+port);
  }
}

async function checkAccount(evaluate) {
  for (let attempt=0;attempt<40;attempt++) {
    const state = await evaluate(async () => {
      if (document.readyState !== 'complete' || !window.OchatAndroid || !window.__TAURI__?.core?.invoke) return;
      const dialog = document.querySelector('#auth-dialog[open]');
      if (!dialog?.getClientRects().length) return;
      const exists = await window.__TAURI__.core.invoke('account_status');
      const mode = exists ? 'unlock' : 'create';
      const form = dialog.querySelector(exists ? '#unlock-form' : '#create-account-form');
      return typeof exists === 'boolean' && dialog.dataset.mode === mode && form?.getClientRects().length
        ? mode : 'mismatch';
    });
    if (state==='create' || state==='unlock') return state;
    if (state==='mismatch') throw Error('The account form does not match the native account status.');
    await delay(250);
  }
  throw Error('The Android account screen is not open or not ready.');
}

module.exports = {withWebView,checkAccount};
if (require.main === module) {
  withWebView(process.argv[2], ({evaluate})=>checkAccount(evaluate))
    .then(mode=>console.log('Android account screen ready ('+mode+'). Native account_status passed.'))
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
