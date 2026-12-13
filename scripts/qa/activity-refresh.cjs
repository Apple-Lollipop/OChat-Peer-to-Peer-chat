/* Browser-only activity QA. All names, histories and commands are synthetic. */
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const output=path.resolve(process.env.OCHAT_QA_OUTPUT || path.join(__dirname,'../../releases/reports/activity-refresh'));
function activityFixture(){
  const original=window.__TAURI__.core.invoke;
  const room='10000000-0000-4000-8000-000000000001',dm='10000000-0000-4000-8000-000000000002';
  const channel='20000000-0000-4000-8000-000000000001',self='a'.repeat(64),maya='b'.repeat(64),noah='c'.repeat(64);
  const french=navigator.language.startsWith('fr');
  const now=Date.now();
  const event=(n,peer,name,text,age,extra={})=>({
    room,timestamp:now-age*60000,event:{type:'message',id:'40000000-0000-4000-8000-'+String(n).padStart(12,'0'),
      name,peer,text,channel,mentions:[{peer:self}],activity_seen:age>90,...extra}
  });
  const a=window.__activityTest={items:[
    event(1,maya,'Maya',french?'@Avery Tu peux voir la dernière version de la maquette ?':'@Avery Can you review the latest design?',4),
    event(3,noah,'Noah',french?'Les notes de la réunion sont dans #projects.':'I’ll bring the notes. Everything is in #projects.',20,{reply_to:{peer:self}}),
    {...event(4,maya,'Maya',null,42,{type:'missed_call'}),room:dm},
    event(5,'d'.repeat(64),'Léa Martin',french?'Merci pour tes retours ! On se retrouve demain.':'Thanks for the feedback! See you tomorrow.',1450,{reply_to:{peer:self}}),
    event(6,'e'.repeat(64),'Sam',french?'@Avery On valide cette version ?':'@Avery Should we go ahead with this version?',1480),
    event(7,'f'.repeat(64),'Jordan Lee',french?'Le compte rendu est disponible.':'The meeting notes are ready.',3160)
  ]};
  window.__TAURI__.core.invoke=async(command,args={})=>{
    if(command==='activity_items'){
      if(a.fail)throw new Error('test failure');
      const items=structuredClone(a.items);
      if(a.delay){a.delay=false;await new Promise(resolve=>a.resume=resolve);}
      return items;
    }
    if(command==='review_activity'){
      if(a.reviewFail)throw new Error('test failure');
      a.items.forEach(row=>row.event.activity_seen=true);a.reviews=(a.reviews||0)+1;return;
    }
    if(command==='message_by_id')return a.items.find(row=>row.event.id===args.reference.id);
    if(command==='list_friends' && a.empty)return [];
    return original(command,args);
  };
}

const view=width=>({width,height:width===480?520:width===360?640:800});
const row='.activity-entry',filter=kind=>'[data-activity-filter="'+kind+'"]';
async function checkGeometry(page){
  const issues=await page.locator('#activity-dialog').evaluate(dialog=>{
    const errors=[];
    const rect=dialog.getBoundingClientRect(),chrome=document.querySelector('.app-header').getBoundingClientRect();
    if(rect.top<chrome.bottom || rect.bottom>innerHeight || rect.left<0 || rect.right>innerWidth)errors.push('bounds');
    for(const node of [dialog,...dialog.querySelectorAll('.activity-toolbar,.activity-tools,.activity-filters,.activity-body,.activity-entry')]){
      if(node.scrollWidth>node.clientWidth+1)errors.push('overflow '+node.className);
    }
    for(const button of dialog.querySelectorAll('.activity-toolbar button:not([hidden]),#activity-query')){
      const {x,y,width,height}=button.getBoundingClientRect();
      if(height<32 || !button.contains(document.elementFromPoint(x+width/2,y+height/2)))errors.push('blocked '+(button.id||button.textContent));
      if(button.tagName==='BUTTON' && button.scrollWidth>button.clientWidth+1)errors.push('clipped '+button.textContent);
    }
    return errors;
  });
  assert.deepEqual(issues,[]);
}
async function run(browser,theme,language){
  const page=await browser.newPage({viewport:view(1180),locale:language==='fr'?'fr-FR':'en-US',colorScheme:theme,reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  const capture=async name=>{
    await page.mouse.move(2,2);
    await page.screenshot({path:path.join(output,[theme,language,page.viewportSize().width,name].join('-')+'.png')});
  };
  await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+activityFixture.toString()+')();'});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady);
  assert.equal(await page.evaluate(()=>window.__qaError),undefined);
  const open=async()=>{
    if(page.viewportSize().width<900)await page.click('#navigation-toggle');
    await page.click('#activity-button');
    await page.locator('#activity-dialog[open]').waitFor();
    await page.waitForFunction(()=>!activityFlight);
  };
  const count=async n=>assert.equal(await page.locator(row).count(),n);
  const key=name=>page.keyboard.press(name);
  const query=page.locator('#activity-query');
  await page.fill('#message','Keep this draft');
  assert.equal(await page.locator('#activity-button').getAttribute('data-count'),'1');
  await open();
  await count(7);
  assert.equal(await page.textContent('#activity-title'),language==='fr'?'Activité':'Activity');
  assert.equal(await page.textContent('#activity-count'),'4');
  assert.equal(await page.locator('#activity-button').getAttribute('data-count'),'4');
  assert.equal(await page.locator('#review-activity span').textContent(),language==='fr'?'Tout marquer comme lu':'Mark all as read');
  for(const width of [1600,1180,780,480,360]){
    await page.setViewportSize(view(width));await checkGeometry(page);await capture('feed');
  }
  const width=theme==='dark'?480:1180;
  await page.setViewportSize(view(width));
  await page.click('#activity-dialog .close-dialog');
  await page.waitForFunction(()=>document.activeElement?.id===(innerWidth<900?'navigation-toggle':'activity-button'));
  await open();
  for(const [kind,n] of [['mention',3],['reply',2],['call',1],['request',1],['all',7]]){
    await page.click(filter(kind));await count(n);
    assert.equal(await page.getAttribute(filter(kind),'aria-pressed'),'true');
    await checkGeometry(page);
    if(kind!=='all')await capture(kind);
  }
  await page.click('#activity-new-only');await count(4);
  await page.click(filter('reply'));await count(1);
  await page.click('#activity-new-only');await count(2);
  await query.fill('lea studio');await count(1);
  assert.equal(await page.textContent('.activity-author'),'Léa Martin');
  await capture('search');
  await query.fill('no-such-result');await count(0);
  assert.ok(await page.locator('#activity-reset').isVisible());
  await capture('no-results');
  await key('Escape');assert.equal(await query.inputValue(),'');await count(2);
  await query.fill('absent');await page.click('#activity-reset');await count(7);
  await page.locator(filter('all')).focus();await key('ArrowRight');await count(3);
  await key('End');await count(1);await key('Home');await count(7);
  await key('ArrowDown');await key('End');
  assert.ok(await page.locator(row).last().evaluate(node=>node===document.activeElement));
  assert.ok(await page.locator('.activity-body').evaluate(node=>node.scrollTop>0));
  await checkGeometry(page);
  await page.evaluate(()=>refreshActivity());
  assert.ok(await page.locator(row).last().evaluate(node=>node===document.activeElement));
  await key('Control+f');assert.ok(await query.evaluate(node=>node===document.activeElement));
  await query.fill('maya general');await count(1);await key('Enter');
  await page.waitForFunction(()=>document.querySelector('.message-target')?.dataset.messageId?.endsWith('001'));
  assert.equal(await page.inputValue('#message'),'Keep this draft');
  await open();await page.click(filter('reply'));await page.locator(row).first().click();
  await page.waitForFunction(()=>document.querySelector('[data-message-id$="003"]')?.classList.contains('message-target'));
  await open();await page.click(filter('call'));await page.locator(row).click();
  await page.waitForFunction(()=>selectedRoom.endsWith('002'));
  assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>['start_call','accept_call'].includes(c.command))),false);
  await open();await page.click(filter('request'));await page.locator(row).press('Enter');
  await page.waitForFunction(()=>document.activeElement?.closest('#received-friend-list .friend-row')?.dataset.peer==='c'.repeat(64));
  assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>c.command==='respond_friend')),false);
  await open();
  await page.evaluate(()=>{window.__activityTest.reviewFail=true;});
  await page.click('#review-activity');await page.locator('#activity-feedback').waitFor();
  assert.equal(await page.textContent('#activity-count'),'4');
  await page.evaluate(()=>{window.__activityTest.reviewFail=false;});
  await page.click('#activity-feedback button');await page.locator('#activity-feedback').waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelector('#activity-count').textContent==='1');
  await page.click('#activity-new-only');await count(1);
  assert.ok(await page.locator('[data-kind=request]').isVisible());
  assert.ok(await page.locator('#review-activity').isHidden());
  await capture('pending');
  await page.click('#activity-new-only');
  await page.evaluate(async()=>{window.__activityTest.fail=true;await refreshActivity();});
  await page.locator('#activity-feedback').waitFor();await count(7);
  await page.evaluate(()=>{window.__activityTest.fail=false;});
  await page.click('#activity-feedback button');await page.locator('#activity-feedback').waitFor({state:'hidden'});
  // An older read can complete after the native review command.
  await page.evaluate(async()=>{
    const a=window.__activityTest;
    a.items[0].event.activity_seen=false;await refreshActivity();
    a.delay=true;refreshActivity();
  });
  await page.click('#review-activity');
  await page.waitForFunction(()=>window.__activityTest.reviews===2);await page.evaluate(()=>window.__activityTest.resume());
  await page.waitForFunction(()=>!activityFlight && !activityReview);
  assert.equal(await page.textContent('#activity-count'),'1');
  await page.evaluate(async()=>{
    const a=window.__activityTest;
    a.items=Array.from({length:200},(_,i)=>({...a.items[0],event:{...a.items[0].event,id:String(i),name:i?'A'.repeat(110):'Search',text:'Hi ||hidden note|| '+i,activity_seen:false}}));
    await refreshActivity();
  });
  await count(201);await checkGeometry(page);
  assert.equal(await page.locator('.activity-author').nth(1).textContent(),'Search');
  assert.equal(await page.locator('#activity-button').getAttribute('data-count'),'99+');
  assert.ok(!(await page.textContent('#activity-results')).includes('hidden note'));
  await page.setViewportSize(view(360));await checkGeometry(page);await capture('long');
  await page.evaluate(async()=>{
    window.__activityTest.empty=true;window.__activityTest.items=[];
    await refreshFriends();await refreshActivity();
  });
  await count(0);assert.ok(await page.locator('#activity-empty').isVisible());
  assert.equal(await page.locator('#activity-button').getAttribute('data-count'),null);
  for(const size of [480,1180]){
    await page.setViewportSize(view(size));await checkGeometry(page);await capture('empty');
  }
  await key('Escape');await page.waitForFunction(()=>!document.querySelector('#activity-dialog').open);
  await page.waitForFunction(()=>document.activeElement?.id==='activity-button');
  await open();await query.fill('private');
  await page.evaluate(async()=>{
    const a=window.__activityTest;
    a.items=[{room:selectedRoom,event:{type:'message',name:'Test',text:'private',peer:'test',id:'late'}}];
    a.delay=true;const flight=refreshActivity();
    await lockAccount();a.resume();await flight;
  });
  assert.equal(await query.inputValue(),'');await count(0);
  assert.ok(await page.locator('#activity-dialog').isHidden());
  assert.deepEqual(errors,[]);
  console.log(theme,language,'OK');
  await page.close();
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    for(const [theme,language] of [['dark','fr'],['light','en'],['light','fr'],['dark','en']])await run(browser,theme,language);
  }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
