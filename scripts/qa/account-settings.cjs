/* node scripts/qa/account-settings.cjs
   Set OCHAT_QA_SHOTS=1 for captures or OCHAT_QA_ENGINE=webkit for Playwright WebKit.
   Synthetic data only. Browser requests blocked except for the local fixture. */
const path=require('node:path'),fs=require('node:fs'),{chromium,webkit}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const assert=require('node:assert/strict');
const output=path.resolve('releases/reports/implementation-008/compte');
fs.mkdirSync(output,{recursive:true});
function bridge(seed,exists){
  const isolated={addEventListener(){}};seed(isolated);
  const api=window.__TAURI__=isolated.__TAURI__,invoke=api.core.invoke;
  window.logNames=[];window.fails={};window.lastSave=null;
  async function account(key){const settings=await invoke('get_settings');return {settings,rooms:await invoke('list_rooms'),snapshot:await invoke('snapshot'),recovery_key:key?'EXEMPLE NON VALIDE · EXAMPLE ONLY':null};}
  api.core.invoke=async (cmd,args)=>{
    logNames.push(cmd);
    if(cmd==='save_settings')window.attempt=structuredClone(args);
    if(fails[cmd])throw new Error(fails[cmd]);
    if(cmd==='account_status')return exists;
    if(cmd==='unlock_account'){
      if(window.holdUnlock)await new Promise(r=>window.releaseUnlock=r);
      if(window.rejectUnlock)throw 'Incorrect password or key, or damaged encrypted data';
      return account(false);
    }
    if(cmd==='choose_photo_source'){const c=document.createElement('canvas');c.width=640;c.height=400;const g=c.getContext('2d');g.fillStyle='#267b93';g.fillRect(0,0,640,400);g.fillStyle='#ffcb6e';g.beginPath();g.arc(320,200,80,0,2*Math.PI);g.fill();return {width:640,height:400,preview:c.toDataURL(),animated:!!window.animated,source:'fake'};}
    if(cmd==='save_settings'){window.lastSave=structuredClone(args.settings);return false;}
    if(cmd==='get_settings'&&window.lastSave)return structuredClone(window.lastSave);
    if(cmd==='create_account'){exists=true;return account(true);}
    if(cmd==='choose_backup')return window.selection;
    if(cmd==='export_backup')return 3;
    if(cmd==='reveal_key')return 'EXEMPLE NON VALIDE · EXAMPLE ONLY';
    if(cmd==='prepare_account_reset')return 'synthetic-only';
    if(cmd==='reset_local_account'){exists=false;return null;}
    if(cmd==='import_backup'){await new Promise(r=>window.completeImport=r);exists=true;return null;}
    if(cmd==='privacy_dashboard')return {tor_enabled:false,relay_enabled:true,blocked:[],sessions:await invoke('room_snapshots')};
    if(cmd==='peer_verification')return {peer:args.peer,verified:false,fingerprint:'0000 1111 2222 3333'};
    if(cmd==='discord_webhook_status')return {configured:false,enabled:false};
    if(cmd==='audio_devices')return [{name:'Studio microphone',id:'mic',input:true,is_default:true},{name:'Desktop speakers',id:'speaker',input:false,is_default:true}];
    if(cmd==='test_microphone'){if(window.deferMic)await new Promise(r=>window.startTesting=r);window.testing=true;return;}
    if(cmd==='stop_microphone_test'){window.testing=false;return;}
    if(cmd==='audio_status')return {testing:!!window.testing,level:.4,speaking:true,phase:0};
    if(cmd==='check_for_updates')return window.release??{current:'0.0.8',latest:'0.0.8',available:false};
    return invoke(cmd,args);
  };
}
async function pageFor(browser,origin,s,exists=true){
  const {w,h,l,t}=s,p=await browser.newPage({locale:l==='fr'?'fr-FR':'en-US',viewport:{width:w,height:h},colorScheme:t,reducedMotion:'reduce',serviceWorkers:'block'});
  const data={w,h,l,t,states:{},errors:[],external:[]};
  p.setDefaultTimeout(5000);
  p.on('pageerror',err=>data.errors.push(err.message));
  await p.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue(); data.external.push('blocked');return r.abort()});
  await p.addInitScript({content:'('+bridge+')(window=>('+fixture+')("'+t+'"),'+exists+');'});
  await p.goto(origin);await p.locator('#auth-dialog[open]').waitFor();await p.evaluate(()=>document.fonts.ready);
  const el=id=>p.locator('#'+id),click=id=>el(id).click(),fill=(id,v='synthetic-testing-only')=>el(id).fill(v);
  const snap=async name=>{if(process.env.OCHAT_QA_SHOTS==='1')await p.screenshot({path:path.join(output,name+'-'+l+'-'+w+'.png'),animations:'disabled'});};
  const submit=id=>el(id).locator('button[type=submit]').click();
  const open=async()=>{if(!await el('settings-button').isVisible())await click('navigation-toggle');await click('settings-button');await el('settings-dialog').waitFor();};
  const section=async key=>{
    if(await el('settings-section').isVisible())await el('settings-section').selectOption(key);else await click('settings-tab-'+key);
    await el('settings-panel-'+key).waitFor();
  };
  const close=()=>p.close();
  return {p,data,el,click,fill,snap,submit,open,section,close};
}
async function flow(browser,origin,s){
  const fr=s.l==='fr',small=s.w===480;
  const {p,data,el,click,fill,snap,submit,open,section,close}=await pageFor(browser,origin,s);
  const focused=async id=>assert.equal(await p.evaluate(()=>document.activeElement.id),id);
  const hit=async n=>assert.ok(await n.evaluate(e=>{
    const r=e.getBoundingClientRect();
    return r.top>=0&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  }),await n.textContent());
  const reset=key=>p.locator('#settings-panel-'+key+' .pref-reset');
  const ensureName=async id=>{
    await el(id).waitFor();
    assert.ok(await el(id).evaluate(e=>document.getElementById(e.getAttribute('aria-labelledby'))?.innerText.trim()));
  };
  const notices=p.locator('#toast .notification-close:visible');
  try{
    // Sign in, switch modes after a failure, and verify a constrained viewport.
    await ensureName('auth-dialog');await focused('unlock-password');
    await p.evaluate(()=>window.rejectUnlock=true);
    await fill('unlock-password');await submit('unlock-form');
    await p.locator('#unlock-form .form-error:not(:empty)').waitFor();
    await p.evaluate(()=>window.rejectUnlock=false);
    await click('auth-forgot');await focused('recover-with-key');
    await click('recover-with-key');await focused('recover-account-key');
    await click('auth-back');await click('reset-account-choice');
    await focused('reset-account-ack');await click('auth-back');await click('auth-back');
    await focused('unlock-password');
    assert.equal(await p.locator('#unlock-form .form-error').innerText(),'');
    await click('auth-import');await focused('choose-backup');
    const restore=el('import-form').locator('[type=submit]');
    assert.equal(await restore.isEnabled(),false);
    await p.evaluate(()=>window.selection='Fictitious.ochat-backup');await click('choose-backup');
    await fill('import-key','SYNTHETIC');await fill('import-password');await fill('import-password-confirm');
    await submit('import-form');
    assert.match(await p.locator('#import-form .form-error').innerText(),fr?/^Confirmez le remplacement/:/^Confirm replacement/);
    await el('replace-account').check();await submit('import-form');
    await p.waitForFunction(()=>window.completeImport);
    for(const id of ['auth-back','choose-backup','import-key','replace-account'])assert.ok(await el(id).isDisabled(),id);
    assert.ok(await el('import-progress').isVisible());
    await p.keyboard.press('Escape');assert.ok(await el('import-form').isVisible());
    if(fr&&small)await snap('restauration');
    await p.evaluate(()=>window.completeImport());
    await el('unlock-form').waitFor();await focused('unlock-password');
    assert.equal(await p.locator('#unlock-form .form-error').innerText(),'');
    await notices.first().waitFor();await hit(el('auth-import'));await hit(notices.first());
    if(fr&&small)await snap('restaure');
    await click('auth-import');assert.ok(await restore.isDisabled());
    assert.doesNotMatch(await el('backup-file-name').innerText(),/Fictitious/);
    await click('auth-back');await fill('unlock-password');await submit('unlock-form');
    await el('auth-dialog').waitFor({state:'hidden'});
    if(!await el('account-menu-toggle').isVisible())await click('navigation-toggle');
    await click('account-menu-toggle');await p.locator('#account-status-menu [data-availability=busy]').click();
    await p.waitForFunction(()=>document.querySelector('#account-status-menu [data-availability=busy]').getAttribute('aria-checked')==='true');
    assert.match(await el('account-menu-toggle').getAttribute('aria-label'),fr?/Changer de statut/:/Set status/);
    assert.match(await el('account-menu-toggle').getAttribute('title'),fr?/silence/:/silently/);
    await open();await section('appearance');
    await fill('accent-hex','#abc');await section('audio');
    assert.ok(await el('settings-save').isDisabled());assert.ok(await el('fix-settings-error').isVisible());
    if(fr&&small)await snap('corriger');
    await click('fix-settings-error');await focused('accent-hex');await click('accent-reset');
    assert.ok(await el('settings-save').isEnabled());
    await section('workspace');await el('workspace-density').selectOption('compact');
    const values=()=>p.evaluate(()=>['workspace-density','message-font-size','message-spacing'].map(id=>document.getElementById(id).value));
    assert.deepEqual(await values(),['compact','13','3']);
    await section('appearance');await reset('appearance').click();
    assert.deepEqual(await values(),['standard','15','8']);
    await el('message-spacing').focus();await p.keyboard.press('ArrowRight');
    assert.equal((await values())[0],'custom');
    await section('workspace');await reset('workspace').click();
    assert.deepEqual(await values(),['standard','15','8']);

    await section('notifications');await el('screen-share-sound').uncheck();
    await el('hide-notification-identity').check();
    assert.ok(await el('notification-previews').isDisabled());
    await click('test-notification');await el('notification-test-status').waitFor();
    // The test result is inline. Exercise an unrelated transient notice at the same time.
    await p.evaluate(()=>toast('Test','info'));await notices.first().waitFor();
    await reset('notifications').scrollIntoViewIfNeeded();
    await hit(reset('notifications'));await hit(notices.first());
    if(fr&&small)await snap('retour-notification');
    for(let i=0;i<3 && await notices.count();i++)await notices.last().click();
    await reset('notifications').click();assert.ok(await el('screen-share-sound').isChecked());
    assert.ok(!await el('hide-notification-identity').isChecked());assert.ok(await el('notification-previews').isEnabled());
    await el('workspace-quiet_enabled').check();
    for(let i=0;i<7;i++)await el('quiet-day-'+i).uncheck();
    assert.ok(await el('settings-save').isDisabled());assert.ok(await el('quiet-error').isVisible());
    await el('workspace-quiet_end').scrollIntoViewIfNeeded();
    for(const key of ['start','end']){
      const field=el('workspace-quiet_'+key);
      assert.ok(await field.evaluate(e=>e.clientWidth>=125 && e.scrollWidth<=e.clientWidth+1),key);
    }
    if(!fr&&small)await snap('horaires');
    await el('quiet-day-0').check();assert.ok(await el('settings-save').isEnabled());

    await section('audio');await el('voice-mode').selectOption('open');
    assert.ok(await el('talk-key').isDisabled());assert.ok(await el('open-mic-hint').isVisible());
    await el('voice-mode').selectOption('ptt');
    assert.ok(await el('talk-key').isEnabled());assert.ok(await el('open-mic-hint').isHidden());
    await click('test-microphone');await p.waitForFunction(()=>window.testing);
    await section('profile');await p.waitForFunction(()=>!window.testing);
    await p.evaluate(()=>window.deferMic=true);
    await section('audio');await click('test-microphone');await p.waitForFunction(()=>window.startTesting);
    await section('profile');await section('audio');await p.evaluate(()=>window.startTesting());
    await p.waitForFunction(()=>!window.testing);
    await section('profile');
    await el('profile-photo-preview').focus();
    assert.match(await el('profile-photo-preview').getAttribute('aria-label'),fr?/Choisir/:/Choose/);
    await p.keyboard.press('Enter');await el('photo-crop-dialog').waitFor();
    assert.match(await el('photo-crop-title').innerText(),fr?/Recadrer/:/Crop/);
    assert.match(await el('photo-crop-hint').innerText(),fr?/Déplacez/:/Drag/);
    assert.match(await el('photo-crop-apply').innerText(),fr?/Appliquer/:/Apply/);
    const resetCrop=el('photo-crop-dialog').locator('.text-button');
    assert.match(await resetCrop.innerText(),fr?/Réinitialiser/:/Reset/);
    await hit(resetCrop);await hit(el('photo-crop-zoom'));await hit(el('photo-crop-apply'));
    await el('photo-crop-zoom').focus();await p.keyboard.press('ArrowRight');
    assert.notEqual(await el('photo-crop-zoom').inputValue(),'1');
    await resetCrop.click();assert.equal(await el('photo-crop-zoom').inputValue(),'1');
    if(fr&&small)await snap('recadrage');await p.keyboard.press('Escape');
    await p.evaluate(()=>window.animated=true);await click('choose-profile-photo');await el('photo-crop-dialog').waitFor();
    assert.match(await el('photo-crop-hint').innerText(),fr?/toutes les images du GIF/:/every GIF frame/);
    await p.keyboard.press('Escape');
    await el('profile-photo-preview').evaluate(e=>{
      const img=document.createElement('img');img.src=document.createElement('canvas').toDataURL();e.append(img);
    });
    assert.match(await el('profile-photo-preview').getAttribute('aria-label'),fr?/Afficher/:/View/);

    await section('audio');await el('automatic-sensitivity').check();
    await fill('settings-search',fr?'sensibilité manuelle':'manual sensitivity');
    await p.keyboard.press('Enter');await focused('automatic-sensitivity');
    assert.match(await el('settings-search-hint').innerText(),fr?/Désactivez/:/Turn off/);
    const labels=await p.locator('#audio-shortcuts [aria-label][id$="-shortcut"]').evaluateAll(list=>list.map(e=>e.getAttribute('aria-label')));
    assert.equal(new Set(labels).size,4);
    for(const q of fr?['mot de passe','haut parleur','compte','correcteur','orthographe','profil','raccourcis','identifiant']:['profile','spellcheck','spelling','backup','account','shortcuts']){
      await fill('settings-search',q);
      assert.ok(await el('settings-results').locator('button').count(),q);
    }
    await fill('settings-search',fr?'effacer':'clear');
    for(const id of ['microphone','deafen']){
      const label=await el('clear-'+id+'-shortcut').getAttribute('aria-label');
      assert.match(label,fr?/Effacer/:/Clear/);assert.match(await el('settings-results').innerText(),new RegExp(label));
    }
    if(fr&&!small)await snap('raccourcis');await p.keyboard.press('Escape');

    await section('privacy');await p.locator('.privacy-peer .text-button').first().click();
    await el('floating-profile').waitFor();
    assert.match(await el('peer-verification-status').innerText(),fr?/Identité non vérifiée/:/Identity not verified/);
    assert.equal(await el('verification-fingerprint').textContent(),'0000 1111 2222 3333');
    assert.match(await el('verification-hint').innerText(),fr?/empreinte/:/fingerprint/);
    const name=await el('peer-name').textContent();
    assert.ok(name && (await el('verification-hint').innerText()).includes(name));
    await p.keyboard.press('Escape');
    await p.locator('#settings-panel-privacy button.secondary:not(.pref-reset)').first().click();
    await el('privacy-dashboard').waitFor();
    assert.match(await el('privacy-summary').innerText(),fr?/Désactivé/:/Disabled/);
    await el('privacy-dashboard').evaluate(d=>d.scrollTop=d.scrollHeight);
    const closeDashboard=p.locator('#privacy-dashboard .workspace-close');
    assert.ok(await closeDashboard.evaluate(e=>e.getBoundingClientRect().top>=document.querySelector('.app-header').getBoundingClientRect().bottom));
    await hit(closeDashboard);if(fr&&small)await snap('confidentialite');
    await closeDashboard.click();

    await section('account');await click('reveal-key-button');await ensureName('reauth-dialog');
    assert.match(await el('reauth-title').innerText(),fr?/Afficher la clé/:/Show recovery key/);
    assert.match(await p.locator('label[for=reauth-password]').innerText(),fr?/Mot de passe actuel/:/Current password/);
    await fill('reauth-password');await submit('reauth-form');await ensureName('recovery-dialog');
    await click('recovery-done');await click('change-password-button');await ensureName('password-dialog');
    assert.match(await el('password-title').innerText(),fr?/Changer/:/Change/);
    await fill('old-password');await fill('new-password');await fill('new-password-confirm','different-synthetic-string');await submit('password-form');
    assert.match(await p.locator('#password-form .form-error').innerText(),fr?/correspondent/:/match/);
    await p.keyboard.press('Escape');
    await click('check-for-updates');await el('update-checked-at').waitFor();
    const stamp=await el('update-checked-at').getAttribute('datetime');assert.ok(stamp);
    await p.evaluate(()=>window.fails.check_for_updates='GitHub rate limit');
    await click('check-for-updates');
    assert.equal(await el('update-checked-at').getAttribute('datetime'),stamp);
    assert.ok(await el('update-checked-at').isVisible());
    if(!fr&&!small)await snap('verification');
    assert.match(await el('discord-webhook-status').innerText(),fr?/Aucun webhook Discord/:/No Discord webhook/);
    await el('discord-webhook-enabled').check();await fill('discord-webhook-url','https://discord.com/api/webhooks/'+'1'.repeat(18)+'/'+'X'.repeat(22));
    await section('workspace');await el('workspace-density').selectOption('compact');
    await p.evaluate(()=>window.fails.save_settings='Simulated save error');
    await click('settings-save');await el('settings-error').waitFor();
    assert.ok(await el('settings-dialog').isVisible());
    assert.ok(await p.evaluate(()=>!window.lastSave&&!logNames.includes('save_discord_webhook')
      &&attempt.webhook?.enabled&&attempt.webhook.url.endsWith('X'.repeat(22))&&attempt.settings.workspace.density==='compact'));
    assert.equal(await el('settings-error').innerText(),'Simulated save error');
    await p.evaluate(()=>delete window.fails.save_settings);
    await click('settings-save');await el('settings-dialog').waitFor({state:'hidden'});
    assert.ok(await p.evaluate(()=>lastSave.workspace.density==='compact'&&!logNames.includes('save_discord_webhook')));
    assert.deepEqual(data.errors,[]);assert.deepEqual(data.external,[]);
    console.log('OK',s.l,s.w+'x'+s.h,s.t);
  }catch(err){
    console.error(s,await p.evaluate(()=>({focus:document.activeElement?.id,dialogs:[...document.querySelectorAll('dialog[open]')].map(e=>e.id),calls:logNames.slice(-10)})),data.errors);
    if(process.env.OCHAT_QA_SHOTS==='1')await snap('failure');
    throw err;
  }finally{await close();}
}
async function fresh(browser,origin,s){
  const {el,click,fill,snap,submit,close,p}=await pageFor(browser,origin,s,false);
  try{
    await fill('account-name','Avery');await fill('create-password');await fill('create-password-confirm','second-example-only');
    await submit('create-account-form');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'create-password-confirm');
    assert.ok(await el('create-account-form').locator('[type=submit]').evaluate(e=>{
      const r=e.getBoundingClientRect(),d=e.closest('dialog').getBoundingClientRect();
      return r.bottom<=d.bottom&&r.top>=d.top&&e.contains(document.elementFromPoint(r.left+10,r.bottom-3));
    }));
    if(s.l==='fr'&&s.w===480)await snap('confirmation');
    await click('auth-import');await click('auth-back');
    assert.equal(await p.locator('#create-account-form .form-error').innerText(),'');
  }finally{await close();}
}
if(require.main===module)(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    const useWebKit=process.env.OCHAT_QA_ENGINE==='webkit';
    browser=await (useWebKit?webkit.launch({headless:true}):chromium.launch({channel:'msedge',headless:true}));
    console.log(useWebKit?'WebKit':'Edge',browser.version());
    for(const w of process.env.OCHAT_QA_FAST?[480]:[480,1180]){
      const lang=(process.env.OCHAT_QA_FAST?['fr']:['fr','en']).map(l=>({l,w,h:w===480?520:800,t:(l==='fr')===(w===480)?'dark':'light'}));
      await Promise.all(lang.map(s=>flow(browser,origin,s)));
      await Promise.all(lang.map(s=>fresh(browser,origin,s)));
    }
  }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
