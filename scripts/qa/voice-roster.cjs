/* Run with "node scripts/qa/voice-roster.cjs --screenshots".
   The Edge context only sees the local fixture and its synthetic IPC. */
const {fixture,server}=require('./visual.cjs');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const output=path.resolve(__dirname,'../../releases/reports/design-0.0.8/voice-roster');
const screenshots=process.argv.includes('--screenshots');

function addGroup() {
  const names=['Amélie','Marc','Noé','Louise','知夏','Léo','Clara','Liam','Sofia','Gabriel','Thomas','Anna',
    'Nora','Lucie','Jean-Claude','Aurélien','Jack','Kenza','Omar','Zoé','Jean-François','Sarah','Sonia','Luna',
    'Oscar','Denis','Antoine','Ana','Enzo','Albert','Paul','Emmy','Adèle','Yann','Lucas','Elliot','Manon','Jules',
    'Catherine','Simon','Elsa','Nicolas','Tom','Stéphanie','Amaury','Constance','Marius','Michaël'];
  const maya=state.peers[0];
  state.role_colors={moderator:'#9466ba'};
  maya.role='moderator';
  state.peers.push(...names.map((name,i)=>({
    ...maya,id:(i+2).toString(16).padStart(64,'0'),name,role:'member',voice_session:'join-'+i,
    speaking:i===11 || i===0,muted:i%4===0,deafened:i%8===0,latency_ms:23+i
  })));
  state.members=state.peers;
  render();
}

function layout() {
  const grid=document.getElementById('voice-channel-participants');
  const box=grid.getBoundingClientRect();
  const cells=Array.from(grid.querySelectorAll('.channel-person:not([hidden])'),el=>el.getBoundingClientRect());
  return {
    columns:cells.filter(cell=>cell.top===cells[0].top).length,
    visible:cells.filter(cell=>cell.top>=box.top-1 && cell.bottom<=box.bottom+1).length,
    total:cells.length,
    overflow:grid.scrollWidth>grid.clientWidth+1 || document.documentElement.scrollWidth>innerWidth ||
      cells.some(cell=>cell.left<box.left-1 || cell.right>box.right+1 || cell.height<32),
    tabs:grid.querySelectorAll('.channel-person:not([hidden])[tabindex="0"]').length
  };
}

async function checkStage(page,take) {
  await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');
    canvas.width=960;canvas.height=540;
    const pen=canvas.getContext('2d');
    pen.fillStyle='#192940';pen.fillRect(0,0,960,540);
    pen.fillStyle='#eff4ff';pen.font='bold 54px sans-serif';pen.fillText('Ochat Studio',70,110);
    pen.fillStyle='#77d5cc';
    for(let i=0;i<5;i++)pen.fillRect(70,180+i*60,790-i*65,18);
    window.__frame=canvas.toDataURL('image/jpeg').split(',')[1];
    window.__control={session:'qa-share',media:state.voice_channel,connection:'join-maya',
      kind:'screen',profile:{codec:'jpeg',width:960,height:540,fps:10}};
    await handleEvent({type:'visual_available',room:state.room.id,peer:'b'.repeat(64),control:window.__control});
  });
  await page.locator('.visual-watch').click();
  await page.evaluate(()=>handleEvent({type:'visual_packet',room:state.room.id,peer:'b'.repeat(64),
    control:window.__control,sequence:1,timestamp:0,key:true,data:window.__frame}));
  await page.locator('.visual-card .video-image').waitFor();
  await page.waitForFunction(()=>document.querySelector('.visual-focused .visual-surface')?.clientHeight>=80);
  const dock=await page.evaluate(()=>{
    const stop=document.getElementById('stop-voice').getBoundingClientRect();
    const settings=document.getElementById('dock-audio-settings').getBoundingClientRect();
    return Math.abs((stop.top+stop.bottom)-(settings.top+settings.bottom));
  });
  assert.ok(dock<=2);
  await take('screen');
  await page.locator('#roster-toggle').click();
  await page.waitForFunction(()=>document.getElementById('composer').getBoundingClientRect().bottom<=innerHeight+1);
  await page.locator('#roster-expand').click();
  await page.waitForFunction(()=>document.querySelector('.visual-focused .visual-surface')?.clientHeight>=80);
  assert.ok(await page.locator('#voice-channel-view .channel-person').first().isVisible());
  await take('screen-full');
  await page.locator('.roster-back').click();
  await page.locator('.visual-watch').click();
}

async function scene(browser,width,height,theme,language) {
  const page=await browser.newPage({viewport:{width,height},colorScheme:theme,reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const take=async name=>{
    if(!screenshots)return;
    await page.mouse.move(1,1);
    await page.screenshot({path:path.join(output,`${theme}-${width}-${language}-${name}.png`)});
  };
  await page.addInitScript(fixture,theme);
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
  await page.evaluate(async lang=>{await document.fonts.ready;window.OchatI18n.use(lang);},language);
  const compact=width<900;
  const nav=async()=>{if(compact)await page.locator('#navigation-toggle').click();};
  const sidebar=page.locator('#room-channels');
  const trigger=sidebar.locator('.channel-roster-button').first();
  const glances=sidebar.locator('.channel-glance');
  const panel=page.locator('#voice-roster-panel');
  const grid=page.locator('#voice-channel-participants');
  const maya=grid.locator('.channel-person[data-peer="'+'b'.repeat(64)+'"]');
  const search=panel.locator('#roster-search');
  const speaking=panel.locator('#roster-speakers');
  const toggle=panel.locator('#roster-toggle');
  const focused=()=>page.evaluate(()=>document.activeElement.dataset.peer);
  const joins=()=>page.evaluate(()=>window.__qaCalls.filter(call=>call.command==='join_voice_channel').length);
  await nav();
  const heightBefore=await sidebar.evaluate(el=>el.scrollHeight);
  assert.equal(await sidebar.locator('.channel-person:visible').count(),0);
  assert.equal(await trigger.textContent(),'1');
  assert.deepEqual(await glances.locator('.glance-names').allTextContents(),['Maya','Noah']);
  assert.equal(await trigger.getAttribute('aria-description'),'Maya');
  assert.equal(await glances.first().locator('[data-speaking=true]').count(),1);
  assert.equal(await glances.last().locator('[data-speaking=true]').count(),0);
  await glances.last().scrollIntoViewIfNeeded();
  await take('before-joining');
  await page.evaluate(()=>{
    const [maya,noah]=state.peers;
    window.__qaLounge=noah.voice_channel;
    noah.voice_channel=maya.voice_channel;
    state.peers.push({...maya,id:'d'.repeat(64),name:'Sam',speaking:false});
    render();
  });
  assert.equal(await glances.count(),1);
  assert.equal(await glances.locator('.glance-names').textContent(),'Maya, Noah');
  assert.equal(await glances.locator('.glance-more').textContent(),'+1');
  assert.ok(await sidebar.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await glances.click();
  assert.equal(await grid.locator('.channel-person').count(),3);
  assert.equal(await page.locator('#join-voice').isVisible(),false);
  assert.equal(await joins(),0);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{
    state.peers.pop();
    state.peers[1].voice_channel=window.__qaLounge;
    render();
  });
  await nav();
  await trigger.press('Enter');
  assert.equal(await joins(),0);
  assert.equal(await maya.isVisible(),true);
  assert.equal(await focused(),'b'.repeat(64));
  await page.keyboard.press('Enter');
  await page.locator('#floating-profile').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#floating-profile').waitFor({state:'hidden'});
  assert.equal(await focused(),'b'.repeat(64));
  await page.keyboard.press('Escape');
  assert.equal(await panel.isVisible(),false);
  assert.equal(await (compact?page.locator('#navigation-toggle'):trigger).evaluate(el=>el===document.activeElement),true);
  await nav();
  await trigger.click();
  await take('preview');
  await page.locator('#roster-join').click();
  assert.equal(await joins(),0);
  await page.locator('#join-confirm').click();
  await page.locator('#voice-bar').waitFor();
  assert.equal(await joins(),1);
  assert.equal(await page.locator('#message').isVisible(),true);
  assert.equal(await speaking.textContent(),'Maya');
  if(!await grid.isVisible())await toggle.click();
  assert.equal(await grid.locator('.channel-person').count(),2);
  await take('small');
  await page.evaluate(addGroup);
  await nav();
  assert.ok(await sidebar.evaluate(el=>el.scrollHeight)<=heightBefore);
  assert.deepEqual(await glances.locator('.glance-names').allTextContents(),['Noah']);
  assert.equal(await trigger.textContent(),'50');
  assert.equal(await sidebar.locator('.channel-person:visible').count(),0);
  if(compact)await page.keyboard.press('Escape');
  const chat=await page.evaluate(layout);
  assert.equal(chat.total,50);
  assert.equal(chat.tabs,1);
  assert.ok(chat.columns>=2 && chat.visible>=chat.columns && !chat.overflow);
  if(width>=1180)assert.ok(chat.visible>=20);
  assert.equal(await speaking.textContent(),'Maya, Anna');
  assert.ok(await maya.locator('.role-avatar').isVisible());
  const muted=grid.locator('.channel-person').filter({hasText:'Amélie'});
  assert.ok(await muted.locator('.voice-state-deafened').isVisible());
  assert.equal(await muted.getAttribute('data-voice-speaking'),'false');
  await take('chat');
  await maya.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(),await grid.locator('.channel-person').nth(chat.columns).getAttribute('data-peer'));
  await page.keyboard.press('End');
  assert.equal(await focused(),await grid.locator('.channel-person').last().getAttribute('data-peer'));
  assert.ok(await grid.evaluate(el=>el.scrollTop>0));
  await page.keyboard.press('Home');
  await page.evaluate(()=>{
    window.__focusedSpeaker=document.activeElement;
    state.peers[0].speaking=false;
    state.peers.at(-1).speaking=true;
    render();
  });
  assert.equal(await page.evaluate(()=>window.__focusedSpeaker===document.activeElement),true);
  assert.equal(await speaking.textContent(),'Anna, Michaël');
  await search.fill('amelie');
  assert.equal(await grid.locator('.channel-person:visible').count(),1);
  await search.press('ArrowDown');
  assert.ok(await muted.evaluate(el=>document.activeElement===el));
  await search.fill('not present');
  assert.ok(await panel.locator('#roster-empty').isVisible());
  await page.evaluate(lang=>window.OchatI18n.use(lang==='fr'?'en':'fr'),language);
  assert.equal(await panel.locator('#roster-empty').textContent(),language==='fr'?'No matching participants':'Aucun participant trouvé');
  await page.evaluate(lang=>window.OchatI18n.use(lang),language);
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(),'');
  await page.keyboard.press('Escape');
  assert.equal(await grid.isVisible(),false);
  assert.ok(await speaking.isVisible());
  await take('collapsed');
  await page.locator('#roster-expand').click();
  await page.locator('#voice-channel-view').waitFor();
  const full=await page.evaluate(layout);
  assert.ok(full.visible>chat.visible && !full.overflow);
  if(width>=1180)assert.equal(full.visible,50);
  assert.equal(await joins(),1);
  await take('full');
  await page.locator('.roster-back').click();
  await page.locator('#message').waitFor();
  if(width===480)await checkStage(page,take);
  await page.evaluate(()=>lockAccount());
  assert.equal(await panel.isVisible(),false);
  assert.equal(await glances.count(),0);
  assert.equal(await grid.locator('.channel-person').count(),0);
  assert.equal(await search.inputValue(),'');
  assert.equal(await speaking.textContent(),'');
  assert.deepEqual(errors,[]);
  await page.close();
  return {theme,width,height,language,chat,full};
}

(async()=>{
  if(screenshots)fs.mkdirSync(output,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({headless:true,channel:'msedge'});
  try {
    const results=[];
    for(const theme of ['dark','light']){
      for(const size of [[480,520],[780,740],[1180,800],[1600,900]]){
        const language=(size[0]===480||size[0]===1180)===(theme==='dark')?'fr':'en';
        const result=await scene(browser,...size,theme,language);
        results.push(result);
        console.log(result.theme,result.width,language,result.chat.visible,'in chat,',result.full.visible,'in full view');
      }
    }
    if(screenshots)fs.writeFileSync(path.join(output,'validation.json'),JSON.stringify(results,null,2));
  } finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
