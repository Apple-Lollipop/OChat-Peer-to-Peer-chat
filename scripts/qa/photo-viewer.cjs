/* Real message previews, fixture-only PNGs. No native capture or user files. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');

function images(){
  const original=window.__TAURI__.core.invoke;
  window.imageCalls=0;
  window.__TAURI__.core.invoke=async(command,args={})=>{
    if(command!=='message_image')return original(command,args);
    window.imageCalls++;
    const canvas=document.createElement('canvas'),g=canvas.getContext('2d');
    const portrait=args.hash.startsWith('e');
    canvas.width=portrait?920:1800;canvas.height=portrait?1640:1120;
    const gradient=g.createLinearGradient(0,0,canvas.width,canvas.height);
    gradient.addColorStop(0,'#1c3551');gradient.addColorStop(1,'#19837e');
    g.fillStyle=gradient;g.fillRect(0,0,canvas.width,canvas.height);
    for(let i=0;i<canvas.width;i+=80)for(let y=0;y<canvas.height;y+=80){
      g.fillStyle='#fffc';g.beginPath();g.arc(i,y,2,0,Math.PI*2);g.fill();
    }
    const cx=canvas.width/2,cy=canvas.height/2;
    g.fillStyle='#ffbb67';g.beginPath();g.arc(cx-130,cy-65,124,0,Math.PI*2);g.fill();
    g.fillStyle='#53c9c7';g.fillRect(cx-128,cy,310,172);
    g.strokeStyle='#fff';g.lineWidth=7;g.strokeRect(cx+20,cy-130,200,200);
    return canvas.toDataURL();
  };
}
async function run(browser,theme,language,width,height,direct,output=path.resolve('releases/reports/photo-viewer')){
  fs.mkdirSync(output,{recursive:true});
  const page=await browser.newPage({viewport:{width,height},colorScheme:theme,locale:language==='fr'?'fr-FR':'en-US',reducedMotion:'reduce'});
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+images.toString()+')();'});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>document.body.dataset.qaReady==='true');
  await page.evaluate(async({language,direct})=>{
    window.OchatI18n.use(language);
    if(direct)await selectRoom(allRooms().find(r=>r.capacity===2).id);
    await handleEvent({type:'message',room:state.room.id,channel:state.text_channel||null,id:'zoom-image',
      peer:direct?state.id:state.peers[0].id,name:direct?state.name:'Maya',
      text:'ochat-image:'+(direct?'e':'d').repeat(64),timestamp:Date.now(),emojis:[]});
  },{language,direct});
  const get=id=>page.locator('#'+id),full=get('photo-viewer-image'),view=get('photo-viewport');
  const dialog=get('profile-photo-dialog');
  const thumb=page.locator('#timeline .message-image-media.ready .message-image-full').last();
  const shot=label=>page.screenshot({path:path.join(output,[theme,language,width,label].join('-')+'.png')});
  const box=()=>full.boundingBox();
  await thumb.waitFor();
  if(direct)await thumb.press('Enter');else await thumb.click();
  await dialog.waitFor();
  await page.waitForFunction(()=>!!document.getElementById('photo-viewer-image').style.transform);
  await page.evaluate(()=>document.fonts.ready);
  const stage=await view.boundingBox(),initial=await box();
  assert.ok(stage.y>=30 && stage.height>200);
  assert.ok(initial.width<=stage.width+1 && initial.height<=stage.height+1);
  assert.ok(Math.abs(initial.width-stage.width)<1 || Math.abs(initial.height-stage.height)<1);
  assert.equal(await get('photo-fit').textContent(),language==='fr'?'Ajuster':'Fit');
  assert.equal(await get('photo-in').getAttribute('aria-label'),language==='fr'?'Zoom avant':'Zoom in');
  await shot('fit');
  for(let i=0;i<7;i++)await get('photo-in').click();
  const before=await box();
  assert.ok(before.width>stage.width && before.height>stage.height,JSON.stringify({before,stage}));
  const x=Math.floor(stage.x+stage.width*.57),y=Math.floor(stage.y+stage.height*.55);
  await page.mouse.move(x,y);await page.mouse.wheel(0,-100);
  await page.waitForFunction(w=>document.getElementById('photo-viewer-image').getBoundingClientRect().width>w,before.width);
  const after=await box();
  assert.ok(Math.abs((x-before.x)/before.width-(x-after.x)/after.width)<.001);
  assert.ok(Math.abs((y-before.y)/before.height-(y-after.y)/after.height)<.001);
  await page.mouse.down();await page.mouse.move(x+50,y+30,{steps:5});await page.mouse.up();
  const moved=await box();
  assert.ok(Math.abs(moved.x-after.x-50)<1 && Math.abs(moved.y-after.y-30)<1);
  await page.keyboard.press('ArrowDown');
  assert.ok(Math.abs((await box()).y-moved.y+42)<1);
  await shot('zoomed');
  await page.keyboard.press('0');
  assert.ok(Math.abs((await box()).width-initial.width)<1);
  await page.keyboard.press('1');
  assert.equal(await get('photo-percent').textContent(),'100%');
  await page.keyboard.press('=');
  assert.equal(await get('photo-percent').textContent(),'125%');
  await page.keyboard.press('-');
  assert.equal(await get('photo-percent').textContent(),'100%');
  await get('photo-out').click();
  await get('photo-fit').click();
  await page.setViewportSize({width:540,height:590});
  await page.waitForFunction(()=>{
    const img=document.getElementById('photo-viewer-image').getBoundingClientRect();
    const area=document.getElementById('photo-viewport').getBoundingClientRect();
    return img.width<=area.width+1 && img.height<=area.height+1;
  });
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1));
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.getElementById('photo-viewer-image').getAttribute('src'));
  assert.equal(await get('photo-viewer-name').textContent(),'');
  assert.equal(await full.evaluate(img=>img.style.transform),'');
  await thumb.click();
  await page.waitForFunction(()=>document.getElementById('photo-out').disabled);
  assert.equal(await page.evaluate(()=>imageCalls),1);
  if(direct){
    await page.evaluate(()=>lockAccount());
    await dialog.waitFor({state:'hidden'});
  }else{
    await thumb.evaluate(img=>img.closest('.inline-image').remove());
    await dialog.waitFor({state:'hidden'});
  }
  await page.waitForFunction(()=>!document.getElementById('photo-viewer-image').getAttribute('src'));
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('OK',theme,language,width,direct?'direct':'group');
}
module.exports={run};
if(require.main===module)(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    await run(browser,'dark','fr',1180,800,false);
    await run(browser,'light','en',480,520,true);
    await run(browser,'light','fr',480,520,false);
    await run(browser,'dark','en',1180,800,true);
  }finally{await browser.close();server.close();}
})().catch(err=>{console.error(err);server.close();process.exitCode=1;});
