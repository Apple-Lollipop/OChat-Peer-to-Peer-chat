// Exercise real layout, transitions and navigation over disposable chat data.
// Deliberately keep animations enabled for the first half of each run.
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const {mobileBridge}=require('./mobile-chat.cjs');
const path=require('node:path');
const output=path.resolve(__dirname,'../../target');
const take=process.env.OCHAT_MOBILE_PREVIEWS==='1';

async function run(browser,ios) {
  const name=ios?'ios':'android';
  const page=await browser.newPage({locale:'fr-FR',hasTouch:true,isMobile:true,
    viewport:{width:393,height:852},colorScheme:'light',reducedMotion:'no-preference',
    userAgent:ios?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148':
      'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Mobile Safari/537.36'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(6000);
  const still=()=>page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity)
      .map(a=>a.finished.catch(()=>{})));
  });
  const shot=async label=>{await still();if(take)await page.screenshot({path:path.join(output,'shell-'+name+'-'+label+'.png')});};
  const animation=id=>page.locator('#'+id).evaluate(el=>getComputedStyle(el).animationName);
  const swipe=async (x,end)=>page.evaluate(([x,end])=>{
    const surface=document.querySelector('#navigation-dialog[open]') || document.querySelector('#timeline');
    for (const [type,clientX] of [['touchstart',x],['touchmove',(x+end)/2],['touchend',end]]) {
      const touch={clientX,clientY:218,identifier:1};
      const event=new Event(type,{bubbles:true});
      Object.assign(event,{touches:type==='touchend'?[]:[touch],changedTouches:[touch]});
      surface.dispatchEvent(event);
    }
  },[x,end]);
  const fit=async ids=>{
    await still();
    const outside=await page.evaluate(ids=>{
      const css=getComputedStyle(document.body), problems=[];
      if (document.documentElement.scrollWidth>innerWidth) problems.push(['viewport',document.documentElement.scrollWidth]);
      for(const id of ids){
        const node=document.getElementById(id);
        const box=node.getBoundingClientRect();
        if(box.left<parseFloat(css.paddingLeft)-1 || box.right>innerWidth-parseFloat(css.paddingRight)+1 ||
           box.top<parseFloat(css.paddingTop)-1 || box.bottom>innerHeight-parseFloat(css.paddingBottom)+1 ||
           box.width<43.9 || box.height<43.9 ||
           !node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)))
          problems.push([id,box.toJSON()]);
      }
      return problems;
    },ids);
    assert.deepEqual(outside,[],name+' '+JSON.stringify(page.viewportSize())+' '+JSON.stringify(outside));
  };
  function selectDirect() {
    const core=window.__TAURI__.core,invoke=core.invoke;
    core.invoke=async(command,args)=>{
      if(command==='open_direct')return (await invoke('list_friends')).find(person=>person.peer===args.peer).direct_room;
      return invoke(command,args);
    };
  }
  try {
    await page.addInitScript({content:'window.__OCHAT_IOS__='+ios+';('+fixture.toString()+')("system");('+mobileBridge.toString()+')();('+selectDirect.toString()+')();'});
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForFunction(()=>window.__qaError||document.body.dataset.qaReady);
    assert.equal(await page.evaluate(()=>window.__qaError),undefined);
    if(ios)await page.addStyleTag({content:'.ochat-ios{--ios-top:59px;--ios-bottom:34px}@media(orientation:landscape){.ochat-ios{--ios-top:0px;--ios-left:59px;--ios-right:59px;--ios-bottom:21px}}'});
    const header=['navigation-toggle','conversation-identity','encryption-info','search-button','details-toggle','room-actions-toggle'];
    for (const [width,height] of [[320,640],[360,740],[393,852],[852,393],[393,852]]) {
      await page.setViewportSize({width,height});
      await fit(header);
      if(take) await shot('group-'+width);
    }
    await page.fill('#message','Brouillon du groupe');
    await page.tap('#room-actions-toggle');
    assert.match(await animation('room-actions-dialog'),/mobile-sheet-in/);
    await shot('sheet');
    await page.keyboard.press('Escape');
    await page.tap('#composer-add');
    assert.match(await animation('composer-add-menu'),/mobile-menu-in/);
    await page.tap('#composer-add');
    await swipe(118,256);
    assert.equal(await page.isVisible('#navigation-dialog'),false);
    await swipe(7,170);
    await page.waitForSelector('#navigation-dialog[open]');
    assert.match(await animation('navigation-dialog'),/mobile-drawer-in/);
    await fit(['spaces-groups','friends-button','lock-button','settings-button']);
    await shot('drawer');
    const before=await page.locator('#spaces-groups').boundingBox();
    await page.tap('#friends-button');
    await fit(['spaces-directory','spaces-direct-add','friends-button','spaces-groups']);
    assert.deepEqual(await page.locator('#spaces-groups').boundingBox(),before);
    await shot('drawer-friends');
    await swipe(280,70);
    await page.waitForSelector('#navigation-dialog',{state:'hidden'});
    assert.equal(await page.inputValue('#message'),'Brouillon du groupe');
    await page.tap('#navigation-toggle');
    await page.tap('#friends-button');
    await page.tap('#spaces-directory');
    await fit(['navigation-toggle','add-friend-toggle','copy-contact-id']);
    await shot('friends');
    await page.tap('#accepted-friend-list .friend-message');
    await page.waitForFunction(()=>document.body.dataset.conversationKind==='direct');
    await fit([...header,'voice-button']);
    await shot('direct');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.tap('#navigation-toggle');
    assert.equal(await animation('navigation-dialog'),'none');
    await page.tap('#settings-button');
    await page.waitForSelector('#settings-dialog[open]');
    for (const section of ['account','audio','notifications','storage','profile']){
      await page.selectOption('#settings-section',section);
      const panel='#settings-panel-'+section;
      await page.waitForSelector(panel);
      await shot(section);
      const width=await page.locator(panel).evaluate(el=>el.scrollWidth-el.clientWidth);
      assert.ok(width<=2,section+' overflows by '+width+'px');
    }
    assert.deepEqual(errors,[]);
    console.log('Passed',name,'navigation, swipe, settings, menus, hit targets, reduced motion and drafts');
  } catch(e) {
    if(take) await page.screenshot({path:path.join(output,'shell-'+name+'-error.png')});
    console.log(errors);throw e;
  } finally {await page.close();}
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    for(const ios of [true,false]){
      if(!ios && process.platform!=='win32')continue;
      const browser=await (ios?webkit:chromium).launch(ios?{}:{channel:'msedge'});
      try {await run(browser,ios);} finally {await browser.close();}
    }
  } finally {server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
