/* Real Edge codecs and DOM, synthetic IPC and a generated moving desktop.
   No desktop capture, user data or external requests. Run with Node 24.
   Measurements stop at browser draw/load and at the next animation frame.
   They do not measure transport, scanout or native window composition. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const output=path.resolve('releases/reports/video-playback');
const runs=3;
const count=90;
const fps=30;
const width=1920,height=1080;
function detachedFixture(){
  class Channel {constructor(){window.transport=this;}}
  window.__TAURI__={core:{Channel,invoke:async(command,args)=>{
    if(command==='visual_viewer_status')return {title:'Playback test',theme:'dark',token:'test',room:'room',peer:'peer',session:'initial'};
    if(command==='request_visual_keyframe')window.requests.push(args.control.session);
  }}};
}

async function generate({width,height,count,fps,detached}){
  const scene=document.createElement('canvas');
  scene.width=width;scene.height=height;
  const g=scene.getContext('2d',{alpha:false});
  const jpeg=[],vp8=[];
  const encode64=bytes=>{
    let text='';
    for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return btoa(text);
  };
  const encoder=new VideoEncoder({output(chunk){
    const bytes=new Uint8Array(chunk.byteLength);chunk.copyTo(bytes);
    vp8.push({data:encode64(bytes),key:chunk.type==='key',timestamp:chunk.timestamp});
  },error(error){throw error;}});
  encoder.configure({codec:'vp8',width,height,framerate:fps,bitrate:6800000,latencyMode:'quality'});
  for(let n=0;n<count;n++){
    // Text, hundreds of small changing graphics and independent moving regions.
    g.fillStyle='#192134';g.fillRect(0,0,width,height);
    g.font='18px monospace';
    for(let row=0;row<32;row++){
      const y=50+row*32;
      g.fillStyle=row%2?'#253248':'#27364a';g.fillRect(24,y-21,650,28);
      g.fillStyle='#e2e8f4';g.fillText('Project '+(100+row)+'    '+(18+row)+' items    '+(n+row)+' updates',40,y);
      for(let col=0;col<57;col++){
        const hue=(col*23+row*5+n*3)%360;
        g.fillStyle='hsl('+hue+' 56% '+(34+Math.round(15*Math.sin((n+row)/8)))+'%)';
        g.fillRect(700+col*21,y-20,18,26);
      }
    }
    g.fillStyle='#fff';g.fillRect(650+n*5,170+n*2,400,225);
    g.fillStyle='#1266da';g.font='600 42px sans-serif';g.fillText('Frame '+n,700+n*5,300+n*2);
    // Eight luma bars identify the actual displayed frame across both codecs.
    for(let bit=0;bit<8;bit++){
      g.fillStyle=(n>>bit)&1?'#fff':'#000';
      g.fillRect(bit*20,0,20,20);
    }
    const timestamp=Math.round(n*1e6/fps);
    jpeg.push({data:scene.toDataURL('image/jpeg',.72).split(',')[1],key:true,timestamp});
    const frame=new VideoFrame(scene,{timestamp});
    encoder.encode(frame,{keyFrame:n%15===0});frame.close();
    if(encoder.encodeQueueSize>3)await new Promise(r=>encoder.addEventListener('dequeue',r,{once:true}));
  }
  await encoder.flush();encoder.close();
  if(vp8.length!==count)throw Error('Missing fixture frames: '+vp8.length);
  for(const packet of [...jpeg,...vp8])if(packet.data.length>699052)throw Error('Packet too large');
  window.sequences={jpeg,vp8};
  window.requests=[];
  if(!detached){
    state.voice=true;
    state.voice_channel=state.peers[0].voice_channel;
    state.voice_session='visual-test';
    render();
    const invoke=window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke=(name,args)=>{
      if(name==='request_visual_keyframe')window.requests.push(args.control.session);
      return invoke(name,args);
    };
  }
  const target=detached?{room:'room',peer:'peer'}:{room:state.room.id,peer:state.peers[0].id};
  window.setupSource=async(codec,session)=>{
    const control={kind:'screen',session,media:detached?'media':state.voice_channel,profile:{width,height,fps,codec}};
    if(detached)transport.onmessage({kind:'status',payload:{...target,token:session,session,title:'Playback test',theme:'dark'}});
    else{
      OchatMedia.event({type:'visual_available',...target,control});
      const card=document.querySelector('.visual-card[data-kind=screen]');
      if(card.dataset.watching!=='true')card.querySelector('.visual-watch').click();
      await new Promise(resolve=>setTimeout(resolve,25));
      if(card.dataset.watching!=='true')throw Error('Could not subscribe');
    }
    window.deliver=(index,patch={})=>{
      const packet={type:'visual_packet',...target,control,sequence:index+1,...sequences[codec][index],...patch};
      if(detached)transport.onmessage({kind:'frame',payload:{token:session,packet}});
      else OchatMedia.event(packet);
    };
    return control;
  };
  window.selector=detached?'#viewer-surface':'.visual-card[data-kind=screen]';
  const probe=document.createElement('canvas');
  probe.width=8;probe.height=1;
  const reader=probe.getContext('2d',{willReadFrequently:true});
  window.readFrame=()=>{
    const source=document.querySelector(selector+' :is(.video-canvas,.video-image):not([hidden])');
    if(!source || (source.tagName==='IMG' && !source.naturalWidth))return -1;
    reader.drawImage(source,0,0,160,20,0,0,8,1);
    const pixels=reader.getImageData(0,0,8,1).data;
    let index=0;
    for(let bit=0;bit<8;bit++)if(pixels[bit*4]>126)index|=1<<bit;
    return index;
  };
  return Object.fromEntries(Object.entries(sequences).map(([codec,items])=>[codec,Math.round(items.reduce((sum,p)=>sum+p.data.length*.75,0)/count)]));
}

async function measure({codec,session,detached,fps,count}){
  await setupSource(codec,session);
  requests.length=0;
  const input=[],cost=[],displayed=[],probes=[];
  let previous=-1,dirty=false,done=false,resizes=0;
  const canvas=document.querySelector(selector+' .video-canvas');
  const img=document.querySelector(selector+' .video-image');
  const observer=new MutationObserver(records=>resizes+=records.length);
  observer.observe(canvas,{attributes:true,attributeFilter:['width','height']});
  const original=CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage=function(...args){
    const result=original.apply(this,args);
    if(this.canvas===canvas)dirty=true;
    return result;
  };
  img.onload=()=>{dirty=true;};
  function inspect(){
    if(done)return;
    if(dirty){
      const now=performance.now(),index=readFrame();
      probes.push(performance.now()-now);
      if(index!==previous){displayed.push({index,time:now});previous=index;}
      dirty=false;
    }
    requestAnimationFrame(inspect);
  }
  requestAnimationFrame(inspect);
  const jitter=[0,5,14,2,7,19,4,0,12,8,2,15,4,9,0,18,6];
  const start=performance.now()+30;
  for(let i=0;i<count;i++){
    const deadline=start+i*1000/fps+jitter[i%jitter.length];
    const wait=deadline-performance.now();
    if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
    const received=performance.now();
    input.push(received);deliver(i);cost.push(performance.now()-received);
    // Real UI work in the conversation. Detached playback has no chat.
    if(!detached && i%10===4){state.peers[0].speaking=!state.peers[0].speaking;render();}
  }
  await new Promise(resolve=>setTimeout(resolve,150));
  done=true;
  observer.disconnect();img.onload=null;
  CanvasRenderingContext2D.prototype.drawImage=original;
  const frames=displayed.filter(f=>f.index>=15);
  const times=frames.map(f=>f.time);
  const gaps=times.slice(1).map((value,n)=>value-times[n]);
  const delay=frames.map(f=>f.time-input[f.index]);
  return {frames:frames.length,expected:count-15,first:displayed[0]?.index,last:previous,
    backwards:displayed.some((f,i)=>i>0&&f.index<=displayed[i-1].index),
    costs:cost.slice(15),gaps,delay,probes,resizes,requests:requests.length};
}
function metric(values){
  const sorted=[...values].sort((a,b)=>a-b);
  const average=sorted.reduce((sum,n)=>sum+n,0)/sorted.length;
  const rounded=value=>Math.round(value*100)/100;
  return {avg:rounded(average),p95:rounded(sorted[Math.ceil(sorted.length*.95)-1])};
}
function summary(samples){
  const gather=name=>metric(samples.flatMap(s=>s[name]));
  return {
    frames:samples.map(s=>s.frames),resizes:samples.map(s=>s.resizes),requests:samples.map(s=>s.requests),
    inputMs:gather('costs'),intervalMs:gather('gaps'),latencyMs:gather('delay'),probeMs:gather('probes')
  };
}
async function bench(browser,detached){
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>{console.error(error);errors.push(error.message);});
  if(detached)await page.addInitScript(detachedFixture);
  else await page.addInitScript(fixture,'dark');
  await page.goto('http://127.0.0.1:'+server.address().port+(detached?'/viewer.html':'/'));
  if(!detached)await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
  const bytes=await page.evaluate(generate,{width,height,fps,count,detached});
  const label=detached?'detached':'embedded';
  console.log(label,'mean compressed frame size',bytes);
  const result={bytes};
  for(const codec of ['vp8','jpeg']){
    const samples=[];
    for(let i=0;i<runs;i++){
      const sample=await page.evaluate(measure,{codec,session:label+'-'+codec+'-'+i,detached,fps,count});
      assert.equal(sample.last,count-1);
      assert.equal(sample.backwards,false);
      assert.equal(sample.requests,0);
      assert.ok(sample.frames>=sample.expected*.8,JSON.stringify(summary([sample])));
      samples.push(sample);
    }
    result[codec]={...summary(samples),runs:samples.map(sample=>summary([sample]))};
    console.log(label,codec,JSON.stringify(summary(samples)));
  }
  assert.deepEqual(errors,[]);
  await page.close();
  return result;
}
(async()=>{
  fs.mkdirSync(output,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const report={version:browser.version(),width,height,fps,count,runs,
      embedded:await bench(browser,false),detached:await bench(browser,true)};
    const filename=process.argv.includes('--baseline')?'before.json':'after.json';
    fs.writeFileSync(path.join(output,filename),JSON.stringify(report,null,2));
  }finally{await browser.close();server.close();}
})().catch(err=>{console.error(err);server.close();process.exitCode=1;});
