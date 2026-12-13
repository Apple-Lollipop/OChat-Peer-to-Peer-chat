const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
async function setup(t,fail=false){
 const {Window}=await import('happy-dom');const w=new Window({settings:{enableJavaScriptEvaluation:true,suppressInsecureJavaScriptEnvironmentWarning:true}});t.after(()=>w.happyDOM.close());
 w.document.documentElement.dataset.privateViewer='true';w.document.body.innerHTML='<strong id="viewer-title"></strong><button id="viewer-fullscreen"></button><input id="viewer-on-top" type="checkbox"><main id="viewer-surface"></main><footer id="viewer-status"></footer>';
 const initial={room:'room-a',peer:'peer-a',media:'voice-a',session:'session-a',token:'token-a',title:'Private video',theme:'dark'},calls=[],packets=[],states=[];let channel,request,disposed=false;
 const renderer={packet:p=>packets.push(p),clear:s=>states.push(s),dispose:()=>disposed=true};w.OchatVideoRenderer={create:(_surface,options)=>{request=options.requestKeyframe;return renderer;}};w.OchatFullscreen={toggle:async target=>calls.push(['fullscreen',target.id])};
 class Channel {constructor(){channel=this;}}
 w.__TAURI__={core:{Channel,invoke:async(command,args)=>{calls.push([command,args]);if(command==='visual_viewer_status'){assert.ok(args.channel instanceof Channel);if(fail)throw Error('Ended');return initial;}assert.equal(command,'request_visual_keyframe');}},event:{listen:()=>{throw Error('General events must be denied');}},window:{getCurrentWindow:()=>({setAlwaysOnTop:async value=>calls.push(['on-top',value])})}};
 w.eval(fs.readFileSync('ui/viewer.js','utf8'));await new Promise(resolve=>setTimeout(resolve,0));return {w,initial,calls,packets,states,get channel(){return channel;},request:event=>request(event),get disposed(){return disposed;}};
}
test('detached viewer uses a private IPC channel and retains scoped frame, keyframe and window controls',async t=>{
 const s=await setup(t);assert.equal(s.w.document.getElementById('viewer-title').textContent,'Private video');
 s.channel.onmessage({kind:'frame',payload:{token:'wrong',packet:{sequence:0}}});assert.equal(s.packets.length,0);
 s.channel.onmessage({kind:'frame',payload:{token:'token-a',packet:{sequence:1}}});assert.equal(s.packets[0].sequence,1);
 s.request({control:{session:'session-a'}});assert.equal(s.calls.at(-1)[0],'request_visual_keyframe');assert.equal(s.calls.at(-1)[1].room,'room-a');
 s.channel.onmessage({kind:'status',payload:{...s.initial,room:'room-b',peer:'peer-b',token:'token-b',title:'Other selected video'}});
 s.channel.onmessage({kind:'frame',payload:{token:'token-a',packet:{sequence:2}}});assert.equal(s.packets.length,1);
 s.channel.onmessage({kind:'frame',payload:{token:'token-b',packet:{sequence:3}}});assert.equal(s.packets.length,2);
 s.request({control:{session:'session-b'}});assert.equal(s.calls.at(-1)[1].peer,'peer-b');
 s.w.document.getElementById('viewer-fullscreen').click();s.w.document.getElementById('viewer-on-top').dispatchEvent(new s.w.Event('change'));await new Promise(resolve=>setTimeout(resolve,0));assert.ok(s.calls.some(c=>c[0]==='fullscreen'));assert.ok(s.calls.some(c=>c[0]==='on-top'));
 s.w.dispatchEvent(new s.w.Event('beforeunload'));assert.equal(s.disposed,true);s.channel.onmessage({kind:'frame',payload:{token:'token-b',packet:{sequence:4}}});assert.equal(s.packets.length,2);
});
test('a viewer opened after sharing ends fails closed without subscribing to general events',async t=>{const s=await setup(t,true);assert.match(s.w.document.getElementById('viewer-status').textContent,/Sharing|Close this window/);assert.equal(s.packets.length,0);assert.equal(s.calls.length,1);});

test('a repeated status never blanks the detached video or restarts a disposed viewer',async t=>{
 const s=await setup(t);
 s.channel.onmessage({kind:'status',payload:{...s.initial,title:'Updated title'}});
 assert.equal(s.states.length,1);
 assert.equal(s.w.document.getElementById('viewer-title').textContent,'Updated title');
 s.w.dispatchEvent(new s.w.Event('beforeunload'));
 s.channel.onmessage({kind:'status',payload:{...s.initial,token:'new'}});
 s.channel.onmessage({kind:'frame',payload:{token:'new',packet:{sequence:4}}});
 assert.equal(s.states.length,1);
 assert.equal(s.packets.length,0);
});

async function player(t){
 const {Window}=await import('happy-dom');
 const w=new Window({settings:{enableJavaScriptEvaluation:true,suppressInsecureJavaScriptEnvironmentWarning:true}});
 t.after(()=>w.happyDOM.close());
 const instances=[],decoded=[],drawn=[],requests=[],freed=[];
 w.VideoDecoder=class{
   constructor(callbacks){this.callbacks=callbacks;this.decodeQueueSize=0;instances.push(this);}
   configure(config){this.config=config;}
   decode(chunk){decoded.push(chunk.timestamp);}
   close(){this.closed=true;}
 };
 w.EncodedVideoChunk=class{constructor(chunk){Object.assign(this,chunk);}};
 w.eval(fs.readFileSync('ui/video-renderer.js','utf8'));
 const container=w.document.createElement('div');
 const renderer=w.OchatVideoRenderer.create(container,{requestKeyframe:e=>requests.push(e.sequence)});
 const canvas=container.querySelector('canvas'),image=container.querySelector('img');
 canvas.getContext=()=>({drawImage:frame=>drawn.push(frame.timestamp)});
 const packet=(sequence,key=false,codec='vp8',session='first')=>renderer.packet({
   type:'visual_packet',sequence,key,data:'AAAA',timestamp:sequence*33333,
   control:{session,profile:{codec,width:1280,height:720,fps:30}}
 });
 const output=(instance,n)=>instance.callbacks.output({displayWidth:1280,displayHeight:720,timestamp:n*33333,close:()=>freed.push(n)});
 return {w,renderer,instances,decoded,drawn,requests,freed,packet,output,canvas,image};
}

test('the renderer bounds VP8 decode work, waits for a new key and closes abandoned pictures',async t=>{
 const s=await player(t);
 s.packet(1,true);
 const first=s.instances[0];
 s.output(first,1);
 first.decodeQueueSize=3;
 s.packet(2);s.packet(3);
 assert.deepEqual(s.requests,[2]);
 assert.deepEqual(s.decoded,[33333]);
 s.packet(4,true);
 assert.equal(first.closed,true);
 s.output(first,2);
 const second=s.instances[1];
 s.output(second,4);
 assert.deepEqual(s.drawn,[33333,133332]);
 s.packet(1,false,'vp8','new');
 assert.deepEqual(s.requests,[2,1]);
 assert.equal(second.closed,true);
 s.packet(2,true,'vp8','new');s.output(second,5);
 assert.equal(s.drawn.length,2);
 s.renderer.dispose();s.output(s.instances[2],2);
 assert.deepEqual(s.freed,[1,2,4,5,2]);
 assert.equal(s.drawn.length,2);
});

test('JPEG supports legacy frames and cannot be rolled backwards by late sequenced packets',async t=>{
 const s=await player(t);
 s.renderer.packet({type:'visual_frame',session:'old',data_url:'data:image/jpeg;base64,YQ=='});
 assert.match(s.image.src,/YQ==$/);
 s.packet(3,true,'jpeg');
 s.renderer.packet({type:'visual_packet',sequence:1,data:'YmJi',control:{session:'first',profile:{codec:'jpeg',width:320,height:180,fps:10}}});
 assert.match(s.image.src,/AAAA$/);
 s.renderer.clear();
 assert.equal(s.image.getAttribute('src'),null);
 assert.equal(s.canvas.hidden,true);
 assert.equal(s.image.hidden,true);
 s.renderer.dispose();
});
