const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
async function setup(t,check){
 const {Window}=await import('happy-dom');
 const w=new Window({settings:{enableJavaScriptEvaluation:true,suppressInsecureJavaScriptEnvironmentWarning:true}});
 t.after(()=>w.happyDOM.close());
 w.document.body.innerHTML='<section data-settings-panel="account"></section>';
 let context={unlocked:true,generation:1,settings:{}},calls=0,opened=[];
 w.eval(fs.readFileSync('ui/updates.js','utf8'));
 w.OchatUpdates.init({invoke:async command=>{if(command==='app_version')return '0.0.2';assert.equal(command,'check_for_updates');calls++;return check();},context:()=>context,openExternalLink:async url=>opened.push(url),toast:()=>{}});
 return {w,get:id=>w.document.getElementById(id),context,calls:()=>calls,opened};
}
const newer=()=>({available:true,current:'0.0.2',latest:'0.0.3',url:'https://evil.example'});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('a slow Tor startup allows one delayed retry and never repeats indefinitely',async t=>{
 const a=await setup(t,()=>{throw Error('Starting Tor');});
 const retries=[];
 const original=a.w.setTimeout.bind(a.w);
 a.w.setTimeout=(fn,ms,...args)=>ms===30000?retries.push(fn):original(fn,ms,...args);
 a.context.settings.tor_enabled=true;
 await a.w.OchatUpdates.accountOpened();
 assert.equal(a.calls(),1);assert.equal(retries.length,1);
 retries.shift()();await flush();
 assert.equal(a.calls(),2);assert.equal(retries.length,0);
 assert.equal(a.get('check-for-updates').disabled,false);
});
test('opting out during Tor startup cancels the queued check but leaves the manual action usable',async t=>{
 let n=0,retry;
 const a=await setup(t,()=>{if(!n++)throw Error('Starting Tor');return newer();});
 const original=a.w.setTimeout.bind(a.w);
 a.w.setTimeout=(fn,ms,...args)=>{if(ms!==30000)return original(fn,ms,...args);retry=fn;};
 a.context.settings.tor_enabled=true;
 await a.w.OchatUpdates.accountOpened();
 a.context.settings.automatic_update_checks=false;
 retry();await flush();
 assert.equal(a.calls(),1);
 a.get('check-for-updates').click();await flush();
 assert.equal(a.calls(),2);assert.equal(a.get('update-notice').open,true);
});
test('manual checks put the release dialog above Settings and keep Settings open when dismissed',async t=>{
 const a=await setup(t,newer);
 const settings=a.w.document.createElement('dialog');settings.id='settings-dialog';
 a.w.document.body.append(settings);settings.append(a.get('update-settings'));settings.showModal();
 a.get('check-for-updates').click();await flush();
 const prompt=a.get('update-notice');
 assert.equal(prompt.open,true);assert.equal(settings.open,true);
 assert.match(prompt.textContent,/0\.0\.3/);
 prompt.querySelector('.secondary').click();
 assert.equal(prompt.open,false);assert.equal(settings.open,true);assert.equal(a.opened.length,0);
 a.get('check-for-updates').click();await flush();
 assert.equal(prompt.open,true);assert.equal(a.calls(),2);
});
test('relocking permits a fresh automatic check and an opted-out account stays quiet',async t=>{
 const a=await setup(t,newer);
 await a.w.OchatUpdates.accountOpened();
 a.context.generation++;a.w.OchatUpdates.reset();
 a.context.settings.automatic_update_checks=false;await a.w.OchatUpdates.accountOpened();
 assert.equal(a.calls(),1);assert.equal(a.get('update-notice').open,false);
 a.context.generation++;a.w.OchatUpdates.reset();a.context.settings.automatic_update_checks=true;
 await a.w.OchatUpdates.accountOpened();assert.equal(a.calls(),2);assert.equal(a.get('update-notice').open,true);
});
test('a failed manual retry hides the previous release and re-enables the button',async t=>{
 let n=0;const a=await setup(t,()=>{if(n++)throw Error('GitHub rate limit reached.');return newer();});
 await a.w.OchatUpdates.accountOpened();
 const lastSuccess=a.get('update-checked-at'),stamp=lastSuccess.dateTime;
 assert.ok(stamp);
 a.get('update-notice').querySelector('.secondary').click();
 a.get('check-for-updates').click();await flush();
 assert.equal(a.get('update-notice').open,false);
 assert.equal(a.get('update-settings').querySelector('.text-button').hidden,true);
 assert.match(a.get('update-status').textContent,/limit reached/);
 assert.equal(a.get('check-for-updates').disabled,false);
 assert.equal(lastSuccess.hidden,false);
 assert.equal(lastSuccess.dateTime,stamp);
 a.w.OchatUpdates.reset();
 assert.equal(lastSuccess.hidden,true);
 assert.equal(lastSuccess.textContent,'');
});
test('new stable releases offer a choice once and open only the fixed GitHub page through the Tor-aware opener',async t=>{
 const a=await setup(t,newer);
 await a.w.OchatUpdates.accountOpened();assert.equal(a.get('update-notice').hidden,false);assert.match(a.get('update-status').textContent,/0.0.3/);
 a.get('update-notice').querySelector('.secondary').click();assert.equal(a.get('update-notice').hidden,true);
 await a.w.OchatUpdates.accountOpened();assert.equal(a.calls(),1);
 a.get('check-for-updates').click();await flush();assert.equal(a.calls(),2);
 a.get('update-notice').querySelector('.primary').click();await flush();
 assert.deepEqual(a.opened,['https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/releases/latest']);assert.equal(a.get('update-notice').hidden,true);
});
test('automatic checks honor saved opt-out while manual checks remain available and report up-to-date versions',async t=>{
 const a=await setup(t,()=>({available:false,current:'0.0.2',latest:'0.0.2'}));a.context.settings.automatic_update_checks=false;
 a.w.OchatUpdates.fill(a.context.settings);assert.equal(a.get('automatic-update-checks').checked,false);assert.equal(a.w.OchatUpdates.read().automatic_update_checks,false);
 await a.w.OchatUpdates.accountOpened();assert.equal(a.calls(),0);
 a.get('check-for-updates').click();await flush();assert.equal(a.calls(),1);assert.match(a.get('update-status').textContent,/up to date/);assert.equal(a.get('update-notice').hidden,true);
});
test('locking discards late results, hides notices and prevents external navigation',async t=>{
 let finish;const a=await setup(t,()=>new Promise(resolve=>finish=resolve));
 const request=a.w.OchatUpdates.accountOpened();await flush();
 a.context.unlocked=false;a.context.generation++;a.w.OchatUpdates.reset();finish(newer());await request;
 assert.equal(a.get('update-notice').hidden,true);assert.equal(a.get('update-status').textContent,'');
 a.get('update-notice').querySelector('.primary').click();await flush();assert.equal(a.opened.length,0);
});
test('failed requests are non-blocking and manual checks can retry without duplicate simultaneous requests',async t=>{
 let finish;const a=await setup(t,()=>new Promise((resolve,reject)=>finish=()=>reject(Error('Offline'))));
 const first=a.w.OchatUpdates.accountOpened();await flush();a.get('check-for-updates').click();await a.w.OchatUpdates.accountOpened();assert.equal(a.calls(),1);
 finish();await first;assert.equal(a.get('update-notice').hidden,true);assert.equal(a.get('check-for-updates').disabled,false);
 a.get('check-for-updates').click();await flush();finish();await flush();assert.equal(a.calls(),2);assert.match(a.get('update-status').textContent,/try again later/);
});
