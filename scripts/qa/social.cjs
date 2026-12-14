/* Offline social regressions. Run node scripts/qa/social.cjs [fr-480|en-480|fr-1180|en-1180].
 * Fake accounts, no native IPC, remote requests, media capture or access to the clipboard.
 */
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {fixture,server}=require('./visual.cjs');
const out=path.resolve(__dirname,'../../releases/reports/implementation-008/social');
fs.mkdirSync(out,{recursive:true});
function augment(){
 const orig=window.__TAURI__.core.invoke, self='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64);
 const room='10000000-0000-4000-8000-000000000001',dm='10000000-0000-4000-8000-000000000002',chan='20000000-0000-4000-8000-000000000001';
 const makeid=(i)=>String(i).padStart(8,'0').repeat(8), now=Date.now();
 const fr=navigator.language.startsWith('fr');
 const friends=[{peer:b,name:'Maya',status:'accepted',direct_room:dm},{peer:c,name:'Noah',status:'incoming'},{peer:makeid(3),name:'Sacha Dupré',status:'outgoing'},{peer:makeid(4),name:'Mina Atelier Fabrication',status:'incoming'},{peer:makeid(5),name:'Mélanie Valmont Desrosiers',status:'accepted'},{peer:makeid(6),name:'Elliott-Hernandez-Dupuis-Brunet',status:'accepted'},...Array.from({length:6},(_,i)=>({peer:makeid(i+7),name:['Éléonore','Simon','Jade','Lina','Léo','Théo'][i],status:'accepted'}))];
 const item=(n,peer,name,text,age,extra={})=>({room,timestamp:now-age*60000,event:{type:'message',id:'40000000-0000-4000-8000-'+String(n).padStart(12,'0'),name,peer,text,channel:chan,mentions:[{peer:self}],activity_seen:age>90,...extra}});
 const items=[item(1,b,'Maya',fr?'@Avery Tu peux revoir les affiches ?':'@Avery Can you check the posters?',5),item(3,c,'Noah',fr?'Rendez-vous au studio à 18 heures.':'Meeting at the studio at 6 pm.',16,{reply_to:{peer:self}}),{...item(4,b,'Maya',null,31,{type:'missed_call'}),room:dm},item(5,makeid(6),'Elliott-Hernandez-Dupuis-Brunet',fr?'@Avery un dernier avis sur les couleurs ?':'@Avery can you check the colors?',420),item(6,makeid(7),'Éléonore',fr?'@Avery On valide ?':'@Avery Ready?',3150)];
 const policy={revision:1,role_names:{moderator:'Coordination régionale'},role_colors:{moderator:'#4178a3'},roles:{[b]:'moderator',[c]:'member'},permissions:{administrator:{channels:true,calls:true,pins:true,invitations:true},moderator:{calls:true,pins:true},member:{calls:true}}};
 const tickets=[1,2,3].map((n)=>({ticket:{id:'ticket0'+n,maximum_uses:n,expires_at:now+(n===2?-604800000:86400000)},redeemed:[],revoked:n===3}));
 const q=window.auditFake={calls:[],friends,items,tickets,policy,owner:self,permissions:{invitations:true,channels:true,calls:true,pins:true},role:'owner',configured:true,enabled:false};

 window.__TAURI__.core.invoke=async(name,args={})=>{
   q.calls.push({name,fields:Object.keys(args)});
   if(name===q.fail)throw new Error(q.error||'Simulated unavailable service');
   if(name==='edit_channel'){
     (q.edits??=[]).push([args.channel,args.order]);
     if(q.failEdit===q.edits.length)throw new Error('Synthetic write failed');
     (q.orders??={})[args.channel]=args.order;return;
   }
   if(name==='create_channel')return;
   if(name==='list_friends')return structuredClone(q.friends);
   if(name==='risibank_browse')return {medias:[{id:8,cache_url:'https://example.invalid/synthetic.png',slug:fr?'Matin-au-studio':'Morning-at-the-studio'}],has_more:false};
   if(name==='risibank_image'){
     if(args.animated&&q.slowPreview)await new Promise(resolve=>q.finishPreview=resolve);
     return 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="320" height="180" fill="#6ba6ba"/><circle cx="238" cy="50" r="30" fill="#fbe8b6"/><path d="M0 128 L72 48 L212 180 H0" fill="#296073"/><path d="M0 166 L194 77 L320 146 V180 H0" fill="#428772"/></svg>');
   }
   if(name==='media_library')return {favorites:q.favorites||[],saved_images:[]};
   if(name==='favorite_risibank'){q.favorites=args.active?[args.media]:[];return {favorites:q.favorites,saved_images:[]};}
   if(name==='send_risibank_image'){q.sentTo={room:args.room,channel:args.channel};return;}
   if(name==='retry_friend_request')return structuredClone(q.friends.find(f=>f.peer===args.peer));
   if(name==='activity_items')return structuredClone(q.items);
   if(name==='review_activity'){q.items.forEach(row=>row.event.activity_seen=true);return;}
   if(name==='respond_friend'){if(args.accept)q.friends.find(f=>f.peer===args.peer).status='accepted';else q.friends=q.friends.filter(f=>f.peer!==args.peer);return;}
   if(name==='contact_id')return 'ochat-contact2:demo';
   if(name==='room_management')return {owner:q.owner,policy:structuredClone(q.policy),permissions:q.permissions,members:[{id:b,name:'Maya'},{id:c,name:'Noah'},{id:makeid(6),name:'Elliott-Hernandez-Dupuis-Brunet'}],invitations:structuredClone(q.tickets)};
   if(name==='save_room_roles'){q.policy={revision:q.policy.revision+1,roles:args.roles,permissions:args.permissions,role_names:args.roleNames,role_colors:args.roleColors};return;}
   if(name==='create_controlled_invitation')q.tickets.unshift({ticket:{id:'ticket-new',maximum_uses:args.maximumUses,expires_at:Date.now()+args.lifetimeSeconds*1000},redeemed:[],revoked:false});
   if(name==='create_controlled_invitation'){
     const ticket=q.tickets[0].ticket;
     const prefix=String.fromCharCode(1,116,3)+'X'.repeat(16)+'abc';
     return 'ochat:'+btoa(prefix+JSON.stringify(ticket)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
   }
   if(name==='get_invitation')return 'ochat:demo';
   if(name==='revoke_invitation'){q.tickets.find(t=>t.ticket.id===args.id).revoked=true;return;}
   if(name==='discord_webhook_status')return {enabled:q.enabled,configured:q.configured};
   if(name==='save_discord_webhook'){q.enabled=args.enabled;q.configured=args.url!=='';return {enabled:q.enabled,configured:q.configured};}
   if(name==='notify_discord_online'||name==='set_availability'||name==='copy_text')return;
   if(name==='privacy_dashboard')return {tor_enabled:false,tor_ready:false,relay_enabled:true,external_previews:false,blocked:[makeid(8)],sessions:[]};
   if(name==='save_conversation_layout')return args.layout;
   if(name==='save_workspace')return args.workspace;
   if(name==='get_conversation_layout')return {order:[dm,room],pinned:[room],preferences:{[dm]:{favorite:true}}};
   if(name==='join_room')throw new Error('Invalid invitation');
   const val=await orig(name,args);
   if(['select_room','room_snapshots','snapshot'].includes(name)){
     for(const s of Array.isArray(val)?val:[val]){
       for(const p of [...(s?.peers||[]),...(s?.members||[])])if(p.id===b)p.availability='busy';
       if(s?.room?.id!==room)continue;
       s.role=q.role;s.permissions=q.permissions;s.role_names=policy.role_names;s.role_colors=policy.role_colors;
       s.peers[0].role='moderator';s.peers[1].role='member';s.peers[0].availability='busy';s.peers[0].tor_enabled=true;
       s.channels[0].name='planification-du-prochain-événement-solidaire-A';
       s.channels[1].name='planification-du-prochain-événement-solidaire-B';
       for(const entry of s.channels)entry.order=q.orders?.[entry.id]??entry.order;
     }
   }
   return val;
 };
}

async function run(browser,base,width,height,lang,theme){
 const key=lang+'-'+width, data={lang,theme,width,height,errors:[],passed:[]};
 const page=await browser.newPage({viewport:{width,height},colorScheme:theme,locale:lang==='fr'?'fr-FR':'en-US',reducedMotion:'reduce',serviceWorkers:'block'});
 await page.route('**/*',r=>r.request().url().startsWith(base)||r.request().url().startsWith('data:')?r.continue():r.abort());
 page.setDefaultTimeout(3800);page.on('pageerror',e=>data.errors.push(e.message));
 await page.addInitScript({content:'('+fixture.toString()+')('+JSON.stringify(theme)+');('+augment.toString()+')();'});
 const one=s=>page.locator(s).first(), click=s=>one(s).click(),press=s=>page.keyboard.press(s);
 const wait=async()=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));};
 const reset=async()=>{await page.goto(base);await page.waitForFunction(()=>document.body.dataset.qaReady==='true'||window.__qaError,null,{timeout:9000});await page.evaluate(()=>document.fonts.ready);await wait();assert.equal(await page.locator('html').getAttribute('lang'),lang);};
 const nav=async()=>{if(!await one('#navigation-dialog').isVisible())await click('#navigation-toggle');await wait();};
 const directory=async()=>{await nav();await click('#friends-button');if(!await one('#friends-search').isVisible())await click('#spaces-directory');await wait()};
 const room=async()=>{await click('#room-actions-toggle');await click('#room-access-button');await one('#role-members').waitFor();await wait();};

 const isFR=lang==='fr';
 const snap=async label=>{await wait();await page.screenshot({path:path.join(out,key+'-'+label+'.png'),animations:'disabled'});};
 const focus=()=>page.evaluate(()=>document.activeElement.id||document.activeElement.tagName);
 const count=name=>page.evaluate(n=>auditFake.calls.filter(c=>c.name===n).length,name);
 async function check(ids,fn){
   try{
     await reset();await fn();await wait();
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
     data.passed.push(...ids.split(' '));
   }catch(error){data.errors.push(ids+' '+error.message.slice(0,600));}
 }
 await check('S01 S02 S06 S07 S08',async()=>{
   await room();
   const role='[data-role-name="moderator"]',right='[data-role="moderator"][data-permission="channels"]';
   const last=page.locator('#role-members select').last();
   assert.equal(await one('#role-members select').isDisabled(),true);
   assert.equal(await page.locator('#role-permissions input').count(),12);
   assert.match(await one(right).evaluate(el=>el.labels[0].textContent),isFR?/Gérer les salons/:/Manage channels/);
   assert.match(await last.getAttribute('aria-label'),isFR?/Rôle de /:/Role for /);
   assert.match(await one(role).getAttribute('aria-label'),isFR?/Nom personnalisé/:/custom name/);
   const controls=await page.evaluate(()=>({
      rights:Array.from(document.querySelectorAll('#role-permissions input'),n=>n.labels[0].textContent),
      roles:Array.from(document.querySelectorAll('#role-members select'),n=>n.getAttribute('aria-label')),
      colors:Array.from(document.querySelectorAll('[data-role-color]'),n=>n.getAttribute('aria-label')),
      names:Array.from(document.querySelectorAll('[data-role-name]'),n=>n.getAttribute('aria-label'))
   }));
   const actions=isFR?['Inviter des membres','Gérer les salons','Participer aux appels et partager des médias','Épingler des messages']:['Invite members','Manage channels','Join calls and share media','Pin messages'];
   assert.deepEqual(controls.rights,[...actions,...actions,...actions]);
   assert.equal(controls.colors.length+controls.names.length,8);
   assert.ok(controls.colors.every(text=>isFR?text.startsWith('Couleur du rôle'):text.endsWith('role color')));
   assert.ok(controls.names.every(text=>isFR?text.startsWith('Nom personnalisé'):text.endsWith('custom name')));
   assert.ok(controls.roles.every(text=>isFR?text.startsWith('Rôle de '):text.startsWith('Role for ')));
   await one(role).fill('Équipe locale');await click(right);await last.selectOption('moderator');
   await one('[data-role-color="moderator"]').evaluate(n=>{n.value='#551144';n.dispatchEvent(new Event('input',{bubbles:true}));});
   await click('#access-invites');await one('#invite-uses').fill('3');await click('#create-controlled-invite');await wait();
   assert.equal(await page.locator('#issued-invitations button').count(),2);
   const expires=await one('#issued-invitations .workspace-card p').innerText();
   assert.ok(!expires.includes('/'));assert.match(expires,isFR?/Expire le/:/Expires/);
   const activeCode=await one('#controlled-invitation-output').inputValue();assert.ok(activeCode);
   await snap('tickets');
   await click('[data-revoke="ticket01"]');await press('Escape');await wait();assert.equal(await count('revoke_invitation'),0);
   await click('[data-revoke="ticket01"]');await click('#confirm-action');await wait();
   assert.equal(await one('#controlled-invitation-output').inputValue(),activeCode);
   await click('[data-revoke="ticket-new"]');await click('#confirm-action');await wait();
   assert.equal(await count('revoke_invitation'),2);assert.equal(await one('#controlled-invitation-output').inputValue(),'');
   assert.ok(await one('#copy-controlled-invite').isDisabled());assert.ok(await one('#copy-controlled-invite-legacy').isDisabled());
   assert.equal(await focus(),'create-controlled-invite');
   await one('#copy-controlled-invite').focus();await one('#copy-controlled-invite-legacy').focus();
   assert.equal(await focus(),'create-controlled-invite');
   await click('#access-roles');
   assert.equal(await one(role).inputValue(),'Équipe locale');assert.equal(await last.inputValue(),'moderator');
   assert.equal(await one('[data-role-color="moderator"]').inputValue(),'#551144');assert.ok(await one(right).isChecked());
   await click('#save-room-access');await wait();
   const saved=await page.evaluate(()=>auditFake.policy);
   assert.equal(saved.role_names.moderator,'Équipe locale');assert.equal(saved.roles['00000006'.repeat(8)],'moderator');
   assert.equal(saved.permissions.moderator.channels,true);assert.equal(saved.role_colors.moderator,'#551144');
 });
 await check('S03',async()=>{
   await room();const role='[data-role-name="moderator"]';
   await one(role).fill('Brouillon');
   for(const size of [1,32]){
     await page.evaluate(n=>{auditFake.fail='save_room_roles';auditFake.error='Test '.repeat(n);},size);
     await click('#save-room-access');await wait();
     assert.equal(await one(role).inputValue(),'Brouillon');assert.equal(await one('#access-save-error').isVisible(),true);
     assert.equal(await one('#save-room-access').innerText(),isFR?'Réessayer':'Retry');
     assert.ok(await one('#save-room-access').evaluate(b=>{const r=b.getBoundingClientRect();return [6,r.width/2,r.width-6].every(dx=>b.contains(document.elementFromPoint(r.left+dx,r.top+r.height/2)));}));
     if(size===1)await snap('retry');
   }
   await page.evaluate(()=>{auditFake.fail='';});await click('#save-room-access');await wait();
   assert.equal(await one('#access-save-error').isVisible(),false);assert.equal(await page.evaluate(()=>auditFake.policy.role_names.moderator),'Brouillon');
 });
 await check('S07-expiry S08-locale',async()=>{
   const timestamp=await page.evaluate(()=>{
     const expires=new Date(new Date().getFullYear()+1,3,7,9,15,0).getTime();
     auditFake.tickets=[
       {ticket:{id:'aaaaaaaa-id',expires_at:expires,maximum_uses:2},redeemed:[],revoked:false},
       {ticket:{id:'bbbbbbbb-id',expires_at:Date.now()+1400,maximum_uses:2},redeemed:[],revoked:false},
       {ticket:{id:'cccccccc-id',expires_at:expires,maximum_uses:2},redeemed:['a','b'],revoked:false}
     ];return expires;
   });
   await room();await click('#access-invites');await wait();
   assert.equal(await page.locator('#issued-invitations button').count(),2);
   assert.equal(await page.locator('#issued-invitations .workspace-card').count(),3);
   for(const language of ['fr','en',lang]){
     await page.evaluate(code=>OchatI18n.use(code),language);await wait();
     assert.match(await one('#issued-invitations p').innerText(),language==='fr'?/7 avr/i:/Apr 7/i);
     assert.equal(await page.evaluate(()=>auditFake.tickets[0].ticket.expires_at),timestamp);
   }
   await page.locator('[data-revoke="bbbbbbbb-id"]').waitFor({state:'detached'});
   assert.equal(await page.locator('#issued-invitations button').count(),1);
   await click('[data-revoke="aaaaaaaa-id"]');assert.match(await one('#confirm-title').innerText(),/#aaaaaaaa/);
   await click('#confirm-action');await wait();assert.equal(await page.locator('#issued-invitations button').count(),0);
   assert.equal(await count('revoke_invitation'),1);
 });
 await check('S01-conflict',async()=>{
   await room();await one('[data-role-name="moderator"]').fill('Draft');
   await page.evaluate(()=>{auditFake.policy.revision++;auditFake.policy.role_names.moderator='Updated';});
   await click('#save-room-access');await wait();assert.equal(await count('save_room_roles'),0);
   assert.equal(await one('[data-role-name="moderator"]').inputValue(),'Draft');await click('#reload-room-access');
   assert.equal(await one('[data-role-name="moderator"]').inputValue(),'Updated');
 });
 await check('S04 S05 S17',async()=>{
   for(const failEdit of [1,2]){
     if(failEdit===2)await reset();
     await nav();await page.evaluate(n=>auditFake.failEdit=n,failEdit);
     const last=page.locator('[data-kind="text"] .channel-select').last();
     await last.hover();await wait();
     const wrapped=()=>last.evaluate(n=>{const el=n.querySelector('.channel-name');return el.scrollWidth<=el.clientWidth+1&&el.clientHeight>25;});
     assert.ok(await wrapped(),'full name on hover');await last.focus();await page.mouse.move(0,0);await wait();
     assert.ok(await wrapped(),'full name on focus');
     const first=page.locator('[data-kind="text"] .channel-select').first();
     await first.focus();await wait();
     assert.ok(await first.evaluate(el=>{const n=el.querySelector('.channel-name');return n.textContent.endsWith('-A')&&n.scrollWidth<=n.clientWidth+1;}));
     await page.locator('[data-kind="text"] .channel-manage').last().focus();await press('Enter');
     await click('#channel-move-up');await wait();
     assert.ok(await one('#channel-editor-dialog').isVisible());assert.ok(await one('#channel-retry-move').isVisible());
     assert.equal(await focus(),'channel-retry-move');
     assert.ok(await page.evaluate(()=>auditFake.calls.slice(auditFake.calls.findLastIndex(c=>c.name==='edit_channel')).some(c=>c.name==='room_snapshots'||c.name==='snapshot')));
     if(failEdit===2)await snap('move');
     await click('#channel-retry-move');await wait();
     assert.equal(await one('#channel-editor-dialog').isVisible(),false);
     assert.deepEqual(await page.evaluate(()=>Object.values(auditFake.orders).sort()),[0,1]);
     assert.equal(await count('edit_channel'),3);
   }
   await nav();await click('[data-kind="text"] .channel-add');
   await one('#channel-name').fill('');await click('#channel-save');assert.equal(await focus(),'channel-name');
   assert.ok(await one('#channel-name').evaluate(n=>n.matches(':invalid')));
   for(const value of ['   ','\u00a0  \u00a0']){
     await one('#channel-name').fill(value);await click('#channel-save');await wait();
     assert.equal(await focus(),'channel-name');assert.equal(await one('#channel-name').getAttribute('aria-invalid'),'true');
     assert.match(await one('#channel-editor-error').innerText(),isFR?/espaces/:/Spaces/);
   }
   assert.equal(await count('create_channel'),0);await one('#channel-name').fill('Colibris');
   assert.equal(await one('#channel-editor-error').innerText(),'');await click('#channel-save');await wait();
   assert.equal(await count('create_channel'),1);
 });
 await check('S10 S11 S14 S19 S20 S21',async()=>{
   await directory();
   for(const name of ['eleonore','Éléonore','E\u0301le\u0301onore']){
     await one('#friends-search').fill(name);await wait();
     assert.equal(await one('#accepted-friend-list .friend-row:not([hidden]) strong').innerText(),'Éléonore');
   }
   await one('#friends-search').fill('');await click('#accepted-friend-list .friend-more summary');
   await click('.friend-more[open] .friend-favorite');await wait();assert.equal(await focus(),'SUMMARY');
   await press('Enter');await one('.friend-more[open] .friend-favorite').focus();await press('Enter');await wait();
   assert.equal(await focus(),'SUMMARY');
   await press('Enter');await click('.friend-more[open] .danger');await wait();
   assert.ok(await one('#confirm-dialog').isVisible());await press('Escape');await wait();
   assert.equal(await one('#confirm-dialog').isVisible(),false);assert.equal(await focus(),'SUMMARY');
   await press('Enter');await click('.friend-more[open] .friend-profile-action');await wait();
   await click('#profile-more summary');await click('#block-profile-peer');await press('Escape');await wait();
   assert.ok(await page.evaluate(()=>document.activeElement===document.querySelector('#profile-more summary')));
   await press('Escape');await wait();
   await click('[data-friends-filter="requests"]');await wait();
   const names=await page.locator('#received-friend-list .friend-controls button').evaluateAll(nodes=>nodes.map(b=>b.getAttribute('aria-label')));
   assert.equal(new Set(names).size,4);assert.match(names[0],/Noah/);assert.match(names[2],/Mina/);
   const alignment=await page.evaluate(()=>[...document.querySelectorAll('#navigation-friends .friend-row:not([hidden])')].filter(n=>n.getClientRects().length).map(row=>{
     const xs=[...row.querySelectorAll('.friend-heading strong,.request-status,.request-help,.friend-identity')].map(n=>{const r=document.createRange();r.selectNodeContents(n);return r.getBoundingClientRect().left;});
     return Math.max(...xs)-Math.min(...xs);
   }));
   assert.equal(alignment.length,3);assert.ok(alignment.every(x=>x<2),'request text offsets '+alignment.join(','));
   data.alignment=alignment;await snap('requests');
   await one('#friends-search').fill('Nonexistent');await wait();
   assert.ok(await one('#friends-empty').isVisible());assert.equal(await one('#received-friend-list').isVisible(),false);
   await one('#friends-search').fill('Mina');await wait();
   const header=one('#received-friend-list').locator('..').locator('h3 span');
   assert.equal(await header.innerText(),isFR?'1 sur 2':'1 of 2');
   await one('#friends-search').fill('a');await wait();assert.equal(await header.innerText(),'2');
   await one('#friends-search').fill('');await wait();
   assert.equal(await header.innerText(),'2');await click('#sent-friend-list .friend-controls button');await wait();
   assert.ok(await page.evaluate(()=>document.activeElement===document.querySelector('#sent-friend-list .friend-controls button')));
   await nav();await click('#quick-switcher');
   for(const name of ['eleonore','Éléonore','E\u0301le\u0301onore']){
     await one('#command-palette input').fill(name);await wait();
     assert.match(await one('#command-palette').innerText(),/Éléonore/);
   }
 });
 await check('S10-last S11-names',async()=>{
   await directory();
   const last=page.locator('#accepted-friend-list .friend-more summary').last();
   await last.focus();await press('Enter');await click('.friend-more[open] .danger');await press('Escape');await wait();
   assert.ok(await last.evaluate(n=>document.activeElement===n));assert.equal(await count('respond_friend'),0);
   await page.evaluate(async()=>{for(const person of auditFake.friends)if(person.status==='incoming')person.name='Noah';await refreshFriends();});
   await click('[data-friends-filter="requests"]');await wait();
   const rows=page.locator('#received-friend-list .friend-row');
   const names=await rows.locator('.friend-controls button').evaluateAll(nodes=>nodes.map(b=>b.getAttribute('aria-label')));
   assert.ok(names.every(s=>s.includes('Noah')));assert.equal(new Set(names).size,4);
   for(const label of names)assert.equal(await page.getByRole('button',{name:label,exact:true}).count(),1);
   await click('#received-friend-list .friend-controls button:last-child');await wait();assert.equal(await focus(),'friends-search');
   await click('#received-friend-list .friend-controls button');await wait();
   assert.equal(await count('respond_friend'),2);assert.ok(await page.evaluate(()=>document.activeElement.classList.contains('friend-heading')));
 });
 await check('S12 S13 S15 S16 S18',async()=>{
   await nav();const tab=one('#room-conversation-tabs .conversation-tab');
   assert.match(await tab.getAttribute('aria-label'),isFR?/Épinglée · 2 messages non lus/:/Pinned · 2 unread messages/);
   await one('#account-menu-toggle').focus();await press('Enter');await wait();
   for(const mode of ['available','away','busy','invisible']){
     assert.equal(await page.evaluate(()=>document.activeElement.dataset.availability),mode);
     if(mode!=='invisible')await press('ArrowDown');
   }
   for(const key of ['busy','invisible']){
     const n=one('#account-status-menu [data-availability="'+key+'"]');
     await n.focus();const hint=one('#'+await n.getAttribute('aria-describedby'));assert.ok(await hint.isVisible());
     const rect=await hint.boundingBox();assert.ok(rect.y>0&&rect.y+rect.height<height);
     if(key==='invisible')assert.match(await hint.innerText(),isFR?/hors ligne/:/offline/);
   }
   await snap('presence');await press('Enter');await wait();
   assert.match(await one('#account-menu-toggle').getAttribute('aria-label'),isFR?/Changer de statut/:/Set status/);
   for(const action of ['new-room','new-direct-chat','new-room']){
     await nav();await click('#conversation-create-toggle');await click('#'+action);await wait();
     assert.equal(await one('#room-name').inputValue(),'');
     assert.equal(await one('#create-room-title').innerText(),action==='new-room'?(isFR?'Nouveau groupe':'New group'):(isFR?'Inviter une personne':'Invite one person'));
     await one('#room-name').fill('Unrelated name');await press('Escape');await wait();
     assert.equal(await focus(),width<900?'navigation-toggle':'conversation-create-toggle');
   }
 });
 await check('S15-resize S18-unread',async()=>{
   for(const action of ['join-button','new-room','new-direct-chat']){
     await nav();await click('#conversation-create-toggle');await click('#'+action);await wait();
     await page.setViewportSize({width:width===480?1180:480,height:height===520?800:520});await wait();
     await page.waitForFunction(()=>document.getElementById('navigation-dialog').open===(innerWidth>=900));
     await press('Escape');await wait();
     await page.waitForFunction(()=>!document.querySelector('#join-dialog[open],#create-dialog[open]'),null,{timeout:850});
     assert.equal(await focus(),width===480?'conversation-create-toggle':'navigation-toggle');
     await page.setViewportSize({width,height});await wait();
   }
   await nav();
   for(const n of [0,1,3]){
     const names=await page.evaluate(num=>{
       const ids=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'];
       for(const id of ids)unread.set(id,num);
       conversationLayout.pinned=num===1?[ids[1]]:[ids[0]];
       renderRooms();return ids.map(id=>document.getElementById('conversation-tab-'+id).getAttribute('aria-label'));
     },n);
     for(const [index,name]of names.entries()){
       assert.equal(name.includes(isFR?'Épinglée':'Pinned'),index===(n===1?1:0));
       const phrase=isFR?(n===1?'1 message non lu':'3 messages non lus'):(n===1?'1 unread message':'3 unread messages');
       assert.ok(n?name.includes(phrase):!name.includes(isFR?'non lu':'unread'),name);
     }
   }
 });
 await check('S22',async()=>{
   await nav();await click('#activity-button');
   for(const name of ['eleonore','Éléonore','E\u0301le\u0301onore']){
     await one('#activity-query').fill(name);await wait();
     assert.match(await one('#activity-results').innerText(),/Éléonore/);
   }
   await press('Escape');
   await click('[data-activity-filter="request"]');await wait();
   assert.match(await one('#activity-scope').innerText(),isFR?/3 éléments.*demandes/:/3 items.*Requests/);
   await snap('activity');await click('#review-activity');await wait();
   assert.equal(await count('review_activity'),1);assert.equal(await page.locator('#activity-results .activity-entry').count(),2);
   assert.match(await one('#activity-status').textContent(),isFR?/attente/:/pending/);
 });
 await check('S09 S23',async()=>{
   await page.evaluate(()=>openSettings('account'));await one('#discord-webhook-enabled').waitFor();
   assert.match(await one('#discord-webhook-status').innerText(),isFR?/enregistré/:/saved/);
   await click('.webhook-actions button:nth-child(2)');await wait();
   assert.match(await one('#discord-webhook-status').innerText(),isFR?/envoyée/:/sent/);
   await page.evaluate(()=>{auditFake.fail='save_discord_webhook';});
   await one('#discord-webhook-url').fill('https://example.invalid/synthetic');await click('.webhook-actions button:first-child');await wait();
   assert.match(await one('#discord-webhook-status').innerText(),isFR?/Échec/:/failed/);
   assert.equal(await one('#discord-webhook-url').inputValue(),'https://example.invalid/synthetic');
   await page.evaluate(()=>{auditFake.fail='';});
   await click('.webhook-actions button:first-child');await wait();
   assert.equal(await one('#discord-webhook-url').inputValue(),'');
   assert.equal(await one('#discord-webhook-url').getAttribute('type'),'password');
   const stored=await count('save_discord_webhook');
   await click('.webhook-actions button:last-child');await wait();await snap('webhook');
   await click('#webhook-confirm button');assert.equal(await count('save_discord_webhook'),stored);
   await click('.webhook-actions button:last-child');await click('#webhook-confirm .danger');await wait();
   assert.equal(await count('save_discord_webhook'),stored+1);assert.equal(await page.evaluate(()=>auditFake.configured),false);
   assert.match(await one('#discord-webhook-status').innerText(),isFR?/supprimé/:/removed/);
   await page.evaluate(()=>OchatDiscordWebhook.fill());await wait();
   assert.match(await one('#discord-webhook-status').innerText(),isFR?/Aucun webhook/:/No Discord/);
 });
 await check('C11 C12',async()=>{
   const sendCount=()=>count('send_risibank_image');
   await one('#message').fill('Brouillon');await click('#gif-button');await one('.risibank-item').waitFor();
   const ratios=[];
   const measure=async tab=>{
     await wait();
     const metrics=await tab.evaluate(n=>{
       const s=getComputedStyle(n),lum=rgb=>rgb.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
       const fg=lum(s.color),bg=lum(s.backgroundColor);
       return {ratio:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05),foreground:s.color,background:s.backgroundColor,decoration:s.textDecorationLine};
     });
     assert.ok(metrics.ratio>=4.5,JSON.stringify(metrics));assert.equal(metrics.decoration,'underline');ratios.push(Number(metrics.ratio.toFixed(2)));
   };
   for(const color of ['#007AFF','#4C8642','#CF6B35']){
     await page.evaluate(hex=>applyAccent(hex),color);
     for(const name of ['favorites','latest']){
       const tab=one('[data-meme-mode="'+name+'"]');await tab.click();await tab.hover();await measure(tab);
       await page.mouse.move(0,0);await tab.focus();await measure(tab);
       await one('#risibank-search').focus();await measure(tab);
     }
   }
   data.contrast=ratios;await one('.risibank-item').waitFor();
   const media=await one('.risibank-item').boundingBox(),star=await one('.meme-favorite').boundingBox();
   assert.ok(star.y>=media.y+media.height-1);
   await click('.meme-favorite');await wait();assert.equal(await sendCount(),0);assert.ok(await one('.meme-favorite').getAttribute('aria-pressed')==='true');
   await snap('picker');await page.evaluate(()=>auditFake.slowPreview=true);
   await one('.risibank-item').dblclick();await page.waitForFunction(()=>!!auditFake.finishPreview);
   assert.ok(await one('#meme-send').isDisabled());await press('Enter');assert.equal(await sendCount(),0);
   await press('Escape');await wait();await page.evaluate(()=>{auditFake.slowPreview=false;auditFake.finishPreview();});
   assert.equal(await one('.meme-preview').count(),0);assert.equal(await sendCount(),0);
   await click('.risibank-item');await one('#meme-send:enabled').waitFor();
   assert.match(await one('.meme-destination').innerText(),/Ochat Studio/);await snap('preview');await click('#meme-back');assert.equal(await sendCount(),0);
   await click('.risibank-item');await one('#meme-send:enabled').waitFor();
   await page.evaluate(()=>{selectedRoom='other';OchatGifPicker.sync();});await wait();
   assert.ok(!await one('#risibank-dialog').isVisible());assert.equal(await sendCount(),0);
   await reset();await one('#message').fill('Brouillon');await click('#gif-button');
   await click('.risibank-item');await one('#meme-send:enabled').waitFor();await press('Enter');await wait();
   assert.equal(await sendCount(),1);assert.equal(await one('#message').inputValue(),'Brouillon');
   await click('#gif-button');await click('.risibank-item');await one('#meme-send:enabled').waitFor();
   await one('#meme-send').evaluate(n=>{n.click();n.click();});await wait();assert.equal(await sendCount(),2);
 });
 await page.close();
 fs.writeFileSync(path.join(out,key+'.json'),JSON.stringify(data,null,2)+'\n');
 console.log(key,data.passed.length+' passed',JSON.stringify(data.errors));if(data.errors.length)process.exitCode=1;
}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const b=await chromium.launch({channel:'msedge',headless:true});try{const base='http://127.0.0.1:'+server.address().port+'/';
 const cases=[[480,520,'fr','dark'],[1180,800,'fr','light'],[480,520,'en','light'],[1180,800,'en','dark']].filter(([w,h,l])=>!process.argv[2]||process.argv[2]===l+'-'+w);
 for(let i=0;i<cases.length;i+=2)await Promise.all(cases.slice(i,i+2).map(args=>run(b,base,...args)));
}finally{await b.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
