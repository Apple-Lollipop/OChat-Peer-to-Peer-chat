/* Run with "node scripts/qa/screen-stage.cjs --screenshots".
   Local fixture only. Frames are drawn below and all IPC calls are simulated. */
const {fixture,server}=require('./visual.cjs');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const output=path.resolve(__dirname,'../../releases/reports/design-0.0.8/screen-stage');
const screenshots=process.argv.includes('--screenshots');

function prepareSources(){
  const canvas=document.createElement('canvas');
  canvas.width=1280;canvas.height=720;
  const pen=canvas.getContext('2d');
  function block(x,y,w,h,r,color){
    pen.fillStyle=color;pen.beginPath();pen.roundRect(x,y,w,h,r);pen.fill();
  }
  function label(x,y,size,value,color,weight=500){
    pen.font=weight+' '+size+'px "Segoe UI",sans-serif';
    pen.fillStyle=color;pen.fillText(value,x,y);
  }
  function draw(view){
    const dark=view===0,ink=dark?'#f7f9ff':'#25345b',bg=dark?'#111b30':'#f3f5fb';
    const panel=dark?'#212e47':'#fff',accent=dark?'#77e4c6':'#655ad7',hint=dark?'#a6b9da':'#607297';
    block(0,0,1280,720,0,bg);
    block(0,0,1280,84,0,panel);
    block(42,23,37,37,11,accent);
    label(100,53,28,'Studio',ink,650);
    label(380,52,22,'Overview',accent);label(568,52,22,'Projects',hint);
    label(743,52,22,'Team',hint);
    block(1060,24,164,37,12,bg);
    label(1081,50,21,'Q4    /    2026',hint);
    label(54,181,49,dark?'Audience overview':'Launch schedule',ink,650);
    block(50,232,1180,424,24,panel);
    const chart=dark?[32,64,70,53,84,73,71,85,93,78,88,98]:[58,45,75,68];
    if(dark){
      label(88,300,30,'Weekly visits',ink,600);
      label(1046,300,26,'+ 12.5 %',accent,650);
      chart.forEach((value,i)=>{
        const x=94+i*92;
        block(x,336,62,240,9,bg);
        block(x,576-value*2.4,62,value*2.4,9,i>8?accent:'#567ec4');
        label(x+12,620,20,String(i+1).padStart(2,'0'),hint);
      });
    }else{
      ['Design','Review','Testing','Release'].forEach((value,i)=>{
        const y=275+i*96;
        label(90,y+27,27,value,ink,600);
        block(300,y,864,38,10,bg);
        block(300+i*164,y,chart[i]*4.7,38,10,['#9d90fe',accent,'#4ab6b0','#337e86'][i]);
      });
    }
    return canvas.toDataURL('image/jpeg',.92).split(',')[1];
  }
  const [maya,noah]=state.peers;
  noah.voice_channel=state.voice_channel;
  render();
  window.__stageSources=[maya,noah,noah].map((person,i)=>({
    room:state.room.id,peer:person.id,data:draw(i),
    control:{session:'session-'+i,media:state.voice_channel,connection:person.voice_session,
      kind:i===2?'camera':'screen',profile:{codec:'jpeg',width:1280,height:720,fps:12}}
  }));
  window.__share=(index,type,extra={})=>{
    const {room,peer,control,data}=window.__stageSources[index];
    return handleEvent({room,peer,control,type,...(type==='visual_packet'?{data,sequence:1,timestamp:0,key:true}:{}),...extra});
  };
}

async function scene(browser,width,theme,language) {
  const height=width===480?520:800;
  const page=await browser.newPage({viewport:{width,height},colorScheme:theme,reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(fixture,theme);
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
  await page.evaluate(lang=>window.OchatI18n.use(lang),language);
  const stage=page.locator('#visual-stage'),grid=stage.locator('#visual-grid');
  const cards=grid.locator('.visual-card');
  const first=cards.nth(0),second=cards.nth(1);
  const watch=first.locator('.visual-watch');
  const invokeLog=command=>page.evaluate(cmd=>window.__qaCalls.filter(call=>call.command===cmd).map(call=>call.args),command);
  const send=(index,type,extra={})=>page.evaluate(args=>window.__share(...args),[index,type,extra]);
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const take=async name=>{
    await settle();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
    assert.ok(await page.evaluate(()=>document.querySelector('#visual-grid').scrollWidth<=document.querySelector('#visual-grid').clientWidth+1),name);
    if(!screenshots)return;
    await page.mouse.move(1,1);
    await page.screenshot({path:path.join(output,`${theme}-${width}-${language}-${name}.png`)});
  };
  if(width<900)await page.locator('#navigation-toggle').click();
  await page.locator('#room-channels [data-kind=voice] .channel-select').first().click();
  await page.locator('#join-confirm').click();
  await page.locator('#voice-bar').waitFor();
  await page.evaluate(prepareSources);
  await send(0,'visual_available');
  await send(0,'system_audio_state',{active:true});
  await send(0,'visual_packet');
  assert.equal(await first.locator('.video-image').getAttribute('src'),null);
  assert.equal(await first.locator('.visual-surface').isVisible(),false);
  assert.match(await watch.getAttribute('aria-label'),language==='fr'?/^Regarder/:/^Watch/);
  assert.equal(await page.locator('#voice-channel-participants .stage-source').count(),1);
  assert.equal((await invokeLog('watch_visual')).length,0);
  await take('offer');
  await first.locator('.stage-mute').click();
  assert.equal((await invokeLog('watch_visual')).length,0);
  await watch.press('Enter');
  await first.locator('.visual-surface').waitFor();
  assert.equal((await invokeLog('watch_visual'))[0].volume,0);
  await send(0,'visual_packet');
  await first.locator('.video-image').waitFor();
  await first.locator('.stage-mute').click();
  assert.equal((await invokeLog('watch_visual')).at(-1).volume,1);
  await first.locator('input').press('ArrowLeft');
  assert.equal((await invokeLog('watch_visual')).at(-1).volume,.95);
  assert.equal((await invokeLog('set_peer_volume')).length,0);
  await take('watch');
  assert.ok((await first.locator('.visual-surface').boundingBox()).height>=80);
  const image=await first.locator('.video-image').elementHandle();
  await first.locator('.stage-popout').click();
  const pop=(await invokeLog('open_visual_viewer')).at(-1);
  assert.equal(pop.session,'session-0');
  assert.equal(pop.peer,'b'.repeat(64));
  await first.locator('.stage-expand').click();
  await page.waitForFunction(()=>document.fullscreenElement?.classList.contains('visual-card'));
  await take('full');
  await first.locator('.stage-expand').click();
  await page.waitForFunction(()=>!document.fullscreenElement);
  await send(1,'visual_available');await send(2,'visual_available');
  assert.equal((await invokeLog('watch_visual')).filter(v=>v.peer===('c'.repeat(64))).length,0);
  const picker=stage.locator('.stage-picker');
  const compact=await picker.isVisible();
  if(compact)await picker.selectOption({index:1});
  else await stage.locator('.stage-all').click();
  assert.equal(await cards.count(),3);
  assert.ok(await image.evaluate(node=>node.isConnected));
  await take('choices');
  await second.locator('.visual-watch').click();
  await send(1,'visual_packet');
  await second.locator('.video-image').waitFor();
  assert.ok(await image.evaluate(node=>node.isConnected));
  assert.equal(await cards.locator('.visual-surface:visible').count(),compact?1:2);
  assert.equal((await invokeLog('watch_visual')).some(v=>v.control.kind==='camera'),false);
  await take('grid');
  if(compact){
    assert.ok(await second.locator('input').isVisible());
    assert.ok((await second.locator('.visual-surface').boundingBox()).height>=140);
  }else{
    await second.locator('.visual-focus').click();
    assert.equal(await second.evaluate(node=>node.classList.contains('visual-focused')),true);
  }
  await send(0,'system_audio_state',{active:false});
  assert.equal(await first.getAttribute('data-sound'),'false');
  const before=(await invokeLog('watch_visual')).length;
  await stage.locator('#collapse-video').click();
  assert.equal(await grid.isVisible(),false);
  assert.equal((await invokeLog('watch_visual')).length,before);
  await take('collapsed');
  await stage.locator('#collapse-video').click();
  assert.ok(await image.evaluate(node=>node.isConnected));
  if(compact)await picker.selectOption({index:0});
  else await stage.locator('.stage-all').click();
  // A reconfigured stream keeps its existing subscription, but late frames
  // from the previous encoding session must not overwrite the replacement.
  const old=await page.evaluate(()=>window.__stageSources[0].control);
  await page.evaluate(()=>{window.__stageSources[0].control={...window.__stageSources[0].control,session:'session-new'};});
  await send(0,'visual_available');
  await send(0,'visual_packet',{control:old});
  assert.equal(await first.locator('.video-image').getAttribute('src'),null);
  await send(0,'visual_packet');
  await first.locator('.video-image').waitFor();
  await send(0,'visual_stopped',{control:old});
  assert.equal(await cards.count(),3);
  await stage.locator('#collapse-video').click();
  await stage.locator('.stage-stop').click();
  await page.waitForFunction(()=>!document.querySelector('.visual-card[data-watching="true"]'));
  const commands=await invokeLog('watch_visual');
  assert.equal(commands.filter(cmd=>!cmd.watching).length,2);
  await send(0,'visual_packet');
  assert.equal(await first.locator('.video-image').getAttribute('src'),null);
  await stage.locator('#collapse-video').click();
  await take('offers');
  if(width===480)assert.ok(await grid.evaluate(el=>el.scrollHeight<=el.clientHeight+1));
  // A camera's slider adjusts that person's voice, never a screen's audio.
  const camera=cards.nth(2);
  await camera.locator('.visual-watch').click();
  await send(2,'visual_packet');
  await camera.locator('.video-image').waitFor();
  await camera.locator('input').press('ArrowLeft');
  assert.equal((await invokeLog('set_peer_volume')).at(-1).peer,'c'.repeat(64));
  await camera.locator('.visual-watch').click();
  for(const index of [0,1,2])await send(index,'visual_stopped');
  assert.equal(await cards.count(),0);
  assert.equal(await stage.isVisible(),false);
  assert.equal(await page.locator('.stage-source').count(),0);
  await send(0,'visual_available');await watch.click();await send(0,'visual_packet');
  await page.evaluate(()=>{
    const invoke=window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke=async(name,args)=>{
      if(name==='watch_visual'&&args.watching&&args.volume===0)throw Error('Synthetic volume failure');
      return invoke(name,args);
    };
  });
  await first.locator('.stage-mute').click();
  assert.equal(await first.locator('input').inputValue(),'100');
  assert.equal(await first.locator('.stage-mute').getAttribute('aria-pressed'),'false');
  await page.evaluate(()=>lockAccount());
  assert.equal(await stage.isVisible(),false);
  assert.equal(await cards.count(),0);
  assert.equal(await stage.locator('#visual-room-name').textContent(),'');
  assert.deepEqual(errors,[]);
  await page.close();
  return {theme,width,height,language,privacy:true,mixedSources:true,fullscreen:true,previousSessionIgnored:true};
}

(async()=>{
  if(screenshots)fs.mkdirSync(output,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({headless:true,channel:'msedge'});
  try {
    const results=[];
    for(const theme of ['dark','light']){
      for(const width of [480,1180]){
        const language=(width===480)===(theme==='dark')?'fr':'en';
        const result=await scene(browser,width,theme,language);
        results.push(result);console.log(result.theme,result.width,language,'passed');
      }
    }
    if(screenshots)fs.writeFileSync(path.join(output,'validation.json'),JSON.stringify(results,null,2));
  } finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
