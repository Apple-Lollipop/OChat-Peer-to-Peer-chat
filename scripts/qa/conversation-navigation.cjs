/* Real desktop layout and PC keyboard actions with local IPC fixtures. */
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {server,fixture}=require('./visual.cjs');
const path=require('node:path');
const fs=require('node:fs');
const out=path.resolve(__dirname,'../../releases/reports/implementation-008');
function bridge(){
  const original=window.__TAURI__.core.invoke;
  window.__dates=[];
  window.__TAURI__.core.invoke=async(command,args={})=>{
    if(command==='save_workspace')return args.workspace;
    if(command==='history_on_date'){
      window.__dates.push(args);
      if(window.__dateError)throw new Error('test');
      return window.__dateTarget;
    }
    if(command==='search_history'){
      const entries=await original('history',{room:args.room});
      window.__search=args;
      return {total:60,offset:args.offset,entries};
    }
    if(command==='history'&&window.__historyError)throw new Error('Simulated read error');
    if(command==='transfer_history')return [];
    if(command==='test_notification')return window.__permission;
    if(command==='shared_items')return [];
    if(command==='get_settings'&&window.__config)return window.__config;
    if(command==='message_by_id')return (await original('history',{room:args.room})).find(e=>e.event.id===args.reference.id);
    return original(command,args);
  };
}
async function inspect(page,engine,lang){
  const fr=lang.startsWith('fr'),el=id=>page.locator('#'+id);
  const close=async id=>{await page.evaluate(id=>document.getElementById(id).close(),id);await page.waitForTimeout(70);};
  const paint=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const snap=id=>page.screenshot({path:path.join(out,[engine,lang,id].join('-')+'.png')});
  await page.evaluate(()=>{
    settings.workspace={...settings.workspace,first_weekday:document.documentElement.lang==='fr'?'monday':'sunday'};
    const general=channelContextFor().channels.find(c=>c.id===selectedChannel());
    general.name='meeting'.repeat(7);renderComposer();
  });
  await paint();
  assert.ok((await el('message').getAttribute('aria-label')).includes('meeting'));
  if(fr)assert.ok(!(await el('message').getAttribute('placeholder')).includes('meeting'));
  await el('message').fill('Main draft');
  await page.keyboard.press('Control+k');
  const query=page.locator('#command-palette input');
  for(const term of ['paramètres','parametres','rechercher','fichiers','épingles','amis','appel','micro','aide']){
    await query.fill(term);
    assert.ok(await page.locator('#command-results button').count(),term);
    assert.match(await page.locator('#command-results small').first().textContent(),/Command|Commande/);
    if(term==='micro')assert.doesNotMatch(await el('command-results').textContent(),/Maya/);
  }
  await query.press('Enter');
  await el('settings-panel-shortcuts').waitFor();
  await el('settings-cancel').click();
  await page.waitForFunction(()=>!document.querySelector('#settings-dialog[open]'));
  await el('search-button').click();
  assert.equal(await el('search-channel').getAttribute('aria-label'),fr?'Salon de recherche':'Search channel');
  assert.equal(await el('room-illustration').getAttribute('aria-label'),fr?'Voir l’image du groupe':'View room illustration');
  assert.ok((await el('quick-switcher').getAttribute('title')).startsWith(fr?'Aller à':'Go to'));
  assert.ok((await el('choose-room-illustration').getAttribute('title')).startsWith(fr?'Visible par':'Shared with'));
  await el('search-query').fill('Maya');
  await el('search-query').press('Enter');
  await page.locator('#search-results button').nth(1).waitFor();
  await paint();await snap('search');
  const bounds=await page.evaluate(()=>{
    const box=n=>n.getBoundingClientRect(),results=document.querySelector('#search-results'),more=document.querySelector('#search-next');
    return [box(results.children[1]).bottom-box(results).bottom,box(more).bottom-innerHeight,box(results.children[0]).top-box(results).top];
  });
  assert.ok(bounds[0]<=1&&bounds[1]<=1&&bounds[2]>=-1,JSON.stringify(bounds));
  await el('search-summary').click();
  await el('search-channel').selectOption({index:2});
  const project=await el('search-channel').inputValue();
  await el('search-summary').click();
  await el('search-next').click();
  assert.equal(await page.evaluate(()=>__search.channel),project);
  assert.equal(await page.evaluate(()=>__search.offset),50);
  await page.locator('#search-form>button').click();
  await el('history-calendar').waitFor();
  assert.equal(await el('calendar-scope').inputValue(),project);
  await paint();await snap('date');
  assert.equal(await page.locator('.history-calendar-grid button').count(),29);
  const activeMonth=await page.locator('.calendar-nav strong').textContent();
  assert.ok(activeMonth);
  const day=page.locator('.history-calendar-grid button').first();
  const grid=await page.evaluate(()=>{
    const nodes=[...document.querySelector('.history-calendar-grid').children];
    const center=n=>n.getBoundingClientRect().x+n.getBoundingClientRect().width/2;
    return {start:nodes[0].textContent,error:Math.max(...nodes.slice(7).map((n,i)=>Math.abs(center(n)-center(nodes[i%7]))))};
  });
  assert.match(grid.start,fr?/lun/i:/sun/i);assert.ok(grid.error<1);
  await day.click();
  await page.waitForFunction(()=>window.__dates.length===1);
  assert.equal(await page.evaluate(()=>__dates[0].channel),project);
  assert.match(await page.locator('#history-calendar p[role=status]').textContent(),fr?/Aucun/:/No saved/);
  await el('calendar-scope').selectOption('');
  await page.evaluate(()=>window.__dateError=true);
  await day.click();
  assert.equal(await page.evaluate(()=>__dates[1].channel),null);
  assert.match(await page.locator('#history-calendar p[role=status]').textContent(),fr?/Réessayez/:/Try again/);
  await page.evaluate(()=>window.__dateError=false);
  await page.locator('.calendar-nav button').last().click();
  await page.locator('.history-calendar-grid button').nth(fr?30:9).click();
  const length=()=>page.evaluate(()=>{const d=window.__dates.at(-1);return (d.end-d.start)/3600000;});
  assert.equal(await length(),23);
  for(let i=0;i<(fr?7:8);i++)await page.locator('.calendar-nav button').last().click();
  await page.locator('.history-calendar-grid button').nth(fr?26:2).click();
  assert.equal(await length(),25);
  await page.evaluate(async()=>{
    window.__dateError=false;
    const history=await invoke('history',{room:selectedRoom});window.__dateTarget=toolReference(history[0].event);
  });
  await day.click();await page.waitForSelector('.message-target');
  assert.equal(await page.locator('#search-dialog[open]').count(),0);
  assert.ok(await page.evaluate(()=>document.activeElement?.matches('.message-target')));
  console.log('Search, palette, local dates and focus OK');
  await page.evaluate(()=>{const m=document.querySelector('#message');m.focus();m.setSelectionRange(4,4);});
  await el('emoji-button').focus();await page.keyboard.press('Enter');
  await el('emoji-find').waitFor();
  assert.ok(await el('emoji-find').evaluate(n=>n===document.activeElement));
  const results=async q=>{
    await el('emoji-find').fill(q);
    return page.locator('#unicode-grid button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
  };
  assert.deepEqual(await results('coeur'),await results('cœur'));
  assert.ok((await results('cœur')).length>3);
  const choices=await results('👍🏽');assert.ok(choices.includes('👍🏽'));
  await el('emoji-find').press('ArrowDown');await page.keyboard.press('Enter');
  await page.evaluate(()=>document.querySelector('#message').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',repeat:true,bubbles:true})));
  assert.equal(await el('message').inputValue(),'Main👍🏽 draft');
  assert.ok(await el('message').evaluate(n=>n===document.activeElement));
  await page.keyboard.press('Escape');
  assert.ok(await el('emoji-button').evaluate(n=>n===document.activeElement));
  await page.evaluate(async()=>{
    const event=(await invoke('history',{room:selectedRoom}))[0].event;
    window.OchatCatalog.library({recent:['✨'],favorite_emojis:['🧑🏽‍🚀']});
    await openReactions(event);
  });
  assert.equal(await page.locator('#reaction-unicode button').nth(1).getAttribute('aria-label'),'🧑🏽‍🚀');
  await el('reaction-search').fill('👍🏽');
  assert.ok(await page.locator('#reaction-unicode button[aria-label="👍🏽"]').count());
  await snap('reactions');await close('reaction-dialog');
  await page.evaluate(()=>document.querySelector('#shared-items-button').click());
  await el('collection-dialog').waitFor();
  await page.click('[data-collection="images"]');await el('collection-query').fill('zzz');
  assert.match(await el('collection-results').textContent(),/zzz/);
  await page.locator('#collection-results button').first().press('Enter');
  assert.equal(await el('collection-query').inputValue(),'');
  assert.equal(await page.locator('#collection-results button').count(),0);
  await close('collection-dialog');
  await page.evaluate(()=>{
    const row=document.querySelector('#timeline article .bubble');
    appendTextWithEmojis(row,'||spoiler-text||',[],[]);
    appendLinkPreviews(row,'https://example.com/');
  });
  const toggle=page.locator('.spoiler-toggle').first();
  await toggle.evaluate(b=>b.scrollIntoView({block:'center',behavior:'instant'}));await paint();
  // Wait for the timeline to settle after closing the inspector.
  await toggle.hover();await paint();
  await toggle.click();
  await page.waitForFunction(()=>document.querySelector('.spoiler-toggle').getAttribute('aria-expanded')==='true');
  assert.equal(await toggle.textContent(),fr?'Masquer':'Hide spoiler');
  assert.match(await page.locator('.link-preview .link-description').last().textContent(),fr?/révéler votre adresse IP/:/reveal your IP/);
  console.log('Emoji keyboard, normalized index, reactions, filters, previews OK');
  await page.evaluate(async()=>{
    const r={room:selectedRoom,peer:'peer',name:'Alex',type:'transfer',file_name:'long'.repeat(28)+'.pdf',total:99999,bytes:100,status:'receiving',id:'transfer1'};
    window.__transfer=r;
    OchatProductivity.onEvent(r);await OchatProductivity.openTransfers();
  });
  const cancel=page.locator('.transfer-actions button').last();
  await cancel.focus();
  await page.evaluate(()=>OchatProductivity.onEvent({...window.__transfer,bytes:400}));
  assert.ok(await cancel.evaluate(n=>document.activeElement===n));
  assert.match(await el('transfer-center').textContent(),fr?/Réception/:/Receiving/);
  await close('transfer-center');
  await page.evaluate(()=>{
    window.__config=structuredClone(settings);
    window.__config.room_notifications={[selectedRoom]:{sound:false,snoozed_until:Date.now()+7200000}};
    document.getElementById('room-notifications-button').click();
  });
  await el('room-notifications-dialog').waitFor();
  await el('notification-snooze').selectOption('30');
  await el('notification-target').selectOption('channel');
  assert.equal(await el('notification-snooze').inputValue(),'keep');
  assert.doesNotMatch(await el('room-notifications-dialog').textContent(),/null|undefined/);
  assert.match(await page.locator('#room-notification-sound option').first().textContent(),fr?/désactivé/:/Off/);
  assert.match(await el('notification-effective').textContent(),fr?/En pause/:/Paused/);
  await snap('notification');await close('room-notifications-dialog');
  for(const [result,en,frText] of [['denied','denied','refusée'],['failed','Could not','Échec'],['unknown','cannot','non confirmée'],['requested','requested','demandé']]){
    await page.evaluate(async result=>{
      window.__permission=result;await document.getElementById('test-notification').onclick();
    },result);
    assert.ok((await el('notification-test-status').textContent()).includes(fr?frText:en));
  }
  await page.evaluate(()=>document.querySelector('#clear-history').click());
  await el('confirm-dialog').waitFor();
  assert.match(await el('confirm-title').textContent(),/Ochat Studio/);
  assert.ok(await page.locator('#confirm-dialog .close-dialog').evaluate(n=>document.activeElement===n));
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>__qaCalls.some(c=>c.command==='delete_history')),false);
  await page.evaluate(async()=>{
    const other=state.channels.find(c=>c.name==='projects');await selectTextChannel(other.id);
  });
  await el('timeline-state').waitFor();
  await el('message').fill('Draft after error');
  await page.evaluate(async()=>{window.__historyError=true;await loadRoom(selectedRoom);});
  assert.equal(await el('timeline-state').getAttribute('role'),'alert');
  await page.evaluate(()=>window.__historyError=false);await page.locator('#timeline-state button').click();
  await page.waitForSelector('#timeline-state[role=status]');
  assert.equal(await el('message').inputValue(),'Draft after error');
  await page.evaluate(()=>addMessage({id:'msg-live',type:'message',name:'Maya',peer:state.peers[0].id,text:'Hello',timestamp:Date.now(),room:selectedRoom,channel:selectedChannel()}));
  assert.equal(await el('timeline-state').count(),0);
  await page.evaluate(()=>document.querySelector('#leave-button').click());
  await el('confirm-dialog').waitFor();
  await page.evaluate(()=>selectRoom(rooms.find(r=>r.capacity===2).id));
  if(await el('confirm-dialog').isVisible())await el('confirm-action').click();
  assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>c.command==='leave_room')),false);
  console.log('Inheritance, notification responses, destructive actions and empty history OK');
}
async function run(){
  fs.mkdirSync(out,{recursive:true});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const engine=process.argv.includes('--webkit')?'webkit':'edge';
  let browser;
  try{
    browser=await(engine==='webkit'?webkit:chromium).launch({headless:true,...(engine==='edge'?{channel:process.env.OCHAT_QA_BROWSER||'msedge'}:{})});
    for(const [width,height,lang,theme] of [[480,520,'fr-FR','dark'],[1180,800,'en-US','light']]){
      const page=await browser.newPage({viewport:{width,height},timezoneId:lang==='fr-FR'?'Europe/Paris':'America/New_York',locale:lang,colorScheme:theme,reducedMotion:'reduce'});
      await page.clock.setFixedTime(new Date('2024-02-14T13:00:00Z'));
      const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6500);
      await page.addInitScript({content:'('+fixture.toString()+')("'+theme+'");('+bridge.toString()+')()'});
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.waitForFunction(()=>document.body.dataset.qaReady);await page.evaluate(()=>document.fonts.ready);
      await inspect(page,engine,lang);
      assert.deepEqual(errors,[]);
      console.log(engine,lang,width,'navigation passed');
      await page.close();
    }
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
