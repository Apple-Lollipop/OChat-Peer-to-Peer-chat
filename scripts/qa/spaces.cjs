/* Isolated Edge fixture. No live accounts, native windows or media devices. */
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const output=path.resolve(process.env.OCHAT_QA_OUTPUT || path.join(__dirname,'../../releases/reports/spaces'));
const viewport=width=>({width,height:width===480?520:width===360?640:800});
const group='#room-conversation-tabs .conversation-tab';
const direct='#private-conversation-tabs .conversation-tab';

function workspaceFixture(){
  const invoke=window.__TAURI__.core.invoke;
  // Use the pointer-based reordering path used by desktop Windows.
  window.__TAURI__.window={getCurrentWindow:()=>null};
  window.__TAURI__.core.invoke=async(command,args={})=>{
    if(command==='save_workspace')return args.workspace;
    if(command==='save_conversation_layout'){window.__savedLayout=args.layout;return args.layout;}
    if(command==='select_room' && window.__pauseSwitch){
      window.__pauseSwitch=false;await new Promise(resolve=>window.__releaseSwitch=resolve);
    }
    return invoke(command,args);
  };
}
async function check(page,space){
  await page.waitForFunction(space=>document.body.dataset.space===space,space);
  const active=space==='groups'?'#spaces-groups':'#friends-button';
  assert.equal(await page.getAttribute(active,'aria-pressed'),'true');
  assert.equal(await page.locator('#navigation-dialog .spaces-tabs [aria-pressed=true]').count(),1);
  const problems=await page.locator('#navigation-dialog').evaluate(nav=>{
    const bad=[];
    const header=document.querySelector('.app-header').getBoundingClientRect();
    if(nav.getBoundingClientRect().top<header.bottom)bad.push('titlebar');
    const selectors='.spaces-tabs button,#conversation-create-toggle,#quick-switcher,#activity-button,#transfers-button,#settings-button,#account-menu-toggle';
    for(const node of nav.querySelectorAll(selectors)){
      const {x,y,width,height}=node.getBoundingClientRect();
      if(width<28 || height<28 || node.scrollWidth>node.clientWidth+1 || !node.contains(document.elementFromPoint(x+width/2,y+height/2)))bad.push([node.id,width,height,node.scrollWidth]);
    }
    if(nav.scrollWidth>nav.clientWidth+1 || document.documentElement.scrollWidth>innerWidth)bad.push('overflow');
    return bad;
  });
  assert.deepEqual(problems,[]);
  if(space==='groups'){
    assert.ok(await page.locator('#home-direct-tabs').isHidden());
    assert.ok(await page.locator('#spaces-directory').isHidden());
  }else{
    assert.ok(await page.locator('#navigation-dialog #conversation-tabs').isHidden());
    assert.ok(await page.locator('#room-channels').isHidden());
    assert.ok(await page.locator('#spaces-directory').isVisible());
  }
}
async function inspect(browser,theme,language){
  const page=await browser.newPage({viewport:viewport(1180),locale:language==='fr'?'fr-FR':'en-US',colorScheme:theme,reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  const capture=async name=>{
    await page.mouse.move(2,2);
    await page.screenshot({path:path.join(output,[theme,language,page.viewportSize().width,name].join('-')+'.png')});
  };
  await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+workspaceFixture.toString()+')();'});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>window.__qaError || document.body.dataset.qaReady);
  assert.equal(await page.evaluate(()=>window.__qaError),undefined);
  const key=name=>page.keyboard.press(name);
  const menu=async()=>{if(!await page.locator('#navigation-dialog').isVisible())await page.click('#navigation-toggle');};
  const ready=async kind=>page.waitForFunction(kind=>document.body.dataset.conversationKind===kind && document.body.dataset.homeOpen==='false' && !historyLoading && pendingSelection===null,kind);
  await check(page,'groups');
  assert.equal(await page.locator('#spaces-groups').evaluate(node=>node.firstChild.data),language==='fr'?'Groupes':'Groups');
  assert.equal(await page.locator('#friends-button .nav-label').textContent(),language==='fr'?'Amis':'Friends');
  assert.equal(await page.getAttribute('#friends-button','data-count'),'4');
  await page.fill('#message','Group draft');
  // Inspect another group before opening its chat or joining any audio.
  const beforeRoom=await page.evaluate(async()=>{
    const room={...state.room,id:'background',name:'Design'};
    rooms.push(room);unread.set(room.id,3);
    const peer=state.peers[0];
    const peers=[
      {...peer,name:'Léa',voice:false},{...peer,id:'b',name:'Eden',voice:false},
      {...peer,id:'c',name:'Lucas',voice:false},{...peer,id:'d',name:'Hidden',availability:'invisible'},
      {...peer,id:'e',name:'Offline',online:false}
    ];
    await handleEvent({type:'room_state',snapshot:{...state,room,peers,members:peers}});
    return selectedRoom;
  });
  const presence=page.locator('#room-conversation-tabs [data-key="background"] .group-presence');
  const summary=presence.locator('summary');
  assert.equal(await summary.locator('strong').textContent(),'3');
  assert.equal(await summary.locator('span').textContent(),'Eden, Léa +1');
  await summary.press('Enter');
  await presence.locator('li').first().waitFor();
  assert.deepEqual(await presence.locator('li>span:last-child').allTextContents(),['Eden','Léa','Lucas']);
  await capture('online');
  await page.evaluate(async()=>{
    const s=roomSnapshots.get('background');
    await handleEvent({type:'room_state',snapshot:{...s,peers:s.peers.slice(1)}});
  });
  assert.equal(await presence.locator('li').count(),2);
  assert.equal(await summary.locator('strong').textContent(),'2');
  await summary.press('Escape');
  assert.equal(await presence.evaluate(d=>d.open),false);
  await page.evaluate(()=>handleEvent({type:'room_state',snapshot:{...roomSnapshots.get('background'),peers:[]}}));
  assert.equal(await presence.textContent(),language==='fr'?'Aucun autre membre en ligne':'No other members online');
  await presence.dblclick();
  assert.equal(await page.evaluate(()=>getSelection().toString()),'');
  const box=await presence.boundingBox();
  await page.mouse.move(box.x+4,box.y+box.height/2);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width-4,box.y+box.height/2,{steps:8});
  await page.mouse.up();
  assert.equal(await page.evaluate(()=>getSelection().toString()),'');
  await page.evaluate(()=>handleEvent({type:'room_disconnected',room:'background'}));
  assert.equal(await presence.textContent(),language==='fr'?'Présence indisponible':'Presence unavailable');
  assert.deepEqual(await page.evaluate(()=>[selectedRoom,unread.get('background'),state.voice,$('message').value]),[beforeRoom,3,false,'Group draft']);
  await page.evaluate(()=>{rooms=rooms.filter(room=>room.id!=='background');roomMembers.delete('background');unread.delete('background');render();});
  await page.evaluate(()=>{
    state.voice=true;state.voice_channel=state.channels.find(c=>c.kind==='voice').id;
    roomSnapshots.set(state.room.id,state);render();
  });
  await capture('groups');
  await page.locator('#spaces-groups').focus();await key('ArrowRight');await key('Enter');
  await check(page,'friends');
  await page.locator('#navigation-friends').waitFor();
  assert.equal(await page.textContent('#spaces-directory .spaces-count'),'1');
  assert.ok(await page.locator('#voice-bar').isVisible());
  await capture('friends');
  await page.locator(direct).first().click();await ready('direct');await check(page,'friends');
  await page.fill('#message','Private draft');await capture('private');
  assert.ok(await page.locator('#voice-bar').isVisible());
  await page.click('#spaces-groups');await ready('room');await check(page,'groups');
  assert.equal(await page.inputValue('#message'),'Group draft');
  await page.click('#friends-button');await ready('direct');await check(page,'friends');
  assert.equal(await page.inputValue('#message'),'Private draft');
  // A slow group selection must not reopen that conversation over Contacts.
  await page.evaluate(()=>{window.__pauseSwitch=true;});
  await page.click('#spaces-groups');
  await page.waitForFunction(()=>typeof window.__releaseSwitch==='function');
  await page.click('#friends-button');
  await page.evaluate(()=>window.__releaseSwitch());
  await page.locator('#navigation-friends').waitFor();
  assert.equal(await page.evaluate(()=>document.body.dataset.space),'friends');
  await page.click('#spaces-directory');await page.locator('#navigation-friends').waitFor();
  await page.click('#spaces-groups');await ready('room');
  await page.click('#friends-button');await page.locator('#navigation-friends').waitFor();
  await page.click('#spaces-groups');await ready('room');
  // Opening through global search must also change spaces.
  await key('Control+k');await page.fill('#command-palette input','Maya');await key('Enter');
  await ready('direct');await check(page,'friends');
  assert.ok(await page.locator('#voice-bar').isVisible());
  await page.click('#spaces-groups');await ready('room');
  for(const width of [360,480,780]){
    await page.setViewportSize(viewport(width));await menu();await check(page,'groups');
    await page.locator('#room-channels').waitFor();
    await capture('groups');
    const before=await page.evaluate(()=>[selectedRoom,unread.get(rooms.find(room=>room.capacity===2).id),$('message').value]);
    await page.click('#friends-button');await check(page,'friends');await capture('friends');
    assert.deepEqual(await page.evaluate(()=>[selectedRoom,unread.get(rooms.find(room=>room.capacity===2).id),$('message').value]),before);
    await key('Escape');await menu();await check(page,'groups');
    await page.click('#friends-button');await page.click('#spaces-directory');
    await page.locator('#navigation-friends').waitFor();await page.locator('#navigation-dialog').waitFor({state:'hidden'});
    await menu();await check(page,'friends');
    await page.locator(direct).first().click();await ready('direct');
    assert.equal(await page.inputValue('#message'),'Private draft');
    await menu();await check(page,'friends');await page.click('#spaces-groups');await check(page,'groups');
    await page.locator(group).first().click();await ready('room');
    assert.equal(await page.inputValue('#message'),'Group draft');
    assert.ok(await page.locator('#voice-bar').isVisible());
  }
  for(const width of [1000,1180,1440,1600]){
    await page.setViewportSize(viewport(width));await page.locator('#navigation-dialog').waitFor();
    await check(page,'groups');await capture('groups');
    await page.click('#friends-button');await check(page,'friends');await capture('friends');
    await page.click('#spaces-groups');await ready('room');
  }
  await page.click('#rail-mode');await page.locator('#conversation-rail').waitFor();
  await page.click('#friends-button');await check(page,'friends');await capture('rail');
  await page.locator('#conversation-rail .conversation-tab').first().click();await ready('room');
  await check(page,'groups');
  await page.click('#rail-mode');await page.locator('#conversation-rail').waitFor({state:'hidden'});
  await page.click('#friends-button');await check(page,'friends');
  await page.click('#spaces-direct-add');await page.locator('#create-dialog[open]').waitFor();await key('Escape');
  await page.locator('#conversation-create-toggle').click();
  await page.locator('#new-room').click();await page.locator('#create-dialog[open]').waitFor();await key('Escape');
  await page.click('#spaces-groups');await ready('room');
  await page.evaluate(()=>{
    const a=rooms.find(room=>room.capacity===2);
    rooms.push({id:'extra-1',name:'Alex',capacity:2},{id:'extra-2',name:'Sam',capacity:2});
    unread.set(a.id,130);unread.set(selectedRoom,120);
    return saveLayout({order:[a.id,'extra-1','extra-2',selectedRoom],pinned:[a.id]});
  });
  await page.locator('#navigation-dialog .resize-panel').press('Home');
  await check(page,'groups');await capture('narrow');
  await page.click('#friends-button');await check(page,'friends');
  const order=()=>page.locator('#private-conversation-tabs [data-key]').evaluateAll(nodes=>nodes.map(node=>node.dataset.key));
  const first=(await order())[0];
  const extra=id=>page.locator('[data-key="'+id+'"] .conversation-tab');
  await extra('extra-1').press('Alt+ArrowDown');
  assert.deepEqual(await order(),[first,'extra-2','extra-1']);
  const a=await extra('extra-1').boundingBox(),b=await extra('extra-2').boundingBox();
  await page.mouse.move(a.x+16,a.y+16);await page.mouse.down();
  await page.mouse.move(b.x+16,b.y+5,{steps:10});await page.mouse.up();
  assert.deepEqual(await order(),[first,'extra-1','extra-2']);
  assert.equal(await page.locator('.dragging,[data-drop]').count(),0);
  await extra('extra-1').press('Alt+ArrowUp');
  assert.deepEqual(await order(),[first,'extra-1','extra-2']);
  await page.evaluate(()=>saveLayout({...conversationLayout,preferences:{'extra-1':{archived:true}}}));
  assert.ok(await extra('extra-1').isHidden());
  await page.locator(direct).first().press('ArrowDown');
  assert.ok(await extra('extra-2').evaluate(node=>node===document.activeElement));
  await capture('private-ordered');
  await page.evaluate(()=>{
    for(const room of allRooms())deletedRooms.add(room.id);
    state={...state,room:null,voice:false,channels:[],peers:[],members:[]};
    selectedRoom=null;roomSnapshots.clear();rooms=[];render();
  });
  await page.click('#spaces-groups');await page.locator('#spaces-welcome').waitFor();await capture('empty');
  await page.click('#spaces-welcome .secondary');await page.locator('#join-dialog[open]').waitFor();await key('Escape');
  await page.click('#friends-button');await page.locator('#spaces-empty-direct').waitFor();
  // The very first accepted friend should make the private list visible
  // even when neither side has ever created a room or sent a message.
  await page.evaluate(async()=>{
    const core=window.__TAURI__.core,invoke=core.invoke;
    core.invoke=async(command,args)=>command==='list_friends'?
      [{peer:'c'.repeat(64),name:'Noah',status:'accepted',direct_room:null}]:invoke(command,args);
    await handleEvent({type:'friends_changed'});
  });
  const shortcut=page.locator('#private-conversation-tabs .contact-shortcut [role=tab]');
  await shortcut.waitFor();
  assert.equal(await shortcut.locator('strong').innerText(),'Noah');
  assert.equal(await page.locator('#spaces-empty-direct').isVisible(),false);
  assert.equal(await page.locator('#private-conversation-tabs .tab-more').count(),0);
  await shortcut.press('Alt+ArrowUp');
  assert.equal(await page.evaluate(()=>allRooms().length),0);
  assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>c.command==='open_direct')),false);
  await capture('new-contact');
  assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>['join_voice_channel','stop_voice','start_call','reconnect_room'].includes(c.command))),false);
  await page.evaluate(()=>lockAccount());assert.equal(await page.evaluate(()=>document.body.dataset.space),undefined);
  assert.deepEqual(errors,[]);
  console.log(theme,language,'OK');await page.close();
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    for(const [theme,language] of [['dark','fr'],['light','en'],['light','fr'],['dark','en']])await inspect(browser,theme,language);
  }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
