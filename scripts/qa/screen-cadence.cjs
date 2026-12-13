/* Real Edge VP8 encoder and Ochat source pump. No screen, network peer or user profile.
   node scripts/qa/screen-cadence.cjs [--baseline] [--slow|--mixed] [--jpeg] */
const {chromium}=require('playwright');
const {server}=require('./visual.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const opts=new Set(process.argv.slice(2)),baseline=opts.has('--baseline');
const out=path.resolve(__dirname,'../../releases/reports/fluide');
const ui=baseline?path.join(out,'baseline'):path.resolve(__dirname,'../../ui');
const read=f=>fs.readFileSync(path.join(ui,f),'utf8');
const mode=opts.has('--slow')?'slow':opts.has('--mixed')?'mixed':'normal';
const jpeg=opts.has('--jpeg');
async function exercise({mode,jpeg}){
  const frames=[],tx=[],errors=[],readTimes=[],inputs=[];
  const surface=document.createElement('canvas'),p=surface.getContext('2d',{alpha:false});
  surface.width=1280;surface.height=720;
  for(let n=0;n<60;n++){
    p.fillStyle='#192334';p.fillRect(0,0,1280,720);
    for(let i=0;i<36;i++){
      const y=(i*22+n*11)%792;
      p.fillStyle=i%2?'#b7cee3':'#52bc9e';p.font='16px sans-serif';
      p.fillText('Ochat     30 fps     ·     Moving text and shapes     ·     Frame pacing     ·     1280 × 720',42,y);
      p.fillRect(680,y-16,40+((161*i)%420),13);
    }
    p.fillStyle='#ffae6a';p.fillRect(n*22-24,0,94,720);
    frames.push(await new Promise(resolve=>surface.toBlob(blob=>resolve(blob.arrayBuffer()),'image/jpeg',.84)));
  }
  const clock=()=>performance.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const voice={room:{id:'r'},voice:true,voice_session:'join',voice_channel:'m',peers:[]};
  const prefs={fps:30,height:720,quality:'balanced',compatibility:jpeg,share_audio:false};
  const api={context:()=>({generation:1,unlocked:true,voice}),toast:e=>errors.push(String(e)),invoke:async(cmd,args)=>{
    if(cmd==='read_screen_source'){
      const id=readTimes.length;readTimes.push(clock());
      await sleep(5);
      return frames[id%frames.length];
    }
    if(cmd==='start_visual')return {kind:'screen',session:'s',connection:'join',media:'m',profile:args.profile,active:true};
    if(cmd==='send_visual_packet'){
      let meta=args,bytes,low=0;
      if(args instanceof ArrayBuffer||ArrayBuffer.isView(args)){
        const packet=new Uint8Array(args),size=new DataView(packet.buffer).getUint16(0,true);
        meta=JSON.parse(new TextDecoder().decode(packet.subarray(2,2+size)));
        low=meta.low_bytes||0;
        bytes=packet.byteLength-size-2-low;
        if(bytes<=0||bytes>524288||low>524288)errors.push('Invalid frame size');
        if(!jpeg){
          const keyAt=at=>(packet[at]&1)===0;
          if(keyAt(size+2)!==meta.key||low&&keyAt(size+2+bytes)!==meta.key)errors.push('Mismatched VP8 dependency');
        }
      }else bytes=atob(args.data).length;
      tx.push({at:clock(),bytes,low,ts:meta.timestamp,key:meta.key,seq:meta.sequence,bitrate:currentRate});
      await sleep(2);
      const slow=mode==='slow',mixed=mode==='mixed';
      return {viewers:mixed?2:1,congested:slow||mixed?1:0,sent:slow?0:1,needs_keyframe:false,
        suggested_bitrate:slow?720000:null,low_bitrate:mixed?480000:null};
    }
  }};
  let currentRate=0,primary;
  const configure=VideoEncoder.prototype.configure;
  VideoEncoder.prototype.configure=function(config){primary||=this;if(this===primary)currentRate=config.bitrate;return configure.call(this,config);};
  const encode=VideoEncoder.prototype.encode;
  VideoEncoder.prototype.encode=function(input,opts){if(this===primary)inputs.push({at:clock(),ts:input.timestamp,read:readTimes.length});return encode.call(this,input,opts);};
  const gallery=await OchatSources.open({nativeRequest:'req'},{id:'tile',display:true},api,e=>errors.push(e),prefs);
  const canvas=document.createElement('canvas');
  const c={room:'r',kind:'screen',lease:'join',media:'m',generation:1,video:gallery.canvas,gallery,canvas,
    painter:canvas.getContext('2d',{alpha:false}),label:document.createElement('span'),prefs};
  document.body.append(c.video);
  await window.initProbe(api,c);
  let next=clock(),tick;
  const start=clock();
  // Same 16 ms poll, absolute deadline and skipped ticks as the original desktop bridge.
  function timer(){
    const now=clock();
    if(now>=next){
      next=now-next>67?now+1000/30:next+1000/30;
      OchatMedia.event({type:'visual_tick',media:'m',room:'r'});
    }
    tick=setTimeout(timer,16);
  }
  timer();await sleep(3700);clearTimeout(tick);
  c.stopped=true;gallery.stop();
  if(c.encoder){await c.encoder.flush();c.encoder.close();}
  c.alternate?.encoder.close();
  const metrics=a=>{
    a.sort((x,y)=>x-y);
    return {mean:+(a.reduce((s,n)=>s+n,0)/Math.max(1,a.length)).toFixed(2),p95:+(a[Math.floor(a.length*.95)]||0).toFixed(2),max:+(a.at(-1)||0).toFixed(2)};
  };
  const sent=tx.filter(x=>x.at>=start+650 && x.at<start+3650);
  const gaps=sent.slice(1).map((x,i)=>x.at-sent[i].at);
  return {codec:c.control.profile.codec,fps:+(sent.length/3).toFixed(2),gapMs:metrics(gaps),
    over50ms:gaps.filter(n=>n>50).length,encodeToDispatchMs:metrics(sent.map(x=>x.at-inputs.find(i=>i.ts===x.ts)?.at).filter(Number.isFinite)),
    kbps:Math.round(sent.reduce((s,x)=>s+x.bytes*8,0)/3000),keyframes:sent.filter(x=>x.key).length,
    lowKbps:Math.round(sent.reduce((s,x)=>s+x.low*8,0)/3000),lowFrames:sent.filter(x=>x.low).length,
    initialBitrate:tx[0]?.bitrate,finalBitrate:tx.at(-1)?.bitrate,errors,
    ordered:tx.every((x,i)=>!i||x.seq===tx[i-1].seq+1&&x.ts>tx[i-1].ts)};
}
(async()=>{
  fs.mkdirSync(out,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({channel:'msedge',headless:true});
    const rows=[];
    for(let i=0;i<3;i++){
      const page=await browser.newPage();
      const errors=[];page.on('pageerror',e=>errors.push(String(e)));
      await page.route('**/bench',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
      await page.goto('http://127.0.0.1:'+server.address().port+'/bench');
      await page.addScriptTag({content:read('sources.js')});
      await page.addScriptTag({content:read('media.js').replace('window.OchatMedia={',
        'window.initProbe=async(a,c)=>{api=a;captures.set(c.kind,c);await configure(c,c.prefs);frame(c);};window.OchatMedia={')});
      const run=await page.evaluate(exercise,{mode,jpeg});
      console.log(run);
      assert.deepEqual(errors,[]);assert.deepEqual(run.errors,[]);assert.ok(run.ordered&&run.fps>0);
      assert.equal(run.codec,jpeg?'jpeg':'vp8');
      if(!baseline&&!jpeg&&mode!=='normal')assert.ok(mode==='slow'?run.finalBitrate<run.initialBitrate:run.finalBitrate===run.initialBitrate);
      if(!baseline&&!jpeg&&mode==='mixed')assert.ok(run.lowFrames>0&&run.lowKbps<run.kbps);
      rows.push(run);await page.close();
    }
    const label=(baseline?'before':'after')+'-'+mode+(jpeg?'-jpeg':'');
    fs.writeFileSync(path.join(out,'sender-'+label+'.json'),JSON.stringify({browser:browser.version(),rows},null,2));
  }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
