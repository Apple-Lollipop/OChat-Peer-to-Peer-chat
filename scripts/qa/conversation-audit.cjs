/* Synthetic desktop UI. No external services, devices or profile. */
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {server,fixture}=require('./visual.cjs');
const path=require('node:path');
const fs=require('node:fs');
const out=path.resolve(__dirname,'../../releases/reports/implementation-008');
function bridge(){
  const original=window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke=async (command,args={})=>{
    if(command==='save_workspace')return args.workspace;
    if(command==='thread_history'){
      const entries=await original('history',{room:args.room});
      if(window.__many)return {entries:Array.from({length:50},(_,i)=>entries[i%entries.length]),total:50};
      return {entries,total:3};
    }
    if(command==='send_text'){
      if(window.__failSend)throw new Error('Try again.');
      if(window.__waitSend)await new Promise(r=>window.__finishSend=r);
      return;
    }
    const value=await original(command,args);
    if(command==='history'&&args.page)return {entries:value,before:null,after:null};
    return value;
  };
}
async function inspect(page){
  const msg=page.locator('#message'),field=page.locator('#thread-message');
  const reply=page.locator('#thread-composer button[type=submit]');
  async function thread(i){
    await page.locator('#timeline article.message').nth(i).click({button:'right'});
    await page.click('#message-tools-actions button:nth-child(3)');
    await field.waitFor();
    await page.waitForFunction(()=>document.querySelector('#thread-messages article'));
  }
  async function close(){
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('#thread-dialog[open]'));
  }
  await msg.fill('Main');
  await thread(0);
  await field.fill('First');
  await close();
  await thread(1);
  assert.equal(await field.inputValue(),'');
  await field.fill('Second');
  await close();
  await thread(0);
  assert.equal(await field.inputValue(),'First');
  assert.equal(await msg.inputValue(),'Main');
  assert.ok(await reply.evaluate(b=>{
    const r=b.getBoundingClientRect();
    return r.bottom<=innerHeight&&r.top>0&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }),'entire send button must be visible');
  await page.evaluate(()=>window.__failSend=true);
  await reply.click();
  await page.waitForSelector('#toast .notification-card');
  assert.equal(await field.inputValue(),'First');
  await page.evaluate(()=>{window.__failSend=false;window.__waitSend=true;window.OchatInteractions.reset()});
  await reply.click();
  await page.waitForFunction(()=>window.__finishSend);
  await field.fill('Next');
  await page.evaluate(()=>window.__finishSend());
  await page.waitForFunction(()=>!document.querySelector('#thread-composer button[type=submit]').disabled);
  assert.equal(await field.inputValue(),'Next');
  await page.evaluate(()=>window.__waitSend=false);
  await reply.click();
  await page.waitForFunction(()=>!document.querySelector('#thread-message').value);
  await close();await thread(1);assert.equal(await field.inputValue(),'Second');
  await close();
  await page.evaluate(()=>window.__many=true);
  await thread(0);
  await field.fill('Long response '.repeat(400));
  await page.waitForFunction(()=>document.querySelectorAll('#thread-messages article').length===50);
  await page.evaluate(()=>document.querySelector('#thread-messages').scrollTop=77);
  const position=await page.locator('#thread-messages').evaluate(n=>n.scrollTop);
  assert.ok(position>0);
  assert.ok(await reply.evaluate(b=>b.getBoundingClientRect().bottom<=innerHeight));
  await page.locator('#thread-messages article button').first().evaluate(n=>n.click());
  await page.locator('.thread-return').click();
  await field.waitFor();
  await page.waitForFunction(()=>document.querySelector('#thread-messages').scrollTop===77);
  assert.equal((await field.inputValue()).length,5600);
  await page.locator('.discard-thread-reply').click();
  assert.ok(await page.locator('#confirm-dialog .close-dialog').evaluate(n=>n===document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal((await field.inputValue()).length,5600);
  await page.locator('.discard-thread-reply').click();
  await page.click('#confirm-action');await page.waitForFunction(()=>!document.querySelector('#thread-message').value);
  await field.fill('Targeted cleanup');
  await page.evaluate(()=>OchatWorkspace.discardThreadDrafts(selectedRoom,selectedChannel()));
  await page.waitForFunction(()=>!document.querySelector('#thread-dialog[open]'));
  assert.equal(await page.locator('#thread-context').getAttribute('title'),'');
  await thread(0);assert.equal(await field.inputValue(),'');
  await field.fill('Another draft');
  await close();
  await page.evaluate(()=>OchatWorkspace.reset());
  await thread(0);assert.equal(await field.inputValue(),'');
  await close();
}
async function sizes(page){
  await page.evaluate(()=>{
    document.querySelector('#room-title').textContent='# organisation-du-prochain-événement';
    document.querySelector('#conversation-kind').textContent='Préparation du prochain événement communautaire de décembre';
  });
  const widths=[480,490,500,510,520,530,540,550,560,570,580,590,600,610,620,630,640,650,651,660,700,780,800,860,898,899,900,901,920,940,960,980,1000,1024,1060,1100,1180,1200,1280,1366,1440,1600,1920];
  for(const width of widths){
    await page.setViewportSize({width,height:520});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const errors=await page.evaluate(()=>{
      const bad=[];
      for(const id of ['window-close','voice-button','search-button','details-toggle','room-actions-toggle','emoji-button','gif-button','voice-message-button','composer-add']){
        const el=document.getElementById(id),r=el.getBoundingClientRect();
        if(!r.width||r.left<-.1||r.right>innerWidth+.1||r.bottom>innerHeight)bad.push([id,'bounds']);
        for(const [x,y] of [[.5,.5],[.25,.25],[.25,.75],[.75,.25],[.75,.75]]){
          const hit=document.elementFromPoint(r.x+r.width*x,r.y+r.height*y);
          if(!el.contains(hit))bad.push([id,x,y,hit?.id||hit?.className]);
        }
      }
      return bad;
    });
    assert.deepEqual(errors,[],'width '+width+' '+JSON.stringify(errors));
  }
  await page.setViewportSize({width:480,height:520});
  await page.click('#room-actions-toggle');
  await page.waitForSelector('#room-actions-dialog[open]');
  await page.keyboard.press('Escape');
}
async function run(){
  fs.mkdirSync(out,{recursive:true});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const engine=process.argv.includes('--webkit')?'webkit':'edge';
  let browser;
  try{
    browser=await(engine==='webkit'?webkit:chromium).launch({headless:true,...(engine==='edge'?{channel:process.env.OCHAT_QA_BROWSER||'msedge'}:{})});
    for(const [width,height,lang,theme] of [[480,520,'fr-FR','dark'],[1180,800,'en-US','light']]){
      const page=await browser.newPage({viewport:{width,height},locale:lang,colorScheme:theme,reducedMotion:'reduce'});
      const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(4500);
      await page.addInitScript({content:'('+fixture.toString()+')("'+theme+'");('+bridge.toString()+')()'});
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.waitForFunction(()=>document.body.dataset.qaReady);await page.evaluate(()=>document.fonts.ready);
      await inspect(page);
      await sizes(page);
      assert.deepEqual(errors,[]);
      console.log(engine,lang,width,'thread and geometry passed');
      await page.close();
    }
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
