/* Edge, synthetic IPC and fictional participants only. */
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const output=path.resolve(process.env.OCHAT_QA_OUTPUT || path.join(__dirname,'../../releases/reports/inspector'));
const widths=[480,780,1000,1180,1440,1600];
const labels={fr:['Membres','Épingles','Rechercher','Fichiers'],en:['Members','Pins','Search','Files']};
const panels=['details-dialog','collection-dialog','search-dialog','collection-dialog'];
const viewport=width=>({width,height:width===480?520:800});
const nav='dialog[open] .inspector-tabs';
const tabs=nav+' [data-inspector-target]';
const close=nav+' .inspector-close';

function inspectorFixture(){
  const invoke=window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke=async (command,args)=>{
    if(command==='save_workspace')return args.workspace;
    if(command==='search_history')return {entries:[],offset:0,total:0};
    if(command==='message_updates' && window.__qaDelayPins){
      window.__qaDelayPins=false;
      return new Promise(resolve=>{window.__qaFinishPins=()=>resolve([]);});
    }
    if(command==='shared_items' && window.__qaFinishPins){
      return [{room:args.room,timestamp:Date.now(),event:{type:'file_offered',name:'Avery',peer:'a'.repeat(64),offer:{name:'example.png',size:233}}}];
    }
    return invoke(command,args);
  };
}
async function check(page,lang,index,expectedWidth){
  await page.locator('#'+panels[index]+'[open] .inspector-tabs').waitFor();
  await page.waitForFunction(([selector,label])=>document.querySelector(selector)?.textContent===label,[nav+' [aria-current]',labels[lang][index]]);
  const bar=page.locator(nav);
  assert.equal(await bar.count(),1);
  assert.deepEqual(await page.locator(tabs).allTextContents(),labels[lang]);
  assert.equal(await page.locator(close).getAttribute('aria-label'),lang==='fr'?'Fermer le panneau':'Close panel');
  const metrics=await bar.evaluate(row=>{
    const header=document.querySelector('.app-header'),panel=row.closest('dialog');
    const region=panel.getBoundingClientRect(),chrome=header.getBoundingClientRect();
    const controls=[...row.querySelectorAll('button')].map(button=>{
      const {x,y,width,height}=button.getBoundingClientRect();
      const hit=button.contains(document.elementFromPoint(x+width/2,y+height/2));
      return {x,y,width,height,hit,clipped:button.scrollWidth>button.clientWidth+1};
    });
    return {controls,chrome:chrome.bottom,top:region.top,width:region.width,bottom:region.bottom,
      modal:panel.matches(':modal'),hasHeader:panel.contains(header),overflow:panel.scrollWidth-panel.clientWidth,
      titlebarHit:header.contains(document.elementFromPoint(innerWidth-16,chrome.height/2))};
  });
  const {width,height}=page.viewportSize();
  assert.equal(metrics.modal,index===0 && width<1180);
  assert.equal(metrics.hasHeader,metrics.modal);
  assert.ok(metrics.titlebarHit,'Window controls remain clickable');
  assert.ok(metrics.chrome>=30 && Math.abs(metrics.top-metrics.chrome)<1,JSON.stringify(metrics));
  assert.equal(metrics.bottom,height);
  assert.equal(metrics.width,expectedWidth ?? (width<1180?360:260));
  assert.ok(metrics.overflow<=1,'No horizontal overflow');
  assert.equal(metrics.controls.length,5);
  for(const control of metrics.controls){
    assert.ok(control.hit && !control.clipped && control.y>=metrics.chrome+4 && control.height>=32,JSON.stringify(control));
  }
  const [a,b,c,d]=metrics.controls;
  assert.equal(a.y,b.y);assert.equal(c.y,d.y);
  if(metrics.width===260){assert.equal(a.x,c.x);assert.equal(b.x,d.x);assert.ok(a.y<c.y);}
  if(metrics.width>=360)assert.equal(a.y,c.y);
}
async function closed(page){
  await page.waitForFunction(()=>!document.querySelector('dialog[open] .inspector-tabs') && document.activeElement?.id==='details-toggle');
  assert.equal(await page.locator('.app-header').count(),1);
  assert.equal(await page.locator('dialog .app-header').count(),0);
  assert.equal(await page.inputValue('#message'),'Draft in progress');
}
async function run(browser,lang,theme){
  const page=await browser.newPage({viewport:viewport(480),locale:lang==='fr'?'fr-FR':'en-US',colorScheme:theme,reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+inspectorFixture.toString()+')();'});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady);
  assert.equal(await page.evaluate(()=>window.__qaError),undefined);
  const capture=name=>page.screenshot({path:path.join(output,lang+'-'+name+'.png')});
  const open=()=>page.click('#details-toggle');
  const tab=index=>page.locator(tabs).nth(index);
  const key=name=>page.keyboard.press(name);
  await page.fill('#message','Draft in progress');
  for(const width of widths){
    await page.setViewportSize(viewport(width));
    await open();await check(page,lang,0);
    await page.mouse.move(8,8);
    await capture(width+'-members');
    for(const index of [1,3,2,0]){
      await tab(index).click();await check(page,lang,index);
      if(width===480 || width===1180){
        if(index===1 || index===3){
          const title=index===1?['Messages épinglés','Pinned messages']:['Fichiers et liens partagés','Shared files & links'];
          assert.equal(await page.textContent('#collection-title'),title[lang==='fr'?0:1]);
          assert.equal(await page.textContent('#collection-status'),lang==='fr'?'Aucun élément':'0 items');
        }
        if(index===2){
          assert.equal(await page.textContent('#search-channel option:first-child'),lang==='fr'?'Tous les salons':'All channels');
          await page.fill('#search-query','example');await key('Enter');
          await page.waitForFunction(()=>document.querySelector('#search-status').textContent.startsWith(document.documentElement.lang==='fr'?'Aucun':'No saved'));
        }
        if(index){await page.mouse.move(8,8);await capture(width+'-'+labels.en[index].toLowerCase());}
      }
    }
    await page.click(close);await closed(page);
    await key('Enter');await check(page,lang,0);
    for(const [direction,trigger,index] of [['ArrowRight','Enter',1],['End','Space',3],['ArrowLeft','Enter',2],['Home','Space',0]]){
      await key(direction);await key(trigger);await check(page,lang,index);
      assert.ok(await tab(index).evaluate(node=>node===document.activeElement));
    }
    await key('End');await key('Tab');assert.ok(await page.locator(close).evaluate(node=>node===document.activeElement));
    await key('Enter');await closed(page);
    await open();await tab(1).click();await tab(2).click();await key('Escape');await closed(page);
    if(width===480 || width===1180){
      for(const index of [1,2,3]){
        await open();await tab(index).click();await check(page,lang,index);
        await page.click(close);await closed(page);
        await open();await tab(index).click();
        await page.locator(close).press('Space');await closed(page);
      }
    }
    console.log(lang,width,'OK');
  }
  // Pins and Files share a dialog. A late response must not replace the active tab.
  await open();
  await page.evaluate(()=>{window.__qaDelayPins=true;});
  await tab(1).click();
  await page.waitForFunction(()=>typeof window.__qaFinishPins==='function');
  await tab(3).click();
  const file=page.locator('#collection-results .collection-item strong');
  assert.equal(await file.textContent(),'example.png');
  await page.evaluate(()=>{window.__qaFinishPins();delete window.__qaFinishPins;});
  await page.waitForFunction(()=>!document.querySelector('#pinned-messages-button').disabled);
  await check(page,lang,3);
  assert.deepEqual(await file.allTextContents(),['example.png']);
  await page.click(close);await closed(page);
  // Change between the viewport modal and the dock while the inspector owns focus.
  await open();
  for(const width of [1000,480,1180,1600]){
    await page.setViewportSize(viewport(width));
    await page.waitForFunction(()=>document.querySelector('#details-dialog').matches(':modal')===(innerWidth<1180));
    await check(page,lang,0);
  }
  const handle=page.locator('#details-dialog .resize-panel');
  await page.setViewportSize(viewport(1260));
  await page.waitForFunction(()=>document.querySelector('#details-dialog .resize-panel').getAttribute('aria-valuemax')==='340');
  await handle.press('End');await check(page,lang,0,340);
  await handle.press('Home');await check(page,lang,0,260);
  await page.setViewportSize(viewport(1600));
  await page.waitForFunction(()=>document.querySelector('#details-dialog .resize-panel').getAttribute('aria-valuemax')==='420');
  await handle.focus();await key('End');await check(page,lang,0,420);await capture('1600-wide');
  await key('ArrowRight');await check(page,lang,0,410);
  await key('Home');await check(page,lang,0,260);
  const rect=await handle.boundingBox();
  await page.mouse.move(rect.x+2,rect.y+100);await page.mouse.down();
  await page.mouse.move(rect.x-98,rect.y+100,{steps:5});await page.mouse.up();
  await check(page,lang,0,360);
  await tab(3).click();await check(page,lang,3,360);
  await page.locator('#collection-dialog .resize-panel').press('Home');await check(page,lang,3,260);
  await page.click(close);await closed(page);
  await page.evaluate(()=>{
    const more=Array.from({length:44},(_,i)=>({id:(i+1).toString(16).padStart(64,'0'),name:i?'Member '+i:'Search',online:false}));
    state.members=[...state.members,...more];render();
  });
  for(const width of [1600,480]){
    await page.setViewportSize(viewport(width));
    await open();await check(page,lang,0);
    assert.equal(await page.locator('#members .member-you').allTextContents().then(x=>x.filter(Boolean).join()),lang==='fr'?'vous':'you');
    assert.ok(await page.locator('#members .member-name').getByText('Search',{exact:true}).count(),'Preserve names');
    const panel=page.locator('#details-dialog');
    assert.ok(await panel.evaluate(n=>n.scrollHeight>2*n.clientHeight));
    await page.locator('#members .member-profile').last().focus();
    assert.ok(await panel.evaluate(n=>n.scrollTop>n.clientHeight));
    await check(page,lang,0);await capture(width+'-scrolled');
    await page.click(close);await closed(page);
  }
  assert.deepEqual(errors,[]);
  await page.close();
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    await run(browser,'fr','dark');
    await run(browser,'en','light');
  }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
