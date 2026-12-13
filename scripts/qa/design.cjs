/* Synthetic desktop IPC. --live-updates also queries the public GitHub release via Rust. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const output=path.resolve(__dirname,'../../releases/reports/design-0.0.8');

async function liveRelease(){
  const execFile=require('node:util').promisify(require('node:child_process').execFile);
  const {stdout}=await execFile('cargo',[
    'test','--locked','-p','ochat-core','--lib','updates::tests::live_stable_release_metadata',
    '--','--exact','--ignored','--nocapture'
  ],{cwd:path.resolve(__dirname,'../..'),timeout:180000});
  const payload=stdout.match(/^OCHAT_UPDATE=(.+)$/m);
  assert.ok(payload,'Missing GitHub release response');
  return JSON.parse(payload[1]);
}

function desktopFixture(){
  const original=window.__TAURI__.core.invoke;
  window.__testRelease='same';
  window.__opened=[];
  window.__TAURI__.core.invoke=async (command,args={})=>{
    if(command==='save_workspace')return args.workspace;
    if(command==='start_visual'){
      window.__testVisuals++;
      return {session:'visual-fixture',kind:args.kind,profile:args.profile};
    }
    if(command==='open_link'){window.__opened.push(args.url);return;}
    if(command==='check_for_updates'){
      if(window.__testRelease==='live')return window.__liveRelease();
      if(window.__testRelease==='offline')throw Error('Network unavailable');
      if(window.__testRelease==='new')return {current:'0.0.8',latest:'0.0.9',available:true,url:'https://invalid.invalid'};
    }
    const result=await original(command,args);
    if(command==='history' && result?.length===3){
      const samples=['Les affiches du festival sont prêtes. Vous préférez laquelle ?','La bleue ! On garde le titre en blanc ?','Oui, ça ressortira bien. Je suis dans le salon vocal.'];
      return result.map((row,i)=>({...row,event:{...row.event,text:samples[i]}}));
    }
    return result;
  };
}

(async()=>{
  fs.mkdirSync(output,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:process.env.OCHAT_QA_BROWSER || 'msedge',headless:true});
  const results=[];
  try {
    for(const theme of ['dark','light']){
      const p=await browser.newPage({viewport:{width:1180,height:800},colorScheme:theme,locale:'fr-FR',reducedMotion:'reduce'});
      const errors=[];
      p.on('pageerror',err=>errors.push(err.message));
      p.setDefaultTimeout(7500);
      const live=theme==='dark' && process.argv.includes('--live-updates');
      let actual;
      if(live)await p.exposeFunction('__liveRelease',async()=>actual=await liveRelease());
      // Keep bridge wrapping deterministic, including order of startup calls.
      await p.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+desktopFixture.toString()+')();'});
      await p.goto('http://127.0.0.1:'+server.address().port);
      await p.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady);
      assert.equal(await p.evaluate(()=>window.__qaError),undefined);
      const capture=async name=>p.screenshot({path:path.join(output,theme+'-'+name+'.png')});
      const width=async()=>p.locator('#timeline').evaluate(n=>n.clientWidth);
      await p.locator('#message').fill('On se retrouve dans le salon à 18 h ?');
      assert.equal(await p.locator('html').getAttribute('lang'),'fr');
      await p.setViewportSize({width:1100,height:800});
      const small=await width();
      await p.setViewportSize({width:1180,height:800});
      const large=await width();
      assert.ok(large>small && large>=900);
      assert.equal(await p.locator('#details-dialog').isVisible(),false);
      await capture('conversation');
      await p.click('#details-toggle');
      await p.click('#details-dialog .inspector-close');
      assert.equal(await p.locator('#message').inputValue(),'On se retrouve dans le salon à 18 h ?');
      await p.click('#workspace-focus');
      await p.click('#workspace-restore');
      await p.locator('#navigation-dialog').waitFor({state:'visible'});
      await p.click('#rail-mode');
      await p.locator('#conversation-rail').waitFor({state:'visible'});
      await p.click('#rail-mode');
      await p.click('#voice-button');
      await p.click('#join-cancel');
      assert.equal(await p.evaluate(()=>window.__qaCalls.some(c=>c.command==='join_voice_channel')),false);
      await p.click('#settings-button');
      await p.selectOption('#language-select','en');
      assert.equal(await p.locator('html').getAttribute('lang'),'en');
      await p.click('#settings-cancel');
      await p.waitForFunction(()=>document.documentElement.lang==='fr');
      await p.click('#settings-button');
      await p.click('[data-settings-tab="account"]');
      await p.evaluate(()=>window.__testRelease='offline');
      await p.click('#check-for-updates');
      await p.waitForFunction(()=>document.getElementById('update-status').textContent.includes('connexion'));
      await p.evaluate(()=>window.__testRelease='new');
      await p.click('#check-for-updates');
      const notice=p.locator('#update-notice');
      await notice.waitFor({state:'visible'});
      assert.equal(await notice.evaluate(n=>n.matches(':modal')),true);
      await capture('update-simulated');
      await notice.locator('.update-actions .secondary').click();
      assert.deepEqual(await p.evaluate(()=>window.__opened),[]);
      await p.click('#check-for-updates');
      await notice.locator('.primary').click();
      assert.deepEqual(await p.evaluate(()=>window.__opened),['https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/releases/latest']);
      await p.evaluate(()=>window.__testRelease='same');
      await p.click('#check-for-updates');
      await p.locator('#update-checked-at').waitFor({state:'visible'});
      assert.match(await p.locator('#update-status').innerText(),/0\.0\.7/);
      if(live){
        await p.evaluate(()=>window.__testRelease='live');
        await p.click('#check-for-updates');
        await p.locator('#update-status[aria-busy]').waitFor({state:'hidden',timeout:190000});
        assert.ok(actual,'Rust release check failed');
        const status=await p.locator('#update-status').innerText();
        assert.ok(status.includes(actual.current) && status.includes(actual.latest),status);
        assert.equal(await notice.isVisible(),actual.available);
        if(actual.available)await notice.locator('.secondary').click();
        assert.equal(await p.locator('#check-for-updates').isEnabled(),true);
        assert.equal(await p.locator('#update-checked-at').isVisible(),true);
        console.log(status);
        await capture('update-live');
      }
      await p.setViewportSize({width:480,height:520});
      // Check from the bottom edge of a short window, where the response could be clipped.
      const manual=p.locator('#check-for-updates');
      await manual.evaluate(n=>n.scrollIntoView({block:'end'}));
      await manual.click();
      await p.locator('#update-checked-at').waitFor({state:'visible'});
      const visible=await p.locator('#update-checked-at').evaluate(n=>{
        const panel=n.closest('.settings-content').getBoundingClientRect();
        return n.getBoundingClientRect().bottom<=panel.bottom;
      });
      assert.ok(visible,'Check result is below the visible settings area');
      await capture('update-small');
      // Another task may open a modal while GitHub is responding.
      await p.evaluate(()=>{
        window.__testRelease='new';
        document.querySelector('#check-for-updates').click();
        const dialog=document.createElement('dialog');
        dialog.id='qa-other-task';
        document.body.append(dialog);
        dialog.showModal();
      });
      await p.waitForFunction(()=>document.querySelector('#update-status').textContent.includes('0.0.9'));
      assert.equal(await notice.isVisible(),false);
      await p.evaluate(()=>document.querySelector('#qa-other-task').close());
      await notice.waitFor({state:'visible'});
      await p.keyboard.press('Escape');
      await notice.waitFor({state:'hidden'});
      assert.equal(await p.locator('#settings-dialog').isVisible(),true);
      await p.click('#settings-cancel');
      await p.evaluate(()=>{state.peers=[];render();});
      assert.ok((await p.locator('#composer-delivery-text').boundingBox()).width>130);
      await capture('offline');

      // Fake a stream from a local canvas, never from the user's screen.
      await p.evaluate(()=>{
        window.__testVisuals=0;
        navigator.mediaDevices.getDisplayMedia=async()=>{
          const canvas=document.createElement('canvas');
          canvas.width=480;canvas.height=270;
          const ctx=canvas.getContext('2d');
          ctx.fillStyle='#336785';ctx.fillRect(0,0,480,270);
          const stream=canvas.captureStream(12);
          window.__fixtureTrack=stream.getVideoTracks()[0];
          return stream;
        };
        state.voice=true;
        state.voice_session='qa';
        state.voice_channel=state.channels.find(c=>c.kind==='voice').id;
        state.peers=[{id:'b'.repeat(64),name:'Maya',voice:true,voice_channel:state.voice_channel,visual_media:true,visual_revision:3}];
        render();
      });
      for(const action of ['cancel','confirm']){
        await p.click('#screen-button');
        await p.click('#capture-start');
        await p.locator('#screen-preview video').waitFor();
        assert.equal(await p.evaluate(()=>window.__testVisuals),0);
        await p.click('#preview-'+action);
        if(action==='confirm'){
          await p.click('#screen-stop-now');
          assert.equal(await p.evaluate(()=>window.__testVisuals),1);
        }
        await p.waitForFunction(()=>window.__fixtureTrack.readyState==='ended');
      }
      assert.deepEqual(errors,[]);
      results.push({theme,small,large,errors});
      await p.close();
    }
    console.log(JSON.stringify(results));
  } finally {await browser.close();await new Promise(r=>server.close(r));}
})().catch(err=>{console.error(err);process.exitCode=1;});
