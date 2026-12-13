/* Fully synthetic desktop bridge. No source is enumerated or captured.
   Run with node scripts/qa/sources.cjs --screenshots. */
const {fixture,server}=require('./visual.cjs');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const output=path.resolve(__dirname,'../../releases/reports/design-0.0.8/sources');
const photos=process.argv.includes('--screenshots');

function bridge(backend) {
  const calls=window.__sourceCalls=[];
  const old=window.__TAURI__.core.invoke;
  const canvas=document.createElement('canvas');
  canvas.width=960;canvas.height=540;
  const g=canvas.getContext('2d');
  function frame(n){
    const dark=n%2===0;
    g.fillStyle=dark?'#18263d':'#f1f5fc';g.fillRect(0,0,960,540);
    g.fillStyle=dark?'#223754':'#fff';g.fillRect(0,0,960,68);g.fillRect(40,175,880,330);
    g.fillStyle=dark?'#eef4ff':'#172a46';g.font='600 24px sans-serif';g.fillText('Studio    /    Sprint  12',42,43);
    g.font='bold 42px sans-serif';g.fillText(['Project overview','Weekly visits','Release timeline'][n%3],40,142);
    for(let i=0;i<8;i++){
      const value=52+((i*71+n*39)%175);
      g.fillStyle=dark?'#78d2b7':'#6181d6';
      if(n%2)g.fillRect(89+i*103,465-value,68,value);
      else g.fillRect(100+value,210+i*35,300+value,15);
    }
    const jpeg=canvas.toDataURL('image/jpeg',.9).split(',')[1];
    return {jpeg,bytes:Uint8Array.from(atob(jpeg),ch=>ch.charCodeAt(0)).buffer};
  }
  const frames=[frame(0),frame(1),frame(2)];
  const names=['Studio · Planning','Schedule','Quarterly roadmap','Calendar','Design guide','Notes','Draft','Figma','Project chat','Music','Terminal','Downloads','Documents','Untitled'];
  const sources=['','',...names].map((name,index)=>({
    display:index<2,id:'source-'+index,name,width:index?1920:2560,height:index?1080:1440
  }));
  let selected=0,request,continuePortal,pickerRequest;
  const control={kind:'screen',session:'qa-source',profile:{width:960,height:540,fps:15,codec:'jpeg'}};
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{
    getDisplayMedia:async options=>{
      calls.push({command:'simulated_picker',options});
      if(!navigator.userActivation.isActive)throw Error('Missing user activation');
      const stream=canvas.captureStream(10);
      const track=window.__sourceTrack=stream.getVideoTracks()[0];
      const redraw=setInterval(()=>{
        if(track.readyState==='ended'){clearInterval(redraw);return;}
        g.fillStyle='#18263d';g.fillRect(0,0,1,1);
      },75);
      return stream;
    },
    getUserMedia:()=>{throw Error('Unexpected capture attempt');}
  }});
  window.__TAURI__.core.invoke=async(command,args)=>{
    const call={command,args};calls.push(call);
    switch(command){
      case 'screen_capture_capabilities':return {native:backend==='linux',gallery:backend==='gallery'};
      case 'system_audio_capabilities':return {available:backend==='gallery'};
      case 'prepare_capture':return crypto.randomUUID();
      case 'release_capture_permission':return;
      case 'list_screen_sources':
        if(args.lease!==state.voice_session||args.media!==state.voice_channel||args.room!==state.room.id)throw Error('Incorrect scope');
        pickerRequest=args.request;
        if(window.__reorder)return [...sources.slice(0,2),sources[4],sources[2],sources[3],...sources.slice(5)];
        return sources;
      case 'open_screen_source':
        if(pickerRequest!==args.request)throw Error('Incorrect selection request');
        selected=sources.findIndex(source=>source.id===args.source);return;
      case 'read_screen_source':{
        if(pickerRequest!==args.request)throw Error('Incorrect frame request');
        if(args.source){
          if(window.__fail==='expired')throw 'Reopen screen sharing settings to choose a source';
          if(window.__fail===args.source)throw 'Windows denied access to this source.';
          if(window.__delay)await new Promise(resolve=>window.__releaseThumbnail=resolve);
        }
        const index=args.source?sources.findIndex(source=>source.id===args.source):selected;
        // Cover both Tauri's raw binary response and its JSON byte-array fallback.
        const data=frames[index%3].bytes;
        return index===1?[...new Uint8Array(data)]:data;
      }
      case 'start_visual':return {...control,profile:args.profile,media:state.voice_channel};
      case 'start_linux_screen':
        request=args.request;
        return new Promise((resolve,reject)=>{
          continuePortal={resolve,reject};
          setTimeout(()=>handleEvent({type:'native_screen_frame',room:args.room,request,preview:true,data:frames[0].jpeg}),20);
        });
      case 'confirm_linux_screen':
        if(request!==args.request)throw Error('Wrong request');
        continuePortal.resolve({...control,media:state.voice_channel});return;
      case 'stop_linux_screen':
        if(request===args.request)continuePortal.reject(Error('Cancelled'));
        return;
      default:return old(command,args);
    }
  };
}
// Synthetic IPC and decoder delays overlap; no desktop or network stream.
async function checkPump(page){
  const result=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');
    canvas.width=160;canvas.height=90;
    const painter=canvas.getContext('2d');
    painter.fillStyle='#336699';painter.fillRect(0,0,160,90);
    const fake=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'));
    const jpeg=await fake.arrayBuffer();
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const original=window.createImageBitmap;
    const timer=window.setTimeout;
    const stats={reads:0,decodes:0,maxReads:0,maxDecodes:0,overlap:false,heights:[],serials:[],stops:0,errors:[]};
    let active=0,decoding=0,delay=19,gallery;
    const api={async invoke(name,args){
      if(name==='open_screen_source')return;
      if(name==='stop_linux_screen'){stats.stops++;return;}
      if(name!=='read_screen_source'||args.source!==null)throw Error('wrong command');
      const n=++stats.reads;
      stats.heights.push(args.height);
      stats.maxReads=Math.max(stats.maxReads,++active);
      if(decoding)stats.overlap=true;
      await sleep(20);active--;
      return n%8===0?new ArrayBuffer(0):jpeg;
    }};
    window.createImageBitmap=async blob=>{
      stats.decodes++;
      stats.maxDecodes=Math.max(stats.maxDecodes,++decoding);
      if(active)stats.overlap=true;
      try{await sleep(delay);return await original.call(window,blob);}
      finally{decoding--;}
    };
    try{
      gallery=await window.OchatSources.open({nativeRequest:crypto.randomUUID()},{id:'test',display:true},api,e=>stats.errors.push(e),{height:540});
      stats.initial=gallery.serial;
      gallery.onFrame((at,serial)=>{stats.serials.push(serial);stats.last=at;});
      gallery.setRate(30,720);
      const deadline=performance.now()+2400;
      while(stats.serials.length<8&&performance.now()<deadline)await sleep(20);
      // The canvas must remain readable for WebCodecs and compatibility mode.
      painter.drawImage(gallery.canvas,0,0);
      stats.rgb=[...painter.getImageData(10,10,1,1).data].slice(0,3);
      delay=110;gallery.setRate(60,1080);
      await sleep(380);
      // Suppress just the gallery timer and flood it with native ticks. Only
      // one read may run at a time, and excess ticks must not change its FPS.
      window.setTimeout=(fn,...args)=>fn?.name==='pump'?0:timer.call(window,fn,...args);
      delay=4;gallery.setRate(30,720);
      const start=performance.now(),reads=stats.reads;
      while(performance.now()-start<300){
        gallery.wake();gallery.wake();gallery.wake();
        await sleep(5);
      }
      stats.wakeReads=stats.reads-reads;
      stats.wakeMs=performance.now()-start;
      window.setTimeout=timer;
      gallery.stop();stats.atStop=[stats.reads,stats.serials.length];
      gallery.wake();
      await sleep(170);
      return stats;
    }finally{gallery?.stop();window.createImageBitmap=original;window.setTimeout=timer;}
  });
  assert.equal(result.initial,1);
  assert.equal(result.heights[0],540);
  assert.ok(result.heights.includes(720)&&result.heights.includes(1080));
  assert.equal(result.maxReads,1);
  assert.equal(result.maxDecodes,1);
  assert.ok(result.overlap);
  assert.ok(result.serials.length>=8&&result.last>0);
  assert.deepEqual(result.serials,result.serials.map((_,i)=>i+2));
  assert.ok(result.rgb.every((channel,i)=>Math.abs(channel-[51,102,153][i])<5));
  assert.ok(result.decodes<result.reads-Math.floor(result.reads/8));
  assert.equal(result.stops,1);
  assert.ok(result.wakeReads>=2&&result.wakeReads<=Math.ceil(result.wakeMs*30/1000)+1);
  assert.deepEqual([result.reads,result.serials.length],result.atStop);
  assert.deepEqual(result.errors,[]);
}

async function run(browser,width,theme,backend){
  const page=await browser.newPage({viewport:{width,height:width===480?520:800},reducedMotion:'reduce',colorScheme:theme});
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(fixture,theme);
  await page.addInitScript(bridge,backend);
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
  await page.evaluate(lang=>window.OchatI18n.use(lang),theme==='dark'?'fr':'en');
  const log=name=>page.evaluate(cmd=>window.__sourceCalls.filter(item=>item.command===cmd),name);
  const shot=async label=>{
    if(!photos)return;
    await page.mouse.move(1,1);
    await page.screenshot({path:path.join(output,[theme,width,backend,label].join('-')+'.png')});
  };
  if(width<900)await page.locator('#navigation-toggle').click();
  await page.locator('#room-channels [data-kind=voice] .channel-select').first().click();
  await page.locator('#join-confirm').click();
  await page.locator('#voice-bar').waitFor();
  const button=page.locator('#screen-button');
  const picker=page.locator('#source-picker');
  const preview=page.locator('#screen-preview');
  const choose=async()=>{
    await button.click();
    await page.locator('#capture-start').click();
  };
  const reviewed=async()=>{
    await preview.waitFor();
    assert.equal((await log('start_visual')).length,0);
    assert.equal((await log('send_visual_packet')).length,0);
    assert.equal((await log('confirm_linux_screen')).length,0);
    assert.equal((await log('start_system_audio')).length,0);
  };
  await button.click();
  await page.locator('#capture-start:enabled').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>window.__sourceCalls.some(v=>v.command==='release_capture_permission'));
  assert.ok((await log('release_capture_permission'))[0].args.token);
  assert.equal((await log('list_screen_sources')).length,0);
  await choose();
  if(backend==='gallery'){
    await picker.waitFor();
    const thumbs=picker.locator('canvas:visible');
    await thumbs.nth(1).waitFor();
    assert.equal(await picker.locator('.source-tile:visible').count(),2);
    assert.deepEqual((await log('read_screen_source')).map(c=>c.args.source).sort(),['source-0','source-1']);
    assert.equal((await log('open_screen_source')).length,0);
    assert.equal(await picker.locator('.source-previews').getAttribute('aria-pressed'),'true');
    assert.ok(await picker.locator('.source-review').isDisabled());
    await shot('displays');
    await picker.locator('.source-windows').click();
    await thumbs.nth(1).waitFor();
    assert.ok(await picker.locator('.source-frame:has(canvas:visible) svg').first().isVisible());
    assert.ok((await picker.locator('canvas:visible').first().boundingBox()).height>=60);
    assert.ok((await picker.locator('.source-tile:visible strong').first().boundingBox()).height>=16);
    await page.waitForTimeout(100);
    const windows=(await log('read_screen_source')).slice(2);
    assert.ok(windows.length>1&&windows.length<14);
    assert.ok(windows.every(c=>!['source-0','source-1','source-15'].includes(c.args.source)));
    await picker.locator('.source-tile:visible').first().click();
    assert.equal(await picker.locator('.source-tile[aria-pressed=true]').count(),1);
    assert.equal((await log('open_screen_source')).length,0);
    await shot('windows');
    assert.ok(await picker.evaluate(el=>el.clientWidth>=el.scrollWidth-1&&el.clientHeight>=el.scrollHeight-1));
    await picker.locator('.source-previews').click();
    assert.equal(await thumbs.count(),0);
    const hiddenAt=(await log('read_screen_source')).length;
    await picker.locator('.source-search').fill('roadmap');
    assert.ok(await picker.locator('.source-review').isDisabled());
    await picker.locator('.source-search').press('ArrowDown');
    await page.keyboard.press('Enter');
    await reviewed();
    assert.equal((await log('open_screen_source'))[0].args.source,'source-4');
    await shot('private');
    await page.evaluate(()=>window.__reorder=true);
    await page.locator('#preview-change').click();
    await picker.locator('.source-tile[aria-pressed=true]').waitFor();
    assert.equal(await picker.locator('.source-tile[aria-pressed=true] strong').textContent(),'Quarterly roadmap');
    assert.equal(await picker.locator('.source-previews').getAttribute('aria-pressed'),'false');
    assert.equal((await log('read_screen_source')).filter(c=>c.args.source).length,hiddenAt);
    await picker.locator('.source-previews').click();
    await picker.locator('.source-tile[aria-pressed=true] canvas:visible').waitFor();
    assert.equal((await log('open_screen_source')).length,1);
    assert.equal((await log('stop_linux_screen')).at(-1).args.request,(await log('open_screen_source'))[0].args.request);
    await picker.locator('.source-review').click();
    await reviewed();
    await page.locator('#preview-cancel').click();
    await page.waitForFunction(()=>window.__sourceCalls.some(v=>v.command==='stop_linux_screen'));
    assert.equal((await log('start_visual')).length,0);
    // A denied thumbnail must leave other tiles available. Hiding drops even
    // in-flight results. The native permission may expire during browsing.
    await page.evaluate(()=>window.__fail='source-0');
    await choose();
    await picker.locator('.source-error:visible').waitFor();
    assert.match(await picker.locator('.source-tile:has(.source-error:visible)').getAttribute('title'),/Windows/);
    await thumbs.first().waitFor();
    assert.equal(await thumbs.count(),1);
    await picker.locator('.source-previews').click();
    await page.evaluate(()=>{window.__fail=null;window.__delay=true;});
    await picker.locator('.source-previews').click();
    await page.waitForFunction(()=>!!window.__releaseThumbnail);
    await picker.locator('.source-previews').click();
    const before=(await log('read_screen_source')).length;
    await page.evaluate(()=>{window.__delay=false;window.__releaseThumbnail();window.__fail='expired';});
    await page.waitForTimeout(100);
    assert.equal(await thumbs.count(),0);
    assert.equal((await log('read_screen_source')).length,before);
    await picker.locator('.source-previews').click();
    await picker.locator('.source-status:visible').waitFor();
    assert.equal(await picker.locator('canvas').count(),0);
    await picker.locator('.source-review').click();
    await page.locator('#capture-options-dialog').waitFor();
    await page.evaluate(()=>window.__fail=null);
    // Missing preview UI must never be treated as confirmation.
    const listed=(await log('list_screen_sources')).length;
    await page.evaluate(()=>{window.__confirm=window.OchatCalls.confirmScreen;window.OchatCalls.confirmScreen=null;});
    await page.locator('#capture-start').click();
    await page.locator('#capture-options-error').waitFor();
    assert.equal((await log('list_screen_sources')).length,listed);
    assert.equal((await log('start_visual')).length,0);
    await page.evaluate(()=>{window.OchatCalls.confirmScreen=window.__confirm;});
    await page.locator('#capture-start').click();
    await picker.locator('.source-system').click();
    await reviewed();
    assert.equal((await log('simulated_picker')).length,1);
    await page.locator('#preview-cancel').click();
    await page.waitForFunction(()=>window.__sourceTrack.readyState==='ended');
    await button.click();
    const audio=page.locator('#capture-system-audio');
    if(!await audio.isChecked())await audio.check();
    await page.locator('#capture-start').click();
    await picker.locator('.source-tile:visible').first().click();
    await picker.locator('.source-review').click();
    await reviewed();
    await page.locator('#preview-change').click();
    await picker.locator('.source-review').click();
    await reviewed();
    assert.ok(await page.locator('#preview-audio').isVisible());
  }else if(backend==='linux'){
    await reviewed();await shot('private');
    await page.locator('#preview-change').click();
    await page.waitForFunction(()=>window.__sourceCalls.filter(v=>v.command==='start_linux_screen').length===2);
    await reviewed();
    await page.locator('#preview-cancel').click();
    await page.waitForFunction(()=>window.__sourceCalls.some(v=>v.command==='stop_linux_screen'));
    await choose();await reviewed();
  }else{
    await reviewed();
    assert.equal((await log('simulated_picker')).length,1);
    await page.locator('#preview-change').click();
    await page.waitForFunction(()=>window.__sourceTrack.readyState==='ended');
    await page.locator('#capture-start:enabled').waitFor();
    assert.equal((await log('simulated_picker')).length,1);
    await page.locator('#capture-start').click();
    await reviewed();
    await page.waitForFunction(()=>document.querySelector('#screen-preview video')?.readyState>=2);
    await shot('private');
    assert.equal((await log('simulated_picker')).length,2);
  }
  await page.locator('#preview-confirm').click();
  await page.waitForFunction(()=>!!window.OchatMedia.getLocalScreen()?.control);
  const valid=await page.evaluate(()=>{
    const capture=window.OchatMedia.getLocalScreen();
    return !!capture && capture.lease===state.voice_session && capture.room===state.room.id && capture.media===state.voice_channel;
  });
  assert.equal(valid,true);
  if(backend!=='linux'){
    const start=(await log('start_visual'))[0];
    assert.ok(['jpeg','vp8'].includes(start.args.profile.codec));
    assert.equal(start.args.profile.width,960);
    await page.waitForFunction(()=>window.__sourceCalls.some(v=>v.command==='send_visual_packet'));
    assert.equal((await log('start_system_audio')).length,backend==='gallery'?1:0);
  }else assert.equal((await log('confirm_linux_screen')).length,1);
  for(const lang of theme==='dark'?['en','fr']:['fr','en']){
    const labels=await page.evaluate(language=>{
      window.OchatI18n.use(language);
      const {label,audio,qualityButton}=window.OchatMedia.getLocalScreen();
      return [label.textContent,qualityButton.textContent,audio.textContent];
    },lang);
    assert.ok(labels[0].startsWith(lang==='fr'?'Vous · Écran':'You · Screen'));
    assert.equal(labels[1],lang==='fr'?'Qualité…':'Quality…');
    assert.equal(labels[2],backend==='gallery'?(lang==='fr'?'Couper le son':'Stop sound'):(lang==='fr'?'Partager le son':'Share sound'));
  }
  await shot('sharing');
  await button.click();
  await page.waitForFunction(()=>!window.OchatMedia.getLocalScreen());
  if(backend==='webview')await page.waitForFunction(()=>window.__sourceTrack.readyState==='ended');
  else{
    const opened=await log(backend==='gallery'?'open_screen_source':'start_linux_screen');
    assert.ok((await log('stop_linux_screen')).some(call=>call.args.request===opened.at(-1).args.request));
  }
  assert.equal(await picker.count(),0);
  if(backend==='gallery'&&width===1180&&theme==='dark')await checkPump(page);
  assert.deepEqual(errors,[]);
  await page.close();
  return {backend,theme,width};
}
(async()=>{
  if(photos)fs.mkdirSync(output,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const results=[];
    for(const backend of ['webview','gallery','linux'])for(const width of [480,1180])for(const theme of ['dark','light']){
      results.push(await run(browser,width,theme,backend));console.log(backend,width,theme,'passed');
    }
    if(photos)fs.writeFileSync(path.join(output,'validation.json'),JSON.stringify(results,null,2));
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
