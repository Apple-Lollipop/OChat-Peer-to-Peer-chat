/* node scripts/qa/invitations.cjs [--screenshots]
   Synthetic IPC only. Rust tests use actual encodings and signed payloads. */
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const {server,fixture} = require('./visual.cjs');

function fakeInvitations() {
  const original = window.__TAURI__.core.invoke;
  const code = (tag,name) => 'ochat:' + btoa('\x01'+tag+'\x00'+name).replaceAll('=','');
  const contact = 'd'.repeat(64), room = '10000000-0000-4000-8000-000000000033';
  const channel = '20000000-0000-4000-8000-000000000033';
  const knownRoom = '10000000-0000-4000-8000-000000000001';
  const cards = {
    join:code('t','join'), expired:code('t','expired'), known:code('r','known'),
    contact:code('c','contact'), accepted:code('c','accepted'),
    incoming:'ochat-contact2:synthetic', invalid:'ochat:unsupported'
  };
  const names = new Map(Object.entries(cards).map(([name,value]) => [value,name]));
  const qa = window.__invites = {cards,room,channel,log:[],joined:null};
  let saved;
  window.__TAURI__.core.invoke = async (command,args = {}) => {
    switch (command) {
      case 'inspect_invitation': {
        const name = names.get(args.code);
        qa.log.push(['inspect',name]);
        if (name === 'invalid' || !name) throw Error('Invalid invitation');
        if (name === 'contact' || name === 'accepted' || name === 'incoming')
          return {kind:'contact',peer:name === 'contact' ? contact : (name === 'accepted' ? 'b':'c').repeat(64)};
        if (name === 'known') return {kind:'room',room:knownRoom,name:'Studio',
          channel:'20000000-0000-4000-8000-000000000002',channel_name:'projects'};
        return {kind:'ticket',name:'Studio <ideas>',room,channel,channel_name:'projets',
          expires_at:name === 'expired' ? Date.now()-1000 : Date.now()+86400000};
      }
      case 'list_friends': return saved ?? await original(command,args);
      case 'send_friend_request':
        qa.log.push(['add',args.identifier]);
        saved = [...await original('list_friends'),{peer:contact,name:'Avery',status:'outgoing',request_delivered:true}];
        return {peer:contact,status:'outgoing',delivered:true};
      case 'respond_friend':
        qa.log.push(['respond',args.accept]);
        saved = (saved ?? await original('list_friends')).map(f => f.peer === args.peer ?
          {...f,status:args.accept ? 'accepted':'blocked'} : f);
        return true;
      case 'join_room':
        qa.log.push(['join',args.invitation]);
        qa.joined = {...await original('snapshot'),room:{id:room,name:'Studio <ideas>',capacity:0},
          text_channel:channel,channels:[{id:channel,room,kind:'text',name:'projets',order:0}]};
        return;
      case 'snapshot': return qa.joined || await original(command,args);
      case 'room_snapshots': return [...await original(command,args),...(qa.joined ? [qa.joined] : [])];
      case 'list_rooms': return [...await original(command,args),...(qa.joined ? [qa.joined.room] : [])];
      case 'channel_view':
        if (args.room === room && qa.joined) return {channels:qa.joined.channels,selected:channel,unread:{}};
        break;
      case 'contact_id': return cards.contact;
      case 'copy_legacy_invitation': qa.log.push(['legacy',args.code]); return;
      case 'link_preview': case 'send_text': qa.log.push([command]); return;
    }
    return original(command,args);
  };
  qa.message = async (id,text) => {
    await handleEvent({type:'message',id,room:state.room.id,channel:state.text_channel,peer:'b'.repeat(64),
      timestamp:Date.now(),name:'Maya',text,mentions:[],emojis:[]});
  };
}

async function check(browser,width,theme,locale) {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage({viewport:{width,height:width < 700 ? 520 : 800},
    colorScheme:theme,locale,reducedMotion:'reduce',serviceWorkers:'block'});
  const errors = [];
  const fr = locale === 'fr-FR';
  const card = id => page.locator('[data-message-id="'+id+'"] .invitation-card');
  const commands = () => page.evaluate(() => __invites.log.filter(c => c[0] !== 'inspect'));
  const take = async name => {
    if (process.argv.includes('--screenshots')) await page.screenshot({
      path:path.resolve(__dirname,'../../releases/reports/invitations/'+name+'-'+width+'-'+locale+'.png')
    });
  };
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route('**/*',route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+fakeInvitations.toString()+')();'});
    await page.goto(origin);
    await page.waitForFunction(() => document.body.dataset.qaReady === 'true' || window.__qaError);
    assert.equal(await page.evaluate(() => window.__qaError),undefined);
    const codes = await page.evaluate(() => __invites.cards);
    await page.evaluate(async () => {
      const qa = __invites, c = qa.cards, tick = String.fromCharCode(96);
      await qa.message('formatted',[tick+c.join+tick, '||'+c.join+'||', tick.repeat(3),c.join,tick.repeat(3)].join('\n'));
      await qa.message('invalid', c.invalid);
      await qa.message('expired', c.expired);
      await qa.message('accepted', c.accepted);
      await qa.message('incoming', c.incoming);
      await qa.message('contact', c.contact);
      await qa.message('invitation','Hello, '+c.join+'! Welcome.');
    });
    const main = card('invitation');
    await main.locator('.primary').waitFor();
    assert.equal(await card('formatted').count(),0);
    assert.equal(await page.evaluate(() => __invites.log.filter(c => c[1] === 'join').length),1);
    assert.equal(await card('invalid').locator('button').count(),0);
    assert.equal(await card('expired').locator('button').count(),0);
    assert.match(await card('expired').textContent(),/expired|expirée/i);
    assert.match(await card('accepted').textContent(),/Already friends|Déjà amis/);
    assert.match(await main.textContent(),/Studio <ideas>/);
    assert.match(await main.textContent(),/#projets/);
    assert.equal(await main.locator('ideas').count(),0);
    assert.equal(await main.locator('.primary').innerText(),fr ? 'Rejoindre le salon':'Join channel');
    const bubble = await page.locator('[data-message-id=invitation] .bubble').textContent();
    assert.ok(bubble.includes('Hello,') && bubble.includes('Welcome.') && !bubble.includes('ochat:'));
    assert.equal(await page.evaluate(() => messageSummary('Hello '+__invites.cards.join).includes('ochat:')),false);
    assert.ok(await main.evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth+1));
    await main.scrollIntoViewIfNeeded();
    await take('room');
    await main.locator('.secondary').click();
    assert.equal(await main.locator('.primary').count(),0);
    await main.locator('button').click();
    await main.locator('.primary').press('Enter');
    await page.locator('#confirm-dialog').waitFor();
    await page.keyboard.press('Escape');
    assert.deepEqual(await commands(),[]);
    await card('contact').locator('.primary').click();
    assert.deepEqual(await commands(),[]);
    await page.click('#confirm-action');
    await page.waitForFunction(() => __invites.log.some(c => c[0] === 'add'));
    assert.match(await card('contact').textContent(),/Request sent|Demande envoyée/);
    await card('incoming').locator(fr ? '.primary':'.secondary').click();
    await page.waitForFunction(() => !document.querySelector('[data-message-id=incoming] .invitation-card button'));
    assert.match(await card('incoming').textContent(),fr ? /Déjà amis/:/Request declined/);
    assert.deepEqual(await commands(),[['add',codes.contact],['respond',fr]]);
    await page.evaluate(async () => {
      const qa = __invites;
      await qa.message('edited','before');
      const edit = (revision,text) => handleEvent({type:'message_updated',room:state.room.id,
        update:{room:state.room.id,actor:'b'.repeat(64),message:{peer:'b'.repeat(64),id:'edited'},revision,
          change:{kind:'edit',text}}});
      await edit(1,qa.cards.join);
      qa.remove = () => edit(2,null);
    });
    await card('edited').locator('.primary').waitFor();
    await page.evaluate(() => __invites.remove());
    assert.equal(await card('edited').count(),0);
    const guard = await page.evaluate(() => {
      const check = (id, value) => {
        const field = document.getElementById(id);
        const data = new DataTransfer();
        data.setData('text/plain',value);
        const paste = new ClipboardEvent('paste',{cancelable:true,bubbles:true,clipboardData:data});
        field.dispatchEvent(paste);
        return paste.defaultPrevented;
      };
      return [check('message','ochat:'+'x'.repeat(8000)),check('message','ochat-recovery1:synthetic'),
        check('invitation-input','ochat:'+'x'.repeat(31994)),check('invitation-input','ochat:'+'x'.repeat(31995)),
        OchatInvitations.kind(__invites.cards.contact),OchatInvitations.kind(__invites.cards.join)];
    });
    assert.deepEqual(guard,[true,true,false,true,'contact','room']);
    await page.evaluate(() => showInvitationCode(__invites.cards.join));
    await page.click('#copy-invite-legacy');
    await page.keyboard.press('Escape');
    assert.deepEqual((await commands()).at(-1),['legacy',codes.join]);
    await main.locator('.primary').click();
    assert.equal((await commands()).some(c => c[0] === 'join'),false);
    await page.click('#confirm-action');
    await page.waitForFunction(() => selectedRoom === __invites.room && selectedChannel() === __invites.channel);
    assert.deepEqual((await commands()).filter(c => c[0] === 'join'),[['join',codes.join]]);
    await page.evaluate(() => __invites.message('existing',__invites.cards.known));
    await card('existing').locator('.primary').click();
    await page.waitForFunction(() => selectedChannel() === '20000000-0000-4000-8000-000000000002');
    assert.equal((await commands()).filter(c => c[0] === 'join').length,1);
    assert.deepEqual(errors,[]);
    console.log('Passed invitation cards',width,theme,locale);
  } catch (error) {
    console.error(width,locale,errors,await page.evaluate(() => ({events:window.__invites?.log.map(c=>c[0]), dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id)})));
    throw error;
  } finally { await page.close(); }
}

(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.OCHAT_QA_BROWSER || 'msedge',headless:true});
    for (const locale of ['fr-FR','en-US']) {
      await check(browser,1180,'dark',locale);
      await check(browser,480,'light',locale);
    }
  } finally { await browser?.close(); server.close(); }
})().catch(err => {console.error(err);process.exitCode=1;});
