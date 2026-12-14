/* Contrôle local des parcours d'appel. Toutes les sources et tous les appels natifs sont fictifs.
   Run: node scripts/qa/call-audit.cjs [--screenshots] [private|sender|voice|viewer-main|toolbar|viewer|portal|files] */
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),qa=__dirname,output=path.join(root,'releases/reports/implementation-008/appels');
const screenshots=process.argv.includes('--screenshots');
if(screenshots)fs.mkdirSync(output,{recursive:true});
const {chromium}=require('playwright');
const {fixture,server}=require(path.join(qa,'visual.cjs'));
// Reuse the synthetic scene constructors only. Do not execute QA entry points that write other reports.
function scene(file,name,end) {
  const src=fs.readFileSync(path.join(qa,file+'.cjs'),'utf8');
  const start=src.indexOf('function '+name+'('),stop=src.indexOf(end,start);
  if(start<0||stop<0)throw Error('Missing fixture '+file);
  return Function('return ('+src.slice(start,stop).trim()+')')();
}
const sources=scene('sources','bridge','// Synthetic IPC'),addGroup=scene('voice-roster','addGroup','function layout');
const prepareSources=scene('screen-stage','prepareSources','async function scene');
const viewerBridge=scene('viewer-0124','bridge','(async()=>');
const report={system:{},runs:[]};
report.sons=['ring','ping','voice-join','voice-leave','screen-share'].map(name=>{
 const data=fs.readFileSync(path.join(root,'crates/ochat-core/assets',name+'.pcm'));
 const samples=Array.from({length:data.length/2},(_,i)=>data.readInt16LE(i*2)/32768);
 const round=v=>Math.round(v*100)/100;
 return {name,durationMs:round(samples.length/16),peakdB:round(20*Math.log10(Math.max(...samples.map(Math.abs)))),rmsdB:round(10*Math.log10(samples.reduce((v,s)=>v+s*s,0)/samples.length)),saturation:samples.filter(x=>Math.abs(x)>=32767/32768).length};
});
const languageLong='Alexandrine de Fontainebleau',longWord='WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function bridge(){
 const old=window.__TAURI__.core.invoke;
 const opt=window.__audit={history:[],audioFailure:false,deviceMode:'normal',guests:[],offline:false};
 const hardware=[{id:'mic',is_default:true,input:true,name:'Microphone réseau – Studio de répétition (USB Audio Interface Pro)'},
 {id:'out',is_default:true,input:false,name:'Casque de contrôle – Sortie Audio principale / Stereo 48 kHz'}];
 navigator.mediaDevices.getUserMedia=async()=>{
   opt.history.push('camera:getUserMedia');
   const cn=document.createElement('canvas');cn.width=640;cn.height=360;
   const pen=cn.getContext('2d');const v=cn.captureStream(12),track=v.getVideoTracks()[0];opt.cam=track;
   const redraw=()=>{pen.fillStyle='#182844';pen.fillRect(0,0,640,360);pen.fillStyle='#e8f0fe';pen.font='600 25px Segoe UI';pen.fillText('CAM 01  ·  Studio',52,80);pen.fillStyle='#6be2c0';pen.fillRect(52,137,532,125);};
   redraw();const timer=setInterval(()=>track.readyState==='ended'?clearInterval(timer):redraw(),60);return v;
 };
 window.__TAURI__.core.invoke=async(cmd,args={})=>{
   if(!['send_visual_packet','read_screen_source','audio_status'].includes(cmd))opt.history.push(cmd);
   if(cmd==='select_room'&&opt.fakeDM?.room?.id===args.id)return opt.fakeDM;
   if(cmd==='save_settings')opt.saved=args.settings?.audio;
   if(cmd==='start_linux_screen'&&opt.portalError)throw opt.portalError;
   if(cmd==='send_dropped_files'){
     opt.drops??=[];opt.drops.push(args);
     if(opt.unknown)throw Error('No receipt');
     return opt.drops.length===1?[{index:1,code:'not_file'},{index:15,code:'image_limit'}]:[];
   }
   if(cmd==='audio_devices'){
     if(opt.deviceMode==='failed')throw Error('Device unavailable');
     if(opt.deviceMode==='none')return [];
     return hardware;
   }
   if(cmd==='voice_diagnostics')return {snapshot:state,audio:settings.audio,level:.58,network:{playback:{level:.23},peers:state.peers.map((p,i)=>({id:p.id,missing_percent:i===0?8.2:1,received:100,missing:8}))}};
   if(cmd==='accept_call'&&opt.audioFailure)throw Error('The selected microphone is not available.');
   if(cmd==='screen_audience'){
     if(opt.offline)throw Error('Unavailable');
     return {ids:opt.guests,protected:true,available:true};
   }
   if(cmd==='start_visual'&&args.kind==='camera')return {kind:'camera',session:'qa-camera',profile:args.profile,media:state.voice_channel};
   if(cmd==='send_visual_packet')return {sent:1,dropped:0};
   return old(cmd,args);
 };
}
function inspect(selector){
 const round=x=>Math.round(x*10)/10;
 const box=node=>{let b=node.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(round)};
 const id=n=>n?.id||n?.className?.baseVal||n?.className||n?.tagName;
 const visible=n=>!!n?.getClientRects().length&&getComputedStyle(n).visibility!=='hidden';
 const info=n=>{
   const style=getComputedStyle(n),[x,y,w,h]=box(n),at=document.elementFromPoint(x+w/2,y+h/2),text=n.innerText?.trim().replace(/\s+/g,' ').slice(0,105)||'';
   return {id:id(n),rect:[x,y,w,h],text: text,aria:n.getAttribute('aria-label')||'',labelled:n.getAttribute('aria-labelledby')||'',title:n.title||'',size:parseFloat(style.fontSize),tab:n.tabIndex,disabled:n.disabled||undefined,offX:n.scrollWidth-n.clientWidth,offY:n.scrollHeight-n.clientHeight,overflow:[style.overflowX,style.overflowY],covered:n.contains(at)?'':id(at)||'-',align:style.textAlign,fg:style.color,bg:style.backgroundColor,outline:style.outlineStyle};
 };
 let focus=document.activeElement;
 const roots=[...document.querySelectorAll(selector)].filter(visible);
 let all=new Set(roots.flatMap(root=>[root,...root.querySelectorAll('button,input,select,summary,[role=switch],[role=button],a,textarea,output,h1,h2,h3,p,strong,span,small,label,figcaption,.visual-surface,.source-frame,.source-grid,.cast-body,.quality-peer,.video-image,footer,#viewer-surface,details,.stage-summary,.audience-list')]));
 const nodes=[...all].filter(n=>visible(n)&&(!(n.closest('.channel-person')||n.closest('.source-tile')||n.closest('.quality-peer'))||[...n.closest('.channel-person,.source-tile,.quality-peer').parentNode.children].filter(visible).indexOf(n.closest('.channel-person,.source-tile,.quality-peer'))<3)).map(info);
 return {focus:id(focus),focusedOutline:getComputedStyle(focus).outline,lang:document.documentElement.lang,dialog:[...document.querySelectorAll('dialog:modal')].map(id),pageOverflow:[document.documentElement.scrollWidth-innerWidth,document.documentElement.scrollHeight-innerHeight],nodes};
}
const sc={
  modal:'dialog:modal',dock:'#voice-bar,#voice-roster-panel,#composer',stage:'#timeline,#visual-stage,#voice-bar,#voice-roster-panel,#composer',source:'#source-picker',
  viewer:'header,#viewer-surface,footer',toolbar:'main'
};
async function run(browser,plan){
 const {width:w,height:h,lang,theme,flow}=plan,small=w===480,fr=lang==='fr';
 const row={...plan,errors:[],scenes:{},actions:{}};report.runs.push(row);
 const page=await browser.newPage({viewport:{width:w,height:h},locale:fr?'fr-FR':'en-US',colorScheme:theme,reducedMotion:'reduce'});
 page.setDefaultTimeout(5200);page.on('pageerror',e=>row.errors.push(e.message));
 const url='http://127.0.0.1:'+server.address().port;
 await page.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.abort());
 const l=s=>page.locator(s).first(),click=async s=>l(s).click(),key=k=>page.keyboard.press(k);
 const act=async(name,fn)=>{row.actions[name]=await page.evaluate(fn)};
 const take=async(name,scope,shot)=>{
  await page.mouse.move(2,2);await wait(140);
  const local=row.scenes[name]=await page.evaluate(inspect,sc[scope]||scope);
  if(shot&&screenshots){local.image=shot+'.png';await page.screenshot({path:path.join(output,local.image)});}
 };
 const tab=async(n)=>{const a=[];for(let i=0;i<n;++i){await key('Tab');a.push(await page.evaluate(()=>document.activeElement.id||document.activeElement.className||document.activeElement.tagName));}return a;};
 const nav=async()=>{if(w<900)await click('#navigation-toggle');};
 const enter=async()=>{await nav();await click('#room-channels [data-kind=voice] .channel-select');await l('#join-voice').waitFor();};
 const join=async()=>{await enter();await click('#join-confirm');await l('#voice-bar').waitFor();};
 const shot=small&&fr&&theme==='dark';
 const wide=w===1180&&lang==='en';
 try{
 if(flow==='viewer'){
   await page.addInitScript(viewerBridge,theme);await page.goto(url+'/viewer.html');
   await page.waitForFunction(()=>window.__viewerChannel);
   await take('viewer-attente','viewer');
   await page.evaluate(name=>{
    const target={token:'target',room:'room',media:'voice-channel',peer:'peer',session:'screen-session',kind:'screen',title:name+(navigator.language.startsWith('fr')?' · Écran':' · Screen'),french:navigator.language.startsWith('fr'),theme:'dark'};
    window.__viewerChannel.onmessage({kind:'status',payload:target});
    const c=document.createElement('canvas');c.width=640;c.height=360;
    const g=c.getContext('2d');g.fillStyle='#16294a';g.fillRect(0,0,640,360);g.fillStyle='#7ed6bc';g.fillRect(22,80,600,200);g.fillStyle='white';g.font='600 27px Segoe UI';g.fillText('Studio  /  Planning',24,48);
    const packet={type:'visual_packet',room:'room',peer:'peer',control:{session:'screen-session',media:'voice-channel',kind:'screen',profile:{codec:'jpeg',width:640,height:360,fps:10}},data:c.toDataURL('image/jpeg').split(',')[1],sequence:1,key:true,timestamp:0};
    window.__auditPacket=packet;window.__viewerChannel.onmessage({kind:'frame',payload:{token:'target',packet:{...packet,sequence:0,data:'BAUGBwg='}}});
   },languageLong);
   await take('viewer-illisible','viewer');await act('imageInvalide',()=>[document.querySelector('.video-image').naturalWidth,document.getElementById('viewer-status').textContent]);
   assert.deepEqual(row.actions.imageInvalide,[0,fr?'Image illisible.':'Could not display this frame.']);
   await page.evaluate(()=>window.__viewerChannel.onmessage({kind:'frame',payload:{token:'target',packet:window.__auditPacket}}));
   await l('.video-image').waitFor();await take('viewer-flux','viewer',w===320&&fr?'14-fenetre':'');
   assert.equal(await l('#viewer-status').textContent(),fr?'Vidéo chiffrée en direct':'Encrypted live video');assert.equal(row.scenes['viewer-flux'].lang,lang);
   row.actions.tab=await tab(2);await key('Space');await act('epingle',()=>window.__viewerCalls);
   await page.waitForTimeout(4250);await take('viewer-pause','viewer');
   assert.equal(await l('#viewer-status').textContent(),fr?'En attente de la vidéo…':'Waiting for video…');
   return;
 }
 if(flow==='toolbar'){
   await page.addInitScript(fr=>{
    window.__acts=[];
    window.__TAURI__={core:{invoke:async(cmd,args)=>cmd==='share_toolbar_status'?(window.__ended?null:window.__broken?Promise.reject(Error('status unavailable')):{french:fr,count:123,seconds:6135,audio:true,audioAvailable:true,session:'local',protected:false}):window.__refuse?Promise.reject(Error('no stop')):window.__acts.push(args.action)}};
   },fr);
   await page.goto(url+'/share-toolbar.html');await take('barre','toolbar',w===208&&fr?'15-barre':'');
   row.actions.tab=await tab(4);await key('Enter');await act('raccourcis',()=>window.__acts);
   await page.evaluate(()=>{window.__broken=true;document.dispatchEvent(new Event('visibilitychange'));});await wait(130);
   await take('barre-panne','toolbar');await click('#stop');await act('derniereCommande',()=>window.__acts);
   assert.equal(row.actions.derniereCommande.filter(s=>s==='stop').length,2);
   await page.evaluate(()=>window.__refuse=true);await click('#stop');await take('barre-refus','toolbar',fr&&w===208?'17-arret-refuse':'');
   assert.match(await l('#toolbar-status').textContent(),fr?/non confirmé/:/not confirmed/);
   await page.evaluate(()=>{window.__ended=true;document.dispatchEvent(new Event('visibilitychange'));});await wait(180);
   assert.equal(await l('#stop').isVisible(),false);return;
 }
 await page.addInitScript(fixture,theme);await page.addInitScript(sources,flow==='portal'?'linux':'gallery');await page.addInitScript(bridge);
 await page.goto(url);await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
 await page.evaluate(async lang=>{await document.fonts.ready;window.OchatI18n.use(lang);},lang);
 if(flow==='files'){
   await page.evaluate(()=>{
     const paths=Array.from({length:16},(_,i)=>'/mock/'+i+'/file-'+i+'.txt');
     paths[0]='/mock/a/report.pdf';paths[1]='/mock/b/report.pdf';paths[2]='/mock/c/'+('Detailed-'.repeat(10))+'2026-03-19.odt';paths[15]='/mock/photo.png';
     window.OchatFeatures.drop({paths,sizes:paths.map(()=>10)});
   });
   await take('fichiers','modal',shot?'22-fichiers':'');
   assert.match(await l('#drop-room-name').textContent(),/Ochat Studio › #general/);
   assert.match(await page.locator('#drop-file-list li').nth(1).textContent(),/report\.pdf \(2\)/);
   assert.match(await l('#drop-summary').textContent(),/16 .*160 /);
   assert.match(await page.locator('#drop-file-list li').nth(2).textContent(),/….*2026-03-19\.odt/);
   assert.ok(!(await l('#drop-dialog').textContent()).includes('/mock/'));
   assert.ok(!await page.evaluate(()=>window.__audit.drops));
   await click('#drop-send');await take('echec-partiel','modal',shot?'23-reprise':'');
   assert.equal(await page.locator('#drop-file-list li').count(),2);
   assert.match(await page.locator('#drop-file-list li').first().textContent(),/report\.pdf \(2\)/);
   await click('#drop-send');await l('#drop-dialog').waitFor({state:'hidden'});await wait(100);
   const [sent,retry]=await page.evaluate(()=>window.__audit.drops);
   assert.equal(sent.room,retry.room);assert.equal(sent.channel,retry.channel);
   assert.deepEqual(retry.paths,['/mock/b/report.pdf','/mock/photo.png']);
   row.actions.reprise=[sent.paths.length,retry.paths.length];
   await page.evaluate(async()=>{
     const snapshot=structuredClone(state);
     snapshot.room.id='10000000-0000-4000-8000-000000000003';snapshot.room.name='Bibliothèque';
     window.__audit.fakeDM=snapshot;
     await selectRoom(snapshot.room.id);
     window.OchatFeatures.drop({paths:['/mock/document.txt']});
   });
   assert.match(await l('#drop-room-name').textContent(),/Bibliothèque › #general/);
   await click('#drop-cancel');await wait(110);
   await page.evaluate(async()=>{
     await selectRoom('10000000-0000-4000-8000-000000000002');
     window.OchatFeatures.drop({paths:['/mock/document.txt']});
   });
   await take('fichier-prive','modal');
   assert.match(await l('#drop-room-name').textContent(),fr?/Envoyer à Maya/:/Send to Maya/);
   assert.equal(await l('#drop-summary').textContent(),fr?'1 fichier':'1 file');
   await page.evaluate(()=>window.__audit.unknown=true);await click('#drop-send');await wait(140);
   assert.ok(!await l('#drop-send').isVisible());return;
 }
 if(flow==='private'){
   await page.evaluate(()=>selectRoom('10000000-0000-4000-8000-000000000002'));await wait(125);
   await act('voiceButton',()=>{const n=document.getElementById('voice-button');return {r:n.getBoundingClientRect().toJSON(),disabled:n.disabled,title:n.title,hidden:n.hidden};});
   if(await l('#voice-button').isVisible())await click('#voice-button');else await page.evaluate(()=>document.getElementById('voice-button').click());
   await l('#join-voice').waitFor();
   await take('prive-avant','modal',shot?'03-appel-prive':'');
   row.actions.tabAvant=await tab(9);await key('Escape');await l('#join-voice').waitFor({state:'hidden'});await wait(350);
   await page.evaluate(()=>window.__audit.deviceMode='failed');await l('#voice-button').press('Enter');
   await l('#join-voice').waitFor();await take('prive-peripherique','modal');await key('Escape');await wait(100);
   await page.evaluate(name=>{state.call={id:'a11',status:'incoming',name,peer:state.peers[0].id};render();},longWord);
   await l('#call-dialog').waitFor();await take('prive-entrant','modal',shot?'01-appel-entrant':'');
   row.actions.dialogA11y=(await l('#call-dialog').ariaSnapshot()).slice(0,420);
   assert.equal(row.scenes['prive-entrant'].focus,'call-title');assert.match(row.actions.dialogA11y,fr?/vous appelle/:/is calling/);
   row.actions.tabEntrant=await tab(6);
   await page.evaluate(()=>window.__audit.audioFailure=true);
   await click('#incoming-muted');await click('#accept-call');await take('prive-echec','modal');
   assert.match(await l('#call-error').textContent(),fr?/micro/:/microphone/);
   await key('Escape');await wait(100);await act('apresEchap',()=>({open:document.getElementById('call-dialog').open,calls:window.__audit.history.filter(s=>s==='end_call')}));
   await page.evaluate(async()=>{state.call=null;render();await handleEvent({type:'call_ended',reason:'failed'});});await wait(120);
   await take('prive-fin','#toast,#status-toast,[role=status],.toast');
   assert.match(await l('#toast').textContent(),fr?/Échec audio/:/Call audio failed/);
   await page.evaluate(()=>{state.call={id:'a22',status:'outgoing',name:'Maya',peer:state.peers[0].id};render();});
   await take('prive-nouveau','modal',shot?'02-erreur-appel':'');
   assert.equal(row.scenes['prive-nouveau'].nodes.find(n=>n.id==='call-title').covered,'');assert.equal(await l('#call-title').textContent(),fr?'Appel vers Maya…':'Calling Maya…');
   await page.evaluate(()=>{state.call.status='connecting';render();});await take('prive-connexion','modal');
   await page.evaluate(()=>document.querySelectorAll('.notification-close').forEach(button=>button.click()));await wait(250);
   await page.evaluate(()=>{state.call.status='active';state.voice=true;state.voice_session='session';state.peers[0].voice=true;render();});
   await take('prive-actif','dock',shot?'16-prive-actif':'');
   assert.equal(row.scenes['prive-actif'].nodes.find(n=>n.id==='voice-hint').covered,'');
   await page.evaluate(async()=>{state.call=null;state.voice=false;render();await selectRoom('10000000-0000-4000-8000-000000000001')});
   await l('#message').fill('Brouillon de test');await act('avantInterruption',()=>[selectedRoom,document.activeElement.id]);
   await page.evaluate(async()=>{const dm=snapshotFor('10000000-0000-4000-8000-000000000002');window.__audit.fakeDM={...dm,call:{status:'incoming',name:'Maya',peer:dm.peers[0].id,id:'appel-3'}};await handleEvent({type:'room_state',snapshot:window.__audit.fakeDM});});
   await take('prive-autre-salon','modal');await act('apresInterruption',()=>[selectedRoom,document.activeElement.id]);
   assert.equal(row.actions.apresInterruption[0],row.actions.avantInterruption[0]);assert.equal(row.actions.apresInterruption[1],'call-title');
   await click('#decline-call');
   await page.evaluate(async()=>{await handleEvent({type:'call_ended',reason:'declined',room:window.__audit.fakeDM.room.id});});await wait(180);
   assert.equal(await l('#message').inputValue(),'Brouillon de test');assert.equal(await page.evaluate(()=>document.activeElement.id),'message');
   await page.evaluate(async()=>{window.__audit.audioFailure=false;window.__audit.fakeDM.call.id='appel-4';await handleEvent({type:'room_state',snapshot:window.__audit.fakeDM});});
   await click('#accept-call');await page.waitForFunction(()=>window.__audit.history.filter(s=>s==='accept_call').length===2);return;
 }
 if(flow==='voice'){
   await nav();await l('.channel-roster-button').press('Enter');await take('vocal-apercu','dock');await key('Escape');
   await enter();await take('vocal-avant','modal');row.actions.tabJoin=await tab(7);
   await click('#join-confirm');await l('#voice-bar').waitFor();await take('vocal-actif','dock',shot?'04-vocal':'');
   for(const n of row.scenes['vocal-actif'].nodes.filter(n=>['quick-device-menu','voice-diagnostics-button'].includes(n.id)))assert.ok(n.rect[2]>=28&&n.rect[3]>=28);
   if(fr)assert.match(await l('.quick-device-menu').getAttribute('aria-label'),/micro/i);
   assert.match(await l('#voice-label').getAttribute('title'),/^General · Ochat Studio/);
   await page.evaluate(()=>{window.__audit.deviceMode='failed';Object.assign(settings.audio,{input_device:'mic',output_device:'out',input_volume:.55,output_volume:1.55})});
   await click('.quick-device-menu');await l('#quick-audio').waitFor();await take('vocal-perte-audio','modal',shot?'18-panne-audio':'');
   await act('niveauAvant',()=>[settings.audio.input_device,settings.audio.output_device,settings.audio.input_volume,settings.audio.output_volume]);
   await page.evaluate(()=>document.querySelectorAll('.notification-close').forEach(button=>button.click()));
   await wait(340);await act('boutonsAudio',()=>[...document.querySelectorAll('#quick-audio button')].map(n=>[n.textContent,n.className,n.disabled]));
   const apply=page.getByRole('button',{name:fr?'Appliquer ces réglages':'Apply devices and levels'});assert.ok(await apply.isDisabled());assert.ok(await l('#quick-input').isDisabled());
   assert.equal(await page.evaluate(()=>window.__audit.saved),undefined);
   await page.evaluate(()=>window.__audit.deviceMode='normal');await click('#quick-audio-retry');await wait(200);
   assert.equal(await apply.isDisabled(),false);await apply.click();await wait(200);
   await act('audioHistory',()=>window.__audit.history.slice(-10));
   await act('niveauApres',()=>{const a=window.__audit.saved||settings.audio;return a&&[a.input_device,a.output_device,a.input_volume,a.output_volume]});
   assert.deepEqual(row.actions.niveauAvant,row.actions.niveauApres);assert.ok(row.actions.audioHistory.includes('save_settings'));
   if(await l('#quick-audio').isVisible())await key('Escape');await page.evaluate(()=>{window.__audit.deviceMode='normal';document.querySelectorAll('.notification-close').forEach(button=>button.click());});await wait(150);
   await click('.quick-device-menu');await take('vocal-reglages','modal');await key('Escape');await wait(120);
   await page.evaluate(name=>{state.peers[0].name=name;state.peers[0].latency_ms=560;state.peers[0].route='relay';render();},languageLong);
   await click('#voice-diagnostics-button');await l('#voice-diagnostics-dialog').waitFor();await take('vocal-qualite','modal',shot?'06-qualite':'');
   await l('#voice-diagnostics-dialog summary').focus();await key('Enter');await wait(150);await take('vocal-qualite-details','modal');await key('Escape');
   await page.evaluate(addGroup);await wait(120);
   if(!await l('#voice-channel-participants').isVisible())await click('#roster-toggle');
   await take('vocal-50','dock',wide?'05-vocal-groupe':'');
   if(small)assert.equal(await l('#roster-speakers b').textContent(),'+1');
   await l('#roster-speakers').focus();assert.ok(await l('#speaker-names').isVisible());await key('Escape');
   await act('liste',()=>{const list=document.querySelector('#voice-channel-participants'),b=list.getBoundingClientRect(),items=[...list.querySelectorAll('.channel-person:not([hidden])')];return {total:items.length,tab:items.filter(i=>i.tabIndex===0).length,visibles:items.filter(i=>{const x=i.getBoundingClientRect();return x.top>=b.top-1&&x.bottom<=b.bottom+1;}).length};});
   await l('.channel-person[tabindex="0"]').focus();await key('End');await act('fin',()=>({peer:document.activeElement.title,pos:document.activeElement.getBoundingClientRect().toJSON()}));
   if(await l('#roster-search').isVisible()){await l('#roster-search').fill('zzzz');await take('vocal-vide','dock');await key('Escape');await take('vocal-sortie-recherche','dock');}
   return;
 }
 await join();
 if(flow==='portal'){
   await click('#screen-button');
   for(const [code,frText,enText] of [
     ['cancelled','Sélection annulée','Selection cancelled'],
     ['denied','Partage refusé','Screen sharing denied'],
     ['unavailable','Service de partage indisponible','sharing service is unavailable'],
     ['unsupported','Ce bureau ne permet pas','does not support'],
     ['session','Ouverture du sélecteur impossible','Could not open'],
     ['pipeline','service vidéo impossible','video service could not start'],
     ['no_source','Aucune source sélectionnée','No source selected']
   ]){
     await page.evaluate(code=>window.__audit.portalError='screen_portal_'+code,code);
     await click('#capture-start');await l('#capture-options-error').waitFor();
     await take('portail-'+code,'modal',shot&&code==='unavailable'?'21-portail':'');
     assert.ok((await l('#capture-options-error').textContent()).includes(fr?frText:enText));
     if(code==='unavailable')assert.match(await l('#portal-details').textContent(),/xdg-desktop-portal/);
     if(code==='no_source')assert.equal(await page.locator('#portal-details').count(),0);
     assert.ok(await l('#voice-bar').isVisible());
   }
   await page.evaluate(()=>window.__audit.portalError=null);
   await click('#capture-start');await l('#screen-preview').waitFor();
   assert.ok(!await page.evaluate(()=>window.__audit.history.includes('confirm_linux_screen')));
   await click('#preview-confirm');await l('.local-screen').waitFor();
   assert.ok(await page.evaluate(()=>window.__audit.history.includes('confirm_linux_screen')));
   await click('#screen-button');return;
 }
 if(flow==='sender'){
   await click('#camera-button');await take('camera-options','modal',shot?'07-camera':'');await click('#capture-start');
   await l('.local-camera').waitFor();await page.waitForFunction(()=>window.__audit.history.includes('start_visual'));await take('camera-active','stage');await click('#camera-button');
   await act('arretCamera',()=>window.__audit.cam?.readyState);
   await click('#screen-button');await take('partage-options','modal',shot?'08-partage-options':'');
   await l('#capture-system-audio').check();await click('#capture-start');await l('#source-picker canvas:visible').waitFor();await click('.source-windows');await l('.source-tile:not([hidden]) canvas:visible').waitFor();
   await take('galerie','source',w===1180&&fr?'09-sources':'');
   await click('.source-previews');await act('previewsMasques',()=>[...document.querySelectorAll('.source-tile canvas')].filter(n=>n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden').length);await click('.source-previews');
   await l('.source-search').fill('roadmap');await key('ArrowDown');await key('Enter');
   await l('#screen-preview').waitFor();await take('partage-prive','modal',shot?'10-apercu':'');
   assert.match(await l('.preview-source').textContent(),/Quarterly roadmap/);
   await act('avantEnvoi',()=>window.__audit.history.filter(x=>['start_system_audio','start_visual','open_screen_source'].includes(x)));
   await page.evaluate(addGroup);await page.evaluate(()=>{window.__audit.guests=state.peers.slice(0,17).map(p=>p.id);});
   await click('#preview-confirm');await l('#share-audience-button').waitFor();await wait(200);
   assert.equal(await l('.preview-source').textContent(),'');
   await take('partage-actif','stage');await l('#share-audience-button').press('Enter');await take('partage-public','#share-audience,#visual-stage,#voice-bar',shot?'11-public':'');
   await key('End');await wait(220);await act('finPublic',()=>{let n=document.querySelector('.audience-list');return [document.activeElement.id,n.scrollTop,n.scrollHeight,n.clientHeight]});
   await key('Tab');await key('End');await wait(220);await act('finPublicTab',()=>{let n=document.querySelector('.audience-list');return [document.activeElement.className,n.scrollTop,n.scrollHeight,n.clientHeight]});
   if(!await l('#share-audience').isVisible())await click('#share-audience-button');
   await key('Escape');await act('apresEchap',()=>document.activeElement.id);
   await page.evaluate(()=>{window.__audit.offline=true;const c=window.OchatMedia.getLocalScreen();window.OchatAudience.event({session:c.control.session,type:'screen_viewers_changed'});});
   await wait(120);
   await click('#share-audience-button');await take('partage-echec-public','#share-audience,#visual-stage',shot?'19-audience-panne':'');assert.ok(await l('#audience-warning').isVisible());await key('Escape');
   await page.evaluate(()=>{window.__audit.offline=false;window.__audit.guests=[state.peers[0].id,'guest1','guest2','guest3'];window.OchatAudience.event({session:window.OchatMedia.getLocalScreen().control.session,type:'screen_viewers_changed'});});
   await click('#share-audience-button');await take('partage-absent','#share-audience,#visual-stage');assert.equal(await l('#audience-warning').isVisible(),false);assert.equal(new Set(await page.locator('.audience-list>div>span:last-child').allTextContents()).size,4);await key('Escape');
   await page.evaluate(()=>window.OchatMedia.getLocalScreen().audio.click());await wait(200);
   await page.evaluate(()=>window.OchatAudience.event({session:window.OchatMedia.getLocalScreen().control.session,action:'audio'}));await take('son-barre','modal');assert.ok(await l('#confirm-dialog').isVisible());await key('Escape');
   await page.evaluate(()=>window.OchatMedia.getLocalScreen().audio.click());await take('son-principal','modal,#visual-stage');
   assert.ok(await l('#confirm-dialog').isVisible());assert.equal(await page.evaluate(()=>window.OchatMedia.getLocalScreen().audioActive),false);await click('#confirm-action');await wait(180);
   await act('audioActif',()=>window.OchatMedia.getLocalScreen().audioActive);
   assert.ok(row.actions.audioActif);
   await click('#screen-button');await wait(220);
   if(await page.evaluate(()=>!!window.VideoEncoder)){
    await page.evaluate(()=>{window.__audit.cameraStart=window.__audit.history.length;window.VideoEncoder.isConfigSupported=()=>new Promise(resolve=>window.__releaseEncoder=()=>resolve({supported:false}));});
    await click('#camera-button');await l('#capture-compatibility').uncheck();await click('#capture-start');await page.waitForFunction(()=>typeof window.__releaseEncoder==='function');
    await click('#camera-button');await page.evaluate(()=>window.__releaseEncoder());await wait(180);await act('annulationCamera',()=>window.__audit.history.slice(window.__audit.cameraStart));
    assert.ok(!row.actions.annulationCamera.includes('start_visual'));assert.equal(await page.evaluate(()=>window.__audit.cam.readyState),'ended');
   }
   return;
 }
 if(flow==='viewer-main'){
   await page.evaluate(prepareSources);
   const send=(i,t,extra={})=>page.evaluate(([i,t,extra])=>window.__share(i,t,extra),[i,t,extra]);
   await send(0,'visual_available');await send(0,'system_audio_state',{active:true});
   await take('reception-offre','stage');await act('avantLecture',()=>window.__audit.history.filter(x=>x==='watch_visual').length);
   await l('.visual-watch').press('Enter');await send(0,'visual_packet');await l('.video-image').waitFor();await take('reception-focus','stage');
   const slider=l('.visual-card input[type=range]');row.actions.sliderFocus=await slider.isVisible();
   if(row.actions.sliderFocus){await slider.focus();await key('ArrowLeft');await wait(180);}
   await send(1,'visual_available');await send(2,'visual_available');const compact=await l('.stage-picker').isVisible();if(compact)await l('.stage-picker').selectOption({index:1});else await click('.stage-all');await take('reception-choix','stage');
   await page.locator('.visual-watch').nth(1).click();await send(1,'visual_packet');
   await take('reception-grille','stage',shot?'12-flux':wide?'13-grille':'');
   const visibleSlider=l('.visual-card:visible input[type=range]');row.actions.sliderGrid=await visibleSlider.isVisible();assert.ok(row.actions.sliderGrid);
   if(compact){assert.equal(await page.locator('.visual-surface:visible').count(),1);await l('.stage-picker').selectOption({index:0});assert.equal(await slider.inputValue(),'95');}
   await click('#collapse-video');await take('reception-replie','stage',shot?'20-discussion':'');assert.ok((await l('#timeline').boundingBox()).height>70);await click('#collapse-video');
   await act('volume',()=>window.__qaCalls.filter(c=>c.command==='watch_visual').map(c=>c.args.volume));return;
 }
 }catch(e){row.errors.push(String(e.stack).slice(0,430));}
 finally{
  if(flow!=='viewer'&&flow!=='toolbar')await act('commandes',()=>window.__audit?.history?.filter(cmd=>/call|voice|watch|visual|audio|screen|capture|camera/.test(cmd)).slice(-55));
  await page.close();
  console.log(w,h,lang,flow,Object.keys(row.scenes).length,row.errors.join('; '));if(screenshots)fs.writeFileSync(path.join(output,'mesures.json'),JSON.stringify(report,null,2));
 }
}
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 report.system={browser:browser.version(),content:'Synthetic, loopback, no native device or profile'};
 try{
 const matrix=[];
 for(const flow of ['private','voice','sender','viewer-main'])for(const [width,height,lang,theme] of [[480,520,'fr','dark'],[1180,800,'en','light'],[480,520,'en','light'],[1180,800,'fr','dark'],[780,620,'fr','light']])matrix.push({width,height,lang,theme,flow});
 for(const lang of ['fr','en'])for(const [width,height,flow] of [[320,220,'viewer'],[640,400,'viewer'],[208,44,'toolbar'],[328,44,'toolbar']])matrix.push({width,height,lang,theme:lang==='fr'?'dark':'light',flow});
 for(const lang of ['fr','en'])matrix.push({width:480,height:520,lang,theme:lang==='fr'?'dark':'light',flow:'portal'});
 for(const lang of ['fr','en'])matrix.push({width:lang==='fr'?480:1180,height:lang==='fr'?520:800,lang,theme:lang==='fr'?'dark':'light',flow:'files'});
 const requested=process.argv.slice(2).filter(s=>!s.startsWith('--'));
 const cases=requested.length?matrix.filter(v=>requested.includes(v.flow)&&v.lang==='fr'&&v.width<600):matrix;
 for(let i=0;i<cases.length;i+=3)await Promise.all(cases.slice(i,i+3).map(v=>run(browser,v)));
 if(report.runs.some(run=>run.errors.length))process.exitCode=1;
 }finally{await browser.close();await new Promise(ok=>server.close(ok));}
})().catch(err=>{console.error(err);process.exitCode=1;});
