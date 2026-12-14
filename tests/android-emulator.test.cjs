// Fake the ADB and DevTools boundaries. These tests never access a device or a profile.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const child = require('node:child_process');

function fixture(t) {
  const calls = [];
  t.mock.method(child,'execFileSync',(_file,args)=>{
    calls.push(args);
    if (args[2] === 'shell') return '42';
    if (args[3] === 'tcp:0') return '4242';
    return '';
  });
  const state = {
    calls, href:'https://tauri.localhost/', exists:false, mode:'create', commands:[], closed:false
  };
  const form = {
    getClientRects:()=>[{}],
    get value() { throw Error('A field value was read'); }
  };
  const dialog = {
    getClientRects:()=>[{}], dataset:state,
    querySelector:selector=>selector===(state.exists?'#unlock-form':'#create-account-form') ? form : null
  };
  const document = { readyState:'complete', querySelector:selector=>selector==='#auth-dialog[open]' ? dialog : null };
  const invoke = async command=>{ state.commands.push(command);return state.exists; };
  const window = {OchatAndroid:{},__TAURI__:{core:{invoke}}};
  t.mock.method(global,'fetch',async url=>{
    assert.equal(url,'http://127.0.0.1:4242/json/list');
    return {ok:true,json:async()=>[
      {type:'page',url:'https://tauri.localhost.evil.example/',id:'invalid'},
      {type:'page',url:state.href,id:'Ochat',webSocketDebuggerUrl:'ws://example.org/'}
    ]};
  });
  const old = global.WebSocket;
  t.after(()=>{ global.WebSocket = old; });
  global.WebSocket = class extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor(url) {
      super();
      assert.equal(url,'ws://127.0.0.1:4242/devtools/page/Ochat');
      queueMicrotask(()=>this.onopen());
    }
    async send(payload) {
      const {id,method,params} = JSON.parse(payload);
      assert.equal(method,'Runtime.evaluate');
      let result;
      try {
        const value = await vm.runInNewContext(params.expression, {location:state,document,window});
        result={result:{value}};
      } catch {
        result={exceptionDetails:{text:'private data'}};
      }
      this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({id,result})}));
    }
    close() { state.closed=true; }
  };
  delete require.cache[require.resolve('../scripts/qa/android-emulator.cjs')];
  return Object.assign(state,require('../scripts/qa/android-emulator.cjs'));
}

test('only an explicitly selected emulator can be checked',async t=>{
  const state = fixture(t);
  for (const serial of [undefined, 'device', 'emulator-5554 -d']) {
    await assert.rejects(state.withWebView(serial,()=>{}), /emulator serial/);
  }
  assert.equal(state.calls.length,0);
});

test('checks creation and unlock forms with only the native account_status command',async t=>{
  const s = fixture(t);
  await s.withWebView('emulator-5554',async ({evaluate})=>{
    assert.equal(await s.checkAccount(evaluate),'create');
    s.exists=true;
    s.mode='unlock';
    assert.equal(await s.checkAccount(evaluate),'unlock');
    s.mode='create';
    await assert.rejects(s.checkAccount(evaluate),/does not match/);
  });
  assert.deepEqual(s.commands,['account_status','account_status','account_status']);
  assert.equal(s.closed,true);
  assert.deepEqual(s.calls,[
    ['-s','emulator-5554','shell','pidof','app.ochat.mobile.debug'],
    ['-s','emulator-5554','forward','tcp:0','localabstract:webview_devtools_remote_42'],
    ['-s','emulator-5554','forward','--remove','tcp:4242']
  ]);
});

test('navigation to an untrusted origin stops the check and removes the tunnel',async t=>{
  const s = fixture(t);
  await assert.rejects(s.withWebView('emulator-5554',({evaluate})=>{
    s.href='https://tauri.localhost:9443/';
    return s.checkAccount(evaluate);
  }),{message:'WebView evaluation failed.'});
  assert.deepEqual(s.commands,[]);
  assert.equal(s.closed,true);
  assert.equal(s.calls.at(-1)[3],'--remove');
});

test('an obsolete WebView reports an actionable error and releases its port',async t=>{
  const s = fixture(t);
  s.href='https://tauri.localhost/android-webview.html#fr';
  await assert.rejects(s.withWebView('emulator-5554',()=>assert.fail()),/newer Android System WebView/);
  assert.equal(s.calls.at(-1)[3],'--remove');
});
