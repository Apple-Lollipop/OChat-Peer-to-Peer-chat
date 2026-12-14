/* Run with node scripts/qa/chat-refresh.cjs [--screenshots]. Local fixtures only. */
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {fixture, server} = require('./visual.cjs');

async function check(browser, width, theme) {
  const page = await browser.newPage({
    viewport: {width, height: width === 480 ? 520 : 800}, reducedMotion:'reduce', colorScheme:theme, locale:'en-US'
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  try {
    await page.addInitScript(fixture,theme);
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForFunction(() => document.body.dataset.qaReady === 'true' || window.__qaError);
    assert.equal(await page.evaluate(() => window.__qaError),undefined);
    const field = page.locator('#message'), plus = page.locator('#composer-add');
    const key = value => page.keyboard.press(value);
    const active = selector => page.waitForFunction(sel => document.activeElement.matches(sel), selector);
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await field.getAttribute('placeholder'),'Write in #general…');
    assert.equal(await page.isVisible('#send-button'),false);
    assert.equal(await page.isVisible('#rich-text-toolbar'),false);
    for (const id of ['composer-add','emoji-button','gif-button','voice-message-button']) {
      const rect = await page.locator('#'+id).boundingBox();
      assert.ok(rect && rect.width >= 36 && rect.height >= 36, id);
    }
    await plus.focus();
    await key('ArrowDown');
    await active('[data-control="attach-button"]');
    await key('ArrowDown');
    await active('[data-control="formatting-toggle"]');
    assert.equal(await page.locator('[data-control="gif-button"]').count(),0);
    await key('Escape');
    await active('#composer-add');
    await plus.click();
    await key('End');
    await key('Enter');
    await active('#rich-text-toolbar button');
    await key('Escape');
    assert.equal(await page.isVisible('#rich-text-toolbar'),false);
    await field.fill('Draft in general');
    assert.equal(await page.isVisible('#send-button'),true);
    await key('Control+a');
    await page.locator('#rich-text-toolbar').waitFor();
    await key('End');
    await page.locator('#rich-text-toolbar').waitFor({state:'hidden'});
    const go = name => page.evaluate(name => selectTextChannel(state.channels.find(c => c.name === name).id),name);
    await go('projects');
    assert.equal(await field.inputValue(),'');
    await field.fill('Draft in projects');
    await go('general');
    assert.equal(await field.inputValue(),'Draft in general');
    await field.fill('');

    await page.evaluate(() => {
      settings.workspace = {...settings.workspace, language:'fr'};
      window.OchatI18n.use('fr');
      const room = selectedRoom, channel = selectedChannel();
      const own = document.querySelector('#timeline .message.own'), receiver = state.peers[0].id;
      window.__qaDelivered = (status,receipts) => {
        settings.read_receipts = receipts;
        deliveryStates.set(room+':'+own.dataset.messageId,{status,received:[receiver],expected:[receiver],read:[receiver]});
        renderDelivery(own);
      };
      window.__qaAppend = (i,peer,text,mentions=[]) => addMessage({
        type:'message',room,channel,peer,text,id:'fixture-'+i,name:'Send',timestamp:Date.now()+i*1000,emojis:[],mentions
      });
      window.__qaDelivered('delivered',false);
    });
    assert.equal(await field.getAttribute('placeholder'),'Écrire dans #general…');
    assert.equal(await field.getAttribute('aria-label'),'Écrire dans #general');
    await plus.click();
    await page.locator('[data-control="attach-button"]').click();
    assert.deepEqual(await page.evaluate(() => window.__qaCalls
      .filter(c => c.command === 'send_file').map(c => c.args.locale)),['fr']);
    await page.locator('#gif-button').click();
    await active('#risibank-search');
    await key('Escape');
    await active('#gif-button');
    const delivery = page.locator('.message.own .delivery-indicator');
    assert.equal(await delivery.getAttribute('aria-label'),'Reçu');
    await page.evaluate(() => window.__qaDelivered('delivered',true));
    assert.equal(await delivery.getAttribute('aria-label'),'Lu');
    await page.evaluate(() => window.__qaDelivered('failed',false));
    assert.equal(await delivery.getAttribute('aria-label'),'Réception non confirmée');
    assert.equal(await page.locator('.message-delivery button').isVisible(),true);

    await page.evaluate(() => {
      for (let i=0; i<100; i++) window.__qaAppend(i,state.peers[i%2].id,'Send');
      const peer = state.peers[0].id;
      window.__qaAppend(100,peer,'Send',[{peer:state.id,name:'Avery'}]);
      window.__qaAppend(101,peer,'ochat-image:'+'d'.repeat(64));
      window.__qaAppend(102,peer,'ochat-image:'+'e'.repeat(64));
    });
    await page.locator('[data-photo=second] .ready').waitFor();
    await settle();
    const rows = page.locator('#timeline article.message');
    assert.equal(await rows.count(),106);
    assert.equal(await page.locator('#timeline .mention-marker').count(),1);
    assert.equal(await page.locator('.mentions-you .message-author').textContent(),'Send');
    assert.equal(await page.locator('.mentions-you .bubble').textContent(),'Send');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#timeline *')].filter(n => n.tabIndex >= 0).length),1);
    const images = await page.locator('[data-photo] .message-image-media').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()));
    assert.ok(images[0].right < images[1].left && Math.abs(images[0].top-images[1].top)<2);
    assert.ok(await page.evaluate(() => document.querySelector('#timeline').scrollWidth <= document.querySelector('#timeline').clientWidth));
    await page.locator('#timeline article[tabindex="0"]').focus();
    await active('[data-message-id="fixture-102"]');
    await key('ArrowUp');
    await active('[data-message-id="fixture-101"]');
    await key('Shift+F10');
    await active('#message-tools-actions button');
    await key('ArrowDown');
    await active('#message-tools-actions button:nth-child(2)');
    await key('Escape');
    await active('[data-message-id="fixture-101"]');
    await key('F2');
    await active('[data-message-id="fixture-101"] img.message-image-full');
    await key('Escape');
    await key('Home');
    await page.locator('#history-jump').waitFor();
    await key('Escape');
    await active('#message');
    await page.locator('#history-jump').click();
    await active('article.message');

    await page.evaluate(() => {
      const room = selectedRoom, channel = selectedChannel(), peer = state.peers[0].id;
      const scope = {room,channel,peer,name:'Send',id:'file-qa'};
      addFile({...scope,offer:{id:scope.id,name:'Send',size:128},timestamp:Date.now()+150000,outgoing:false},true);
      window.__qaTransfer = (status,bytes) => transfer({...scope,status,bytes,total:128});
      window.__qaTransfer('receiving',64);
    });
    const file = page.locator('#timeline .file-card[data-file-id="file-qa"]');
    assert.equal(await file.locator('.file-name').textContent(),'Send');
    assert.equal(await file.locator('progress').evaluate(n=>n.position),0.5);
    await file.locator('.file-transfer button').click();
    assert.equal(await page.evaluate(() => window.__qaCalls.some(c=>c.command==='cancel_transfer' && c.args.id==='file-qa')),true);
    await page.evaluate(() => window.__qaTransfer('receiving',128));
    assert.match(await file.locator('.file-progress').textContent(),/Vérification de l’intégrité/);
    await page.evaluate(() => window.__qaTransfer('received',128));
    assert.match(await file.locator('.file-progress').textContent(),/intégrité vérifiée/);
    assert.equal(await file.locator('progress').count(),0);
    assert.deepEqual(errors,[]);
    console.log('OK',width,theme,'· 106 messages, 1 tab stop, keyboard, drafts, French, media and receipts');
  } finally { await page.close(); }
}

async function renderScene(mode) {
  // Synthetic messages use the regular history, attachment and delivery paths.
  // The two small illustrations are generated locally as test image payloads.
  function illustration(warm) {
    const canvas = document.createElement('canvas');
    canvas.width = 652;
    canvas.height = 400;
    const c = canvas.getContext('2d');
    const colors = warm ?
      ['#b74662','#ffb085','#ffe2ad','#fff6bd','#cd6b6d','#ac4c5f','#713954','#402c4e','#df8f82'] :
      ['#3869b5','#a0a5d9','#ffc2a9','#fff1c8','#756cb1','#485799','#273d75','#172b51','#778ac6'];
    const sky = c.createLinearGradient(0,0,0,315);
    sky.addColorStop(0,colors[0]);
    sky.addColorStop(.58,colors[1]);
    sky.addColorStop(.95,colors[2]);
    c.fillStyle = sky;
    c.fillRect(0,0,652,400);
    c.fillStyle = colors[3];
    c.beginPath();
    c.arc(warm ? 456 : 206,145,62,0,Math.PI*2);
    c.fill();
    function mountain(shade, points) {
      c.beginPath();
      c.moveTo(0,400);
      for (const [x,y] of points) c.lineTo(x,y);
      c.lineTo(652,400);
      c.fillStyle = colors[shade];
      c.fill();
    }
    mountain(4,[[0,125],[124,202],[181,178],[284,229],[398,163],[451,177],[535,110],[652,172]]);
    mountain(5,[[0,99],[86,152],[120,146],[292,247],[380,233],[535,178],[652,108]]);
    mountain(8,[[0,266],[652,266]]);
    mountain(6,[[0,188],[95,210],[150,239],[320,289],[164,295],[521,310],[652,300]]);
    mountain(7,[[0,235],[72,251],[131,297],[361,338],[536,297],[652,214]]);
    return canvas.toDataURL('image/png');
  }
  const room = selectedRoom, channel = selectedChannel();
  const self = state.id, [maya,noah] = state.peers;
  const entries = [], updates = [], images = [illustration(false),illustration(true)];
  const now = new Date();
  const day = new Date(now.getFullYear(),now.getMonth(),now.getDate(),10,0).getTime();
  const person = n => [maya,{id:self,name:state.name},noah][n];
  function add(who, seconds, text, extras={}) {
    const {id:peer,name} = person(who);
    const id = '65000000-0000-4000-8000-' + String(entries.length+1).padStart(12,'0');
    const timestamp = day+seconds*1000;
    const event = {type:'message',room,channel,peer,name,id,timestamp,text,emojis:[],mentions:[],...extras};
    entries.push({room,timestamp,event});
    return {peer,id};
  }
  function react(message,emoji,actor) {
    updates.push({room,message,actor,revision:1,change:{kind:'reaction',active:true,emoji}});
  }
  const busy = mode === 'busy';
  settings.workspace = {...settings.workspace, language:'fr', formatting_toolbar:busy?'always':'selection'};
  window.OchatI18n.use('fr');
  if (busy) {
    for (let i=0;i<80;i++) add(i%3,-11000+i*90,'On se retrouve à la salle pour les essais de lumière ?');
    const brief = add(0,60,'Le festival commence vendredi. La scène est prête, mais il manque les horaires définitifs et le plan des accès pour les équipes.');
    add(0,89,'On garde les heures proposées hier ?');
    add(1,270,'Oui, ouverture à 18 h. Je renvoie le programme.',{reply_to:brief});
    add(1,292,'Je serai sur place dès 17 h.');
    add(1,309,'On peut déposer le matériel à l’entrée nord.');
    add(0,350,'',{type:'member_joined'});
    add(2,352,'',{type:'member_joined'});
    add(1,356,'',{type:'member_joined'});
    const final = add(2,442,'J’ai mis à jour le plan et ajouté les accès pour les vélos.');
    react(final,'👍',self);
    react(final,'👍',maya.id);
    add(2,492,'',{type:'file_offered',outgoing:false,resolved:'received',
      offer:{id:'68000000-0000-4000-8000-000000000001',channel,name:'Programme du festival.pdf',size:2480143}});
    add(0,801,'Merci ! @Avery tu pourras vérifier le fichier avant de l’envoyer à l’imprimeur ?', {mentions:[{peer:self,name:'Avery'}]});
    add(0,807,'Le délai est un peu court, il lui faut le PDF avant midi.');
    add(1,962,'Je m’en occupe. On fait le point dans le salon vocal à 11 h ?');
  } else {
    add(0,1080,'J’ai préparé deux affiches pour le festival. Vous préférez laquelle ?');
    const blue = add(0,1082,'ochat-image:'+'d'.repeat(64));
    add(0,1084,'ochat-image:'+'e'.repeat(64));
    react(blue,'❤️',self);
    react(blue,'❤️',noah.id);
    add(1,1260,'La bleue ! On garde le titre en blanc ?');
    add(2,1440,'Oui, ça ressortira bien. Je suis dans Café si vous voulez en parler.');
  }
  const original = window.__qaBaseInvoke ||= window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke = async (command,args={}) => {
    if(command === 'history') return {entries,decisions:[],before:null,after:null};
    if(command === 'read_marker') return {room,through:day+(busy?770:1300)*1000,ids:[]};
    if(command === 'message_updates') return updates;
    if(command === 'message_image') return images[args.hash?.startsWith('d')?0:1];
    if(command === 'message_deliveries') return args.ids.map(id=>({id,room,status:'delivered',received:[maya.id],expected:[maya.id],read:[]}));
    return original(command,args);
  };
  document.querySelector('#message').value = '';
  renderComposer();
  await loadRoom(room);
  await document.fonts.ready;
}

const captures = process.argv.includes('--screenshots');
const folder = require('node:path').resolve(__dirname,'../../releases/reports/design-0.0.8/chat');
async function checkScenes(browser,width,theme) {
  const page = await browser.newPage({viewport:{width,height:width===480?520:800},
    colorScheme:theme,locale:'fr-FR',reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.addInitScript(fixture,theme);
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForFunction(()=>document.body.dataset.qaReady==='true' || window.__qaError);
    assert.equal(await page.evaluate(()=>window.__qaError),undefined);
    const settle = () => page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    for (const mode of ['gallery','busy']) {
      const busy = mode === 'busy';
      await page.evaluate(renderScene,mode);
      if (!busy) await page.locator('[data-photo=first] .message-image-media.ready').waitFor();
      await settle();
      const last = page.locator('#timeline article.message').last();
      if (busy) await last.hover();
      await settle();
      assert.equal(await page.locator('#timeline article.message').count(),busy?90:5);
      assert.equal(await page.locator('#timeline .reaction-chip.selected').count(),1);
      const metrics = await page.evaluate(()=>{
        const get = id=>document.getElementById(id);
        const box = id=>get(id).getBoundingClientRect();
        const timeline = get('timeline');
        return {
          horizontalOverflow:timeline.scrollWidth-timeline.clientWidth,
          inputOverflow:get('composer').scrollWidth-get('composer').clientWidth,
          fieldWidth:box('message').width,
          composerWidth:box('composer').width,
          composeHeight:box('composer').height,
          stacked:get('composer').classList.contains('stacked-tools'),
          toolsBelow:box('rich-text-toolbar').top>=box('message').bottom-1,
          preferred:settings.workspace.formatting_toolbar,
          tabs:[...timeline.querySelectorAll('*')].filter(n=>n.tabIndex===0).length,
          toolbarButtons:[...get('rich-text-toolbar').querySelectorAll('button')].filter(n=>n.offsetWidth&&n.getAttribute('aria-label')).length,
          contextButtons:[...timeline.querySelectorAll('.message-toolbar button')].filter(n=>n.offsetWidth&&getComputedStyle(n.parentElement).opacity==='1').length
        };
      });
      assert.equal(metrics.horizontalOverflow,0);
      assert.equal(metrics.inputOverflow,0);
      assert.equal(metrics.tabs,1);
      assert.equal(metrics.preferred,busy?'always':'selection');
      assert.equal(metrics.toolbarButtons,busy?4:0);
      assert.ok(metrics.fieldWidth>=154 && metrics.composerWidth<=820 && metrics.composeHeight<=(busy&&metrics.stacked?98:57),JSON.stringify(metrics));
      if(busy&&metrics.stacked)assert.ok(metrics.toolsBelow,JSON.stringify(metrics));
      if (busy) assert.equal(metrics.contextButtons,1);
      if (captures) await page.screenshot({path:require('node:path').join(folder,theme+'-'+width+'-'+mode+'.png')});
      if (busy) {
        const summary = page.locator('#timeline .join-toggle');
        assert.equal(await summary.textContent(),'3 arrivées');
        assert.equal(await page.locator('#timeline .member-join:visible').count(),1);
        await summary.focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('#timeline .member-join:visible').count(),3);
        await page.keyboard.press('Space');
        assert.equal(await page.locator('#timeline .member-join:visible').count(),1);
        await page.keyboard.press('ArrowDown');
        assert.equal(await page.evaluate(()=>document.activeElement.matches('article.message')),true);
        assert.equal(await page.locator('#timeline [data-adjacent-file]').count(),1);
        const field = page.locator('#message');
        await field.fill('Réserver la salle');
        await field.selectText();
        await page.locator('#rich-text-toolbar button').first().click();
        assert.equal(await field.inputValue(),'**Réserver la salle**');
        assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>['save_workspace','save_settings'].includes(c.command))),false);
      } else {
        const posters = await page.locator('[data-photo] .message-image-media').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()));
        assert.ok(posters.length===2 && posters[0].right<posters[1].left && Math.abs(posters[0].top-posters[1].top)<2);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('OK',width,theme,'· paired images, 90 messages, grouped arrivals and files, legacy toolbar');
  } finally { await page.close(); }
}

(async () => {
  if (captures) require('node:fs').mkdirSync(folder,{recursive:true});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.OCHAT_QA_BROWSER || 'msedge',headless:true});
    for (const [width,theme] of [[480,'light'],[1180,'dark']]) await check(browser,width,theme);
    for (const theme of ['dark','light']) {
      for (const width of captures ? [480,780,1180,1440] : [480,1180]) await checkScenes(browser,width,theme);
    }
  } finally { await browser?.close(); server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
