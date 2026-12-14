const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const output=path.resolve('releases/reports/interactions');
fs.mkdirSync(output,{recursive:true});

function bridge(){
  const original=window.__TAURI__.core.invoke;
  window.calls=[];
  window.__TAURI__.core.invoke=async(command,args={})=>{
    window.calls.push({command,args});
    if(command==='save_conversation_layout')return args.layout;
    if(command==='save_settings')return false;
    if(command==='audio_devices')return [
      {id:'mic',name:'Studio microphone',input:true,is_default:true},
      {id:'headset',name:'Headset microphone',input:true},
      {id:'out',name:'Studio speakers',input:false,is_default:true},
      {id:'ear',name:'USB Headphones',input:false}
    ];
    if(command==='voice_diagnostics')return window.voiceData;
    return original(command,args);
  };
}
async function check(browser,theme,language,width,height){
  const fr=language==='fr';
  const page=await browser.newPage({viewport:{width,height},colorScheme:theme,locale:fr?'fr-FR':'en-US',reducedMotion:'reduce'});
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log(String(e));});
  await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+bridge.toString()+')();'});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>document.body.dataset.qaReady==='true'||window.__qaError);
  assert.equal(await page.evaluate(()=>window.__qaError),undefined);
  await page.evaluate(lang=>window.OchatI18n.use(lang),language);
  const shot=async label=>page.screenshot({path:path.join(output,[theme,language,width,label].join('-')+'.png')});
  const get=id=>page.locator('#'+id),click=id=>get(id).click(),text=id=>get(id).textContent();
  const fit=async id=>assert.ok(await get(id).evaluate(node=>{
    const rect=node.getBoundingClientRect();
    return rect.y>=30 && rect.bottom<=innerHeight+1 && rect.x>=0 && rect.right<=innerWidth+1 && node.scrollWidth<=node.clientWidth+1;
  }),id+' overflow');
  const start=await get('message').boundingBox();
  await page.evaluate(()=>{
    state.peers[0].typing=true;
    render();
    let i=0;
    for(const [type,name] of [['joined','Alex'],['joined','Sam'],['left','Thomas']]){
      addJoinNotice({id:'notice-'+(++i),peer:'peer-'+i,type:'member_'+type,name,timestamp:Date.now()+i});
    }
  });
  assert.equal(await text('typing-status'),fr?'Maya est en train d’écrire…':'Maya is typing…');
  await page.evaluate(()=>{state.peers[1].typing=true;render();});
  assert.equal(await text('typing-status'),fr?'Maya et Noah écrivent…':'Maya and Noah are typing…');
  assert.equal(await get('typing-status').evaluate(node=>getComputedStyle(node).opacity),'1');
  assert.equal((await get('typing-status').boundingBox()).height,24);
  assert.ok(await get('typing-status').evaluate(node=>node.getBoundingClientRect().bottom<=innerHeight+1));
  assert.equal((await get('message').boundingBox()).y,start.y);
  assert.equal(await page.locator('#timeline .join-toggle').textContent(),fr?'2 arrivées':'2 arrivals');
  await page.locator('#timeline .join-toggle').click();
  assert.equal(await page.locator('[data-kind=left] span').textContent(),fr?'Thomas a quitté le groupe.':'Thomas left the room.');
  await page.evaluate(()=>toast('Changes saved.','success'));
  const notice=page.locator('#toast .notification-card');
  assert.ok((await notice.boundingBox()).y+(await notice.boundingBox()).height<=start.y);
  await shot('chat');
  await page.locator('#toast button').click();
  await page.evaluate(()=>window.OchatInteractions.typing(['A','B','C','D']));
  assert.equal(await text('typing-status'),fr?'A et 3 autres écrivent…':'A and 3 others are typing…');
  await page.evaluate(()=>{state.peers.forEach(p=>p.typing=false);render();});
  await page.waitForFunction(()=>!document.getElementById('typing-status').textContent);
  await page.evaluate(()=>toast('Changes saved.','success'));
  await notice.hover();
  if(fr && width===1180)await page.waitForTimeout(2600);
  assert.equal(await notice.count(),1);
  await page.mouse.move(2,2);
  await page.evaluate(()=>{
    toast('Changes saved.','success');
    toast('Message copied.','info');
    toast('Sending image…','warning');
    toast('secret: test-secret-key-1234567','error');
  });
  assert.deepEqual(await notice.evaluateAll(cards=>cards.map(n=>n.dataset.kind)),['info','warning','error']);
  assert.ok(!(await text('toast')).includes('test-secret'));
  await shot('notifications');
  await page.evaluate(()=>window.OchatInteractions.reset());
  assert.equal(await get('toast').isVisible(),false);
  await get('message').fill('My draft');
  await click('gif-button');
  await get('risibank-search').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.activeElement.id==='gif-button');
  assert.equal(await get('message').inputValue(),'My draft');
  const edit=async direct=>{
    await click('room-actions-toggle');
    await click('organize-conversation');
    const title=direct?(fr?'Modifier la conversation':'Edit conversation'):(fr?'Personnaliser pour moi':'Personalize for me');
    assert.equal(await text('organization-title'),title);
    await fit('conversation-organization');
  };
  await edit(false);
  await shot('room');
  await page.evaluate(()=>toast('Public identity copied.','success'));
  await page.locator('#conversation-organization #toast .notification-close').click();
  await get('organization-nickname').fill('Team');
  await get('organization-folder').fill('Work');
  await click('organization-save');
  await get('conversation-organization').waitFor({state:'hidden'});
  await edit(false);
  assert.equal(await text('organization-current'),'Team');
  await click('organization-reset');
  assert.equal(await get('organization-folder').inputValue(),'Work');
  assert.equal(await get('organization-nickname').inputValue(),'');
  await click('organization-save');
  await get('conversation-organization').waitFor({state:'hidden'});
  await page.evaluate(()=>{
    window.OchatInteractions.reset();
    state.voice=true;
    state.voice_channel=state.channels.find(c=>c.kind==='voice').id;
    state.voice_session='session-a';
    window.voiceData={snapshot:structuredClone(state),level:.72,audio:settings.audio,network:{
      playback:{level:.48,decoded_frames:800,decode_errors:0,rendered_samples:96000},
      peers:[{id:state.peers[0].id,name:'Maya',missing_percent:0}]
    }};
    render();
  });
  await click('voice-diagnostics-button');
  await page.locator('.quality-peer').waitFor();
  assert.equal(await text('quality-count'),'1');
  await fit('voice-diagnostics-dialog');
  await shot('quality');
  await page.evaluate(async()=>{
    voiceData.network.peers[0].missing_percent=10;
    await refreshDiagnostics();
  });
  assert.equal(await get('quality-summary').getAttribute('data-quality'),'poor');
  await page.evaluate(async()=>{
    voiceData.network.peers[0].missing_percent=0;
    voiceData.snapshot.peers[0].latency_ms=null;
    await refreshDiagnostics();
  });
  assert.equal(await page.locator('.quality-ping').textContent(),fr?'Non mesurée':'Not measured');
  await page.evaluate(async()=>{
    voiceData.snapshot.peers[0].latency_ms=350;
    voiceData.snapshot.peers[0].route='relay';
    await refreshDiagnostics();
  });
  assert.equal(await get('quality-summary').getAttribute('data-quality'),'poor');
  await page.locator('#quality-details summary').click();
  await fit('voice-diagnostics-dialog');
  await shot('quality-details');
  await page.keyboard.press('Escape');
  await page.evaluate(async()=>{
    state.voice=false;state.voice_channel=null;state.voice_session=null;
    render();
    await selectRoom(allRooms().find(r=>r.capacity===2).id);
  });
  await edit(true);
  assert.equal(await text('organization-label'),fr?'Surnom local':'Local nickname');
  await shot('dm');
  await click('organization-cancel');
  await click('voice-button');
  await get('join-voice').waitFor();
  await page.evaluate(()=>{state.peers[0].online=false;render();});
  assert.ok(await get('join-confirm').isDisabled());
  await page.evaluate(()=>{state.peers[0].online=true;render();});
  await get('join-input').selectOption('headset');
  await get('join-output').selectOption('ear');
  await click('join-muted');
  await fit('join-voice');
  await shot('call');
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.getElementById('voice-button').disabled);
  assert.equal(await page.evaluate(()=>calls.some(c=>['call_peer','save_settings','test_microphone','start_voice','join_voice_channel'].includes(c.command))),false);
  await page.evaluate(()=>{settings.audio.input_device='unplugged';});
  await click('voice-button');
  await get('join-warning').waitFor();
  assert.ok(await get('join-confirm').isDisabled());
  await get('join-input').selectOption('headset');
  await get('join-output').selectOption('ear');
  await click('join-muted');
  await click('join-confirm');
  await page.waitForFunction(()=>calls.some(c=>c.command==='call_peer'));
  const commands=await page.evaluate(()=>calls.filter(c=>['save_settings','call_peer'].includes(c.command)));
  assert.deepEqual(commands.map(c=>c.command),['save_settings','call_peer']);
  assert.equal(commands[0].args.settings.audio.input_device,'headset');
  assert.equal(commands[0].args.settings.audio.output_device,'ear');
  assert.equal(commands[1].args.muted,true);
  assert.deepEqual(errors,[]);
  console.log('OK',theme,language,width);
  await page.close();
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    await check(browser,'dark','fr',1180,800);
    await check(browser,'light','en',480,520);
    await check(browser,'dark','fr',480,520);
    await check(browser,'light','en',780,650);
  }finally{await browser.close();server.close();}
})().catch(err=>{console.error(err);server.close();process.exitCode=1;});
