/* Synthetic drafts only. The local dictionary is a stub here. The real
   dictionary and IPC argument checks have separate Rust tests. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');

function mock(fallback){
  if(fallback)HTMLTextAreaElement.prototype.createValueRange=undefined;
  const original=window.__TAURI__.core.invoke;
  window.calls=[];
  window.__TAURI__.core.invoke=async(command,args={})=>{
    if(command!=='spellcheck')return original(command,args);
    calls.push(args);
    const mistakes={bonjor:['bonjour','bonsoir'],orthogrpahe:['orthographe'],heloo:['hello','help'],zzzz:[]};
    if(window.delay)await new Promise(resolve=>window.release=resolve);
    return args.words.filter(word=>Object.hasOwn(mistakes,word)).map(word=>({word,suggestions:args.suggest?mistakes[word]:[]}));
  };
}
async function run(browser,language,width,fallback,output=path.resolve('releases/reports/spelling')){
  fs.mkdirSync(output,{recursive:true});
  const theme=language==='fr'?'dark':'light',height=width<600?550:760;
  const page=await browser.newPage({viewport:{width,height},colorScheme:theme,locale:language==='fr'?'fr-FR':'en-US',reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors=[],network=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{if(/^https?:/.test(req.url()) && !req.url().startsWith('http://127.0.0.1:'))network.push(new URL(req.url()).host);});
  await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+mock.toString()+')('+fallback+');'});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
  await page.evaluate(async lang=>{
    window.OchatI18n.use(lang);
    if(lang==='en')await selectRoom(allRooms().find(r=>r.capacity===2).id);
  },language);
  const get=id=>page.locator('#'+id),message=get('message'),menu=page.locator('.spelling-menu');
  const screenshot=name=>page.screenshot({path:path.join(output,[language,width,fallback?'fallback':'native',name].join('-')+'.png')});
  const waitMarks=n=>page.waitForFunction(expected=>(CSS.highlights?.get('ochat-spelling')?.size??document.querySelectorAll('.spelling-marks span').length)===expected,n);
  const rightClick=async()=>{
    const point=await page.evaluate(()=>{
      const range=CSS.highlights?.get('ochat-spelling')?.values().next().value??document.querySelector('.spelling-marks span');
      const r=range.getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    });
    await page.mouse.click(point.x,point.y,{button:'right'});
    try{await menu.locator('button').first().waitFor();}
    catch(error){
      console.error('Spelling menu failed at',point,await page.evaluate(({x,y})=>({
        element:document.elementFromPoint(x,y)?.id,focus:document.activeElement?.id,
        lastCheck:window.calls.at(-1),menu:document.querySelector('.spelling-menu')?.textContent
      }),point));
      await screenshot('failed-menu');
      throw error;
    }
    assert(await menu.evaluate(panel=>{
      const r=panel.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && r.top>=32 && r.bottom<=innerHeight;
    }));
  };
  const bad=language==='fr'?'bonjor':'heloo',good=language==='fr'?'bonjour':'hello';
  assert(await page.evaluate(()=>[...document.querySelectorAll('input[type=password],#message,#edit-message-text,#thread-message,#invitation-input,#import-key')].every(e=>!e.spellcheck)));
  await message.fill('❤️ '+bad+' !');
  await waitMarks(1);
  assert.deepEqual(await page.evaluate(()=>calls),[{language,words:[bad],suggest:false}]);
  await rightClick();
  await screenshot('menu');
  assert.equal(await menu.locator('button').first().textContent(),good);
  assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{language,words:[bad],suggest:true});
  await menu.locator('button').first().click();
  assert.equal(await message.inputValue(),'❤️ '+good+' !');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await message.inputValue(),'❤️ '+bad+' !');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await message.inputValue(),'❤️ '+good+' !');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await message.inputValue(),'❤️ '+bad+' !');
  await waitMarks(1);
  await message.evaluate(el=>el.setSelectionRange(4,4));
  await page.keyboard.press('Shift+F10');
  await menu.locator('button').first().waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert(!await menu.count());
  assert.equal(await message.inputValue(),'❤️ '+bad+' !');
  await page.evaluate(()=>beginReply({id:'msg-reply',peer:'test',name:'Maya',text:'Hi',room:selectedRoom}));
  await message.fill(bad+' '+bad+' @Noah https://example.test/a address@example.org ochat:token #general :emoji: '+
    '\x60code block\x60 abc1 word_name '+ 'z'.repeat(49));
  await waitMarks(2);
  assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{language,words:[bad],suggest:false});
  assert.equal(await get('reply-draft').isVisible(),true);
  await get('cancel-reply').click();
  if(width>900){
    // Two batches including one decomposed accent, a variation selector
    // and a long unbroken token that the command must never receive.
    const words=Array.from({length:270},(_,i)=>'word'+String.fromCharCode(97+Math.floor(i/26),97+(i%26)));
    const offset=await page.evaluate(()=>calls.length);
    await message.fill([...words,'e\u0301cole','❤️','x'.repeat(49)].join(' '));
    await page.waitForFunction(count=>calls.length>=count+2,offset);
    const chunks=await page.evaluate(index=>calls.slice(index),offset);
    assert.deepEqual(chunks.map(chunk=>chunk.words.length),[256,15]);
    assert.deepEqual(chunks.flatMap(chunk=>chunk.words),[...words,'école'].sort());
  }
  await message.fill('');
  await waitMarks(0);
  const edit=get('edit-message-text');
  await page.evaluate(()=>show('edit-message-dialog'));
  await edit.fill(language==='fr'?'J’ai appris l’orthogrpahe aujourd’hui.':'A quick heloo.');
  await waitMarks(1);
  if(language==='fr')assert.deepEqual(await page.evaluate(()=>calls.at(-1).words),['ai','appris','aujourd’hui','orthogrpahe']);
  if(fallback){
    const bounds=await edit.evaluate(el=>{
      const style=getComputedStyle(el),box=el.getBoundingClientRect();
      const mark=document.querySelector('.spelling-marks span').getBoundingClientRect();
      const pen=document.createElement('canvas').getContext('2d');
      pen.font=style.fontSize+' '+style.fontFamily;
      const prefix=el.value.split('orthogrpahe')[0];
      return {x:mark.left,expected:box.left+el.clientLeft+parseFloat(style.paddingLeft)+pen.measureText(prefix).width};
    });
    assert.ok(Math.abs(bounds.x-bounds.expected)<3,JSON.stringify(bounds));
  }
  if(language==='fr'){
    // This selection includes the elided prefix. The underline covers only
    // the word to be corrected, regardless of the native word boundaries.
    await edit.evaluate(field=>{
      const start=field.value.indexOf('l’');
      field.setSelectionRange(start,start+'l’orthogrpahe'.length);
    });
  }
  await rightClick();
  await screenshot('edit');
  await page.keyboard.press('Enter');
  assert.equal(await edit.inputValue(),language==='fr'?'J’ai appris l’orthographe aujourd’hui.':'A quick hello.');
  await page.evaluate(()=>document.querySelector('#edit-message-dialog').close());
  await page.evaluate(()=>show('thread-dialog'));
  const thread=get('thread-message');
  await thread.fill('zzzz');await waitMarks(1);
  await rightClick();
  assert.equal(await menu.locator('button').count(),1);
  await menu.locator('button').last().click();
  await waitMarks(0);
  assert.equal(await thread.inputValue(),'zzzz');
  await page.evaluate(()=>document.querySelector('#thread-dialog').close());

  // A late spellcheck must not touch the next draft or any password, even
  // if the replacement word would coincidentally have the same length.
  await page.evaluate(()=>{window.delay=true;});
  await message.fill(bad);
  await page.waitForFunction(()=>!!window.release);
  await message.fill('safe');
  await page.evaluate(()=>{
    window.delay=false;window.release();window.release=null;
    document.querySelector('input[type=password]').dispatchEvent(new InputEvent('input',{bubbles:true}));
  });
  await page.waitForFunction(()=>calls.at(-1)?.words[0]==='safe');
  await waitMarks(0);
  const count=await page.evaluate(()=>calls.length);
  await message.dispatchEvent('compositionstart');
  await message.fill(bad);
  await message.dispatchEvent('keydown',{key:'Enter',isComposing:true,keyCode:229,bubbles:true,cancelable:true});
  await message.dispatchEvent('keydown',{key:'Enter',isComposing:false,bubbles:true,cancelable:true});
  await page.waitForTimeout(380);
  assert.equal(await page.evaluate(()=>calls.length),count);
  assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>c.command==='send_text')),false);
  assert.equal(await message.inputValue(),bad);
  await message.dispatchEvent('compositionend');
  await waitMarks(1);
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>window.__qaCalls.some(c=>c.command==='send_text'));
  assert.equal(await page.evaluate(()=>window.__qaCalls.find(c=>c.command==='send_text').args.text),bad);
  await waitMarks(0);

  if(width>900){
    const select=async(value,save)=>{
      await get('settings-button').click();
      if(await get('settings-section').isVisible())await get('settings-section').selectOption('workspace');
      else await page.locator('[data-settings-tab=workspace]').click();
      await get('workspace-spellcheck').selectOption(value);
      if(save)await screenshot('preference-'+value);
      await get('settings-'+(save?'save':'cancel')).click();
      await get('settings-dialog').waitFor({state:'hidden'});
    };
    await select('off',false);
    await message.fill(bad);await waitMarks(1);
    await select('off',true);
    await waitMarks(0);
    const offCount=await page.evaluate(()=>calls.length);
    await message.fill(bad+'!');
    await page.waitForTimeout(380);
    assert.equal(await page.evaluate(()=>calls.length),offCount);
    await select('fr',true);
    await message.fill('bonjor !');await waitMarks(1);
    assert.equal(await page.evaluate(()=>calls.at(-1).language),'fr');
  }
  await message.fill('');await waitMarks(0);
  await page.evaluate(()=>{window.delay=true;});
  await message.fill('bonjor');
  await page.waitForFunction(()=>!!window.release);
  await page.evaluate(async()=>{await lockAccount();window.release();});
  await waitMarks(0);
  assert.equal(await menu.count(),0);
  assert.equal(await message.inputValue(),'');
  assert.deepEqual(network,[]);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS',language,width,fallback?'fallback':'native');
}
module.exports={run};
if(require.main===module)(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({channel:'msedge',headless:true});
    console.log('Edge',browser.version());
    for(const test of [['fr',480,false],['en',1180,false],['fr',480,true]])await run(browser,...test);
  }finally{await browser?.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
