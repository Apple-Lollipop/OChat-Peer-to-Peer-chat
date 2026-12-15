/* Workspace controls. Durable preferences are stored only in the encrypted native vault. */
(() => {
  const $ = id => document.getElementById(id);
  const make = (tag, cls, text) => { const n=document.createElement(tag); if(cls)n.className=cls; if(text!==undefined)n.textContent=text; return n; };
  const button = (text, fn, cls='secondary') => { const n=make('button',cls,text);n.type='button';n.onclick=()=>Promise.resolve(fn()).catch(toast);return n; };
  const defaults={language:'system',room_rail:false,sidebar_width:240,details_width:260,focus_mode:false,friends_view:'cards',favorite_friends:[],density:'standard',formatting_toolbar:'selection',technical_status:false,spellcheck:'interface',date_format:'system',hour_cycle:'24',first_weekday:'monday',close_behavior:'quit',quiet_enabled:false,quiet_start:1320,quiet_end:480,quiet_days:[0,1,2,3,4,5,6],snoozed_until:0};
  const prefs=()=>({...defaults,...settings?.workspace,close_behavior:'quit'});
  let recentRooms=[], lastSelected=null;
  let queue=Promise.resolve(), syncQueued=false, currentGeneration=-1, loadedTransfers=-1, settingsBaseline=null;
  const transferRecords=new Map(), rates=new Map(); let transferMode='all', paletteIndex=0, paletteActions=[];
  function valid(generation){return unlocked && sessionGeneration===generation;}
  function save(patch){const generation=sessionGeneration;queue=queue.catch(()=>{}).then(async()=>{if(!valid(generation))return;const workspace=await invoke('save_workspace',{workspace:{...prefs(),...patch}});if(!valid(generation))return;settings={...settings,workspace};apply();renderFriends();renderRooms();});return queue;}
  function dialog(id,title){const n=make('dialog','productivity-dialog');n.id=id;n.setAttribute('aria-labelledby',id+'-title');const h=make('header','productivity-heading');const titleNode=make('h2','',title);titleNode.id=id+'-title';h.append(titleNode,button('×',()=>n.close(),'icon-button'));n.append(h);document.body.append(n);n.addEventListener('click',e=>{if(e.target===n){const r=n.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)n.close();}});let origin;n.openPanel=()=>{origin=document.activeElement;show(id);};n.addEventListener('close',()=>{if(origin?.isConnected)origin.focus({preventScroll:true});origin=null;});return n;}
  function select(parent,id,label,options){const row=make('label','productivity-field',label),input=make('select');input.id=id;for(const [value,text] of options){const o=make('option','',text);o.value=value;input.append(o);}row.append(input);parent.append(row);return input;}
  function checkbox(parent,id,label){const row=make('label','checkbox-row'),input=make('input');input.type='checkbox';input.id=id;row.append(input,make('span','',label));parent.append(row);return input;}
  function field(parent,id,label,type='search'){const row=make('label','productivity-field',label),input=make('input');input.id=id;input.type=type;row.append(input);parent.append(row);return input;}

  // Persistent workspace preferences, with draft semantics shared by Settings Save/Cancel.
  const settingsPanel=make('section');settingsPanel.dataset.settingsPanel='workspace';settingsPanel.hidden=true;settingsPanel.append(make('h3','','Workspace'));
  const workspaceTab=button('Workspace',()=>chooseTab('workspace'));workspaceTab.dataset.settingsTab='workspace';workspaceTab.className='settings-tab';document.querySelector('.settings-nav').append(workspaceTab);document.querySelector('.settings-layout>div')?.append(settingsPanel);
  if(!settingsPanel.isConnected)document.querySelector('[data-settings-panel="appearance"]').parentElement.append(settingsPanel);
  const fields={};
  for(const [key,label,options] of [
    ['density','Density',[['compact','Compact'],['standard','Standard'],['comfortable','Comfortable'],['custom','Custom']]],
    ['formatting_toolbar','Formatting toolbar',[['always','Always visible'],['collapsed','Collapsed'],['selection','On text selection']]],
    ['spellcheck','Spelling',[['interface','Interface language'],['fr','Français'],['en','English'],['off','Off']]],
    ['date_format','Date format',[['system','System region'],['iso','YYYY-MM-DD'],['dmy','DD/MM/YYYY'],['mdy','MM/DD/YYYY']]],
    ['hour_cycle','Clock',[['24','24 hours'],['12','12 hours']]],
    ['first_weekday','First day of calendar week',[['monday','Monday'],['sunday','Sunday']]],
  ]) fields[key]=select(settingsPanel,'workspace-'+key,label,options);
  const densitySizes={compact:[13,3],standard:[15,8],comfortable:[17,12]};
  const dimensions=['message-font-size','message-spacing'];
  fields.density.querySelector('[value=custom]').disabled=true;
  function syncDensity(){
    fields.density.value=Object.keys(densitySizes).find(key=>dimensions.every((id,i)=>
      Number($(id)?.value)===densitySizes[key][i]))||'custom';
  }
  function applyDensity(key){
    if(!densitySizes[key])return;
    dimensions.forEach((id,index)=>{
      const input=$(id);
      if(input){input.value=densitySizes[key][index];input.dispatchEvent(new Event('input',{bubbles:true}));}
    });
    syncDensity();
  }
  fields.density.onchange=()=>applyDensity(fields.density.value);
  $('settings-dialog').addEventListener('input',event=>{if(dimensions.includes(event.target.id))syncDensity();});
  fields.room_rail=checkbox(settingsPanel,'workspace-room_rail','Separate group bar');
  fields.focus_mode=checkbox(settingsPanel,'workspace-focus_mode','Focus mode — hide navigation and member panels');
  fields.technical_status=checkbox(settingsPanel,'workspace-technical_status','Show connection route and RTT in the voice dock');
  settingsPanel.append(make('p','field-hint','Closing the main window quits Ochat. Minimize it to keep calls and transfers running.'));
  settingsPanel.append(button('Reset workspace preferences',()=>{
    const draft=read().workspace;
    for(const key of ['density','formatting_toolbar','close_behavior','date_format','hour_cycle','first_weekday','focus_mode','room_rail','technical_status','spellcheck'])draft[key]=defaults[key];
    fillDraft(draft);applyDensity('standard');pause.value='0';dirty();
  }));
  const quiet=make('fieldset');quiet.append(make('legend','','Quiet hours'));
  fields.quiet_enabled=checkbox(quiet,'workspace-quiet_enabled','Silence message notifications, pings and incoming-call ringing on a schedule');
  fields.quiet_start=field(quiet,'workspace-quiet_start','Start (local time)','time');fields.quiet_end=field(quiet,'workspace-quiet_end','End (local time)','time');
  const dayControls=[];const days=make('div','quiet-days');for(let i=0;i<7;i++){const c=checkbox(days,'quiet-day-'+i,['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i]);dayControls.push(c);}quiet.append(days,make('p','field-hint','For overnight periods, the selected day is the day the quiet period starts. Equal start and end means the whole selected day.'));document.querySelector('[data-settings-panel="notifications"]').append(quiet);
  const stamp=make('p','settings-dirty');stamp.id='settings-dirty';stamp.setAttribute('role','status');$('settings-cancel').before(stamp);
  const quietError=make('p','form-error','Select at least one day for quiet hours.');
  quietError.id='quiet-error';quietError.hidden=true;
  days.after(quietError);
  fields.quiet_enabled.setAttribute('aria-describedby',quietError.id);
  quiet.addEventListener('change',()=>validateSettingsForm());
  window.OchatSettings?.refreshSections();
  function chooseTab(tab){window.OchatSettings?.select(tab);}
  const minutes=s=>{const [h,m]=s.split(':').map(Number);return h*60+m;};const time=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  function fillDraft(value=prefs()){for(const [key,input]of Object.entries(fields)){if(input.type==='checkbox')input.checked=!!value[key];else input.value=key.startsWith('quiet_')?time(value[key]):value[key];}dayControls.forEach((n,i)=>n.checked=value.quiet_days.includes(i));}
  function read(){const value={...prefs()};for(const [key,input] of Object.entries(fields))value[key]=input.type==='checkbox'?input.checked:key.startsWith('quiet_')?minutes(input.value):input.value;value.quiet_days=dayControls.flatMap((n,i)=>n.checked?[i]:[]);return {workspace:value};}
  function formValues(initial=false){
    return JSON.stringify([...$('settings-dialog').querySelectorAll('input,select,textarea')]
      .filter(n=>!n.closest('.settings-search-tools,[data-settings-independent]'))
      .map(n=>{
        const device=initial&&['input-device','output-device'].includes(n.id);
        const value=device?settings.audio[n.id.replace('-','_')]||'':n.type==='checkbox'?n.checked:n.value;
        return [n.id,value];
      }));
  }
  function dirty(){if(settingsBaseline!==null)stamp.textContent=formValues()!==settingsBaseline||window.OchatDiscordWebhook?.isDirty()?'Unsaved changes':'';}
  $('settings-dialog').addEventListener('input',dirty);$('settings-dialog').addEventListener('change',dirty);
  $('settings-dialog').addEventListener('close',()=>{settingsBaseline=null;stamp.textContent='';settingsSearch.value='';searchResults.replaceChildren();apply();});
  const searchTools=make('div','settings-search-tools'),settingsSearch=make('input');settingsSearch.id='settings-search';settingsSearch.type='search';settingsSearch.placeholder='Search settings…';settingsSearch.setAttribute('aria-label','Search settings');const searchResults=make('div','settings-search-results');searchResults.id='settings-results';settingsSearch.setAttribute('aria-controls',searchResults.id);searchTools.append(settingsSearch,searchResults);$('settings-dialog').querySelector('h2').after(searchTools);
  function closeSearch(){
    settingsSearch.value='';
    searchResults.replaceChildren();
  }
  const searchAliases={
    'workspace-spellcheck':'orthographe orthographique correcteur spellcheck spell check spelling dictionary dictionnaire',
    'identity-value':'identifiant identité publique identity public id',
    'output-device':'haut parleur écouteurs sortie output speakers headphones',
    'input-device':'entrée microphone input device',
    'export-backup':'exporter sauvegarde backup archive',
    'storage-mode':'quota images favoris favorites stockage storage limit limite',
    'check-for-updates':'mettre à jour mise à jour updates version',
    'talk-key':'push to talk raccourci pour parler'
  };
  const prerequisites={
    'voice-threshold':['automatic-sensitivity','Turn off automatic sensitivity to adjust the threshold.'],
    'voice-sensitivity':['automatic-sensitivity','Turn off automatic sensitivity to adjust the sensitivity.'],
    'talk-key':['voice-mode','Select push-to-talk to change this shortcut.'],
    'relay-only':['tor-enabled','Relay preferences are unavailable while Tor is enabled.']
  };
  const searchHint=make('p','field-hint');
  searchHint.setAttribute('role','status');searchHint.id='settings-search-hint';
  const clearHint=()=>searchHint.remove();
  $('settings-dialog').addEventListener('change',clearHint);
  $('settings-dialog').addEventListener('close',clearHint);
  $('settings-dialog').addEventListener('click',e=>{if(e.target.closest('[data-settings-tab]'))clearHint();});
  settingsSearch.oninput=()=>{
    searchResults.replaceChildren();clearHint();
    const normalize=value=>value.trim().toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[-’']/g,' ');
    const q=normalize(settingsSearch.value);
    if(!q)return;
    const hits=[];
    for(const panel of document.querySelectorAll('[data-settings-panel]')){
      const section=panel.dataset.settingsPanel;
      if(window.OchatMobile?.hiddenSections.has(section))continue;
      const sectionLabel=$('settings-tab-'+section)?.textContent||section;
      if(normalize(sectionLabel).includes(q))hits.push({label:sectionLabel,section,sectionLabel,score:normalize(sectionLabel)===q?4:1});
      for(const control of panel.querySelectorAll('input,select,button,textarea,summary')){
        if(control.type==='hidden'||control.closest('[hidden]:not([data-settings-panel]),[inert],.bio-emoji-picker'))continue;
        const copy=control.labels?.[0]?.cloneNode(true);
        copy?.querySelectorAll('select,textarea,output,small').forEach(child=>child.remove());
        const label=(copy?.textContent||control.getAttribute('aria-label')||control.textContent||control.id.replaceAll('-',' ')).trim();
        const group=control.closest('[role="radiogroup"],[role="group"]');
        const groupLabel=group?.getAttribute('aria-label')||$(group?.getAttribute('aria-labelledby'))?.textContent;
        const terms=normalize([label,control.getAttribute('aria-label'),groupLabel,searchAliases[control.id]].join(' '));
        if(terms.includes(q))hits.push({section,sectionLabel,label,control,score:normalize(label)===q?4:normalize(label).includes(q)?3:2});
      }
    }
    for(const {section,sectionLabel,label,control} of hits.sort((a,b)=>b.score-a.score).slice(0,12)){
      const result=button(label,()=>{
        closeSearch();chooseTab(section);
        const details=control?.closest('details');
        if(details)details.open=true;
        const dependency=control?.disabled&&prerequisites[control.id];
        const target=dependency?$(dependency[0]):control && !control.disabled?control:
          $('settings-section').getClientRects().length?$('settings-section'):$('settings-tab-'+section);
        if(dependency){
          searchHint.textContent=window.OchatI18n?.t(dependency[1])??dependency[1];
          (target.closest('.pref-row,label')||target).after(searchHint);
        }
        target?.scrollIntoView?.({block:'center'});
        target?.focus({preventScroll:true});
      },'text-button');
      if(control)result.append(make('small','',sectionLabel));
      searchResults.append(result);
    }
    if(!hits.length)searchResults.append(make('p','field-hint','No matching settings'));
  };
  searchTools.onkeydown=e=>{
    if(!searchResults.childElementCount)return;
    const buttons=[...searchResults.querySelectorAll('button')],index=buttons.indexOf(e.target);
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeSearch();settingsSearch.focus();}
    if(e.key==='Enter'&&e.target===settingsSearch){e.preventDefault();buttons[0]?.click();}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      (buttons[index+(e.key==='ArrowDown'?1:-1)]||settingsSearch).focus();
    }
  };
  searchTools.addEventListener('focusout',event=>{
    if(event.relatedTarget&&!searchTools.contains(event.relatedTarget))closeSearch();
  });
  $('settings-dialog').addEventListener('pointerdown',event=>{if(!searchTools.contains(event.target))closeSearch();});
  const resetValues={
    audio:{'input-device':'','output-device':'','input-volume':'100','output-volume':'100','noise-profile':'balanced','noise-suppression':true,'automatic-sensitivity':true,'voice-threshold':'0.02','echo-cancellation':true,'automatic-gain':true,'voice-mode':'open','talk-key':'Space'},
    privacy:{'tor-enabled':false,'relay-only':false,'link-previews':false,'read-receipts':false},
    notifications:{'desktop-notifications':true,'message-sound':true,'voice-join-sound':true,'voice-leave-sound':true,'screen-share-sound':true,'ringtone':true,'notification-previews':false,'hide-notification-identity':false,'notification-scope':'mentions_and_direct','sound-volume':'35','workspace-quiet_enabled':false,'workspace-quiet_start':'22:00','workspace-quiet_end':'08:00'},
    appearance:{'message-font-size':'15','message-spacing':'8','theme-choice':'system','accent-color':'#007AFF','accent-hex':'#007AFF','gradient-angle':'135','window-opacity':'100','corner-radius':'10','chat-image-size':'240'}
  };
  for(const area of ['background','panel','gradient']){
    resetValues.appearance['appearance-'+area+'-color-enabled']=false;
    resetValues.appearance['appearance-'+area+'-color']='#303338';
  }
  for(const [section,values] of Object.entries(resetValues)){
    const panel=document.querySelector('[data-settings-panel="'+section+'"]');
    panel.append(button('Reset '+section+' preferences',()=>{
      for(const [id,value] of Object.entries(values)){
        const control=$(id);
        if(!control)continue;
        if(control.type==='checkbox')control.checked=value;
        else control.value=value;
      }
      if(section==='notifications'){dayControls.forEach(n=>n.checked=true);syncPreviewControl();validateSettingsForm();}
      if(section==='privacy')$('tor-enabled').dispatchEvent(new Event('change'));
      if(section==='appearance'){
        $('theme-choice').onchange();
        $('accent-hex').oninput();
        for(const id of ['message-font-size','message-spacing','corner-radius','chat-image-size'])$(id).oninput();
        syncDensity();
      }
      if(section==='audio'){
        $('automatic-sensitivity').dispatchEvent(new Event('change'));
        $('voice-mode').dispatchEvent(new Event('change'));
      }
      updateRangeLabels();
      dirty();
    }));
  }

  // The existing Ctrl+K binding is intercepted before the navigation handler.
  const palette=dialog('command-palette','Go to a conversation or run a command');const query=make('input');query.type='search';query.placeholder='Search contacts, rooms, channels or commands…';query.setAttribute('aria-label','Search commands');const results=make('div','command-results');results.setAttribute('role','listbox');results.id='command-results';query.setAttribute('aria-controls',results.id);palette.append(query,results,make('p','field-hint','↑ ↓ to choose · Enter to open · Escape to close'));
  const local=(en,fr)=>document.documentElement.lang.startsWith('fr')?fr:en;
  const terms=value=>value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('œ','oe').replaceAll('æ','ae').trim();
  function fuzzy(text,q){
    if(!q)return 0;
    const label=terms(text);
    if(label===q)return 500;
    if(label.split(/[^\p{L}\p{N}]+/u).includes(q))return 400;
    if(label.startsWith(q))return 300;
    if(label.split(/\s+/).some(word=>word.startsWith(q)))return 250;
    if(label.includes(q))return 200;
    if(q.length<3)return -1;
    let pos=0;
    for(const c of q){pos=label.indexOf(c,pos);if(pos<0)return -1;pos++;}
    return 1;
  }
  function choices(){const actions=[];for(const room of allRooms()){const archived=!!conversationLayout.preferences?.[room.id]?.archived;actions.push({label:conversationContext(room.id).title,detail:archived?'Archived conversation':room.capacity===2?'Private conversation':'Room',score:recentRooms.includes(room.id)?20-recentRooms.indexOf(room.id):0,run:async()=>{if(!await selectRoom(room.id))return;closePanel('navigation-dialog');}});const snapshot=snapshotFor(room.id);for(const channel of snapshot?.channels||[])if(!window.OchatMobile || channel.kind==='text')actions.push({label:'#'+channel.name,detail:conversationContext(room.id).title+' · '+(window.OchatI18n?.t(channel.kind==='voice'?'Voice channel':'Text channel')??channel.kind+' channel'),run:async()=>{if(!await selectRoom(room.id))return;if(channel.kind==='text')await selectTextChannel(channel.id);else await window.OchatCalls.join(room.id,channel.id,channel.name);}});}
    for(const friend of friends.filter(f=>f.status==='accepted'&&!allRooms().some(r=>r.id===f.direct_room)))actions.push({label:friend.name,detail:'Contact',run:()=>messageFriend(friend)});
    const click=id=>()=>$(id).click();
    for(const [label,aliases,run,needsRoom,needsVoice,desktopOnly,needsMedia] of [
      ['Open settings','paramètres|réglages|préférences|settings',click('settings-button')],
      ['Search history','rechercher|chercher|recherche|search',click('search-button')],
      ['Shared files & links','fichiers|images|liens|files',click('shared-items-button'),true,false,false,true],
      ['Pinned messages','épingles|épinglés|pins',click('pinned-messages-button'),true],
      ['Friends','amis|contacts|friends',click('friends-button')],
      [local('Call or join voice','Appeler ou rejoindre le vocal'),'appel|appeler|vocal|call|voice',click('voice-button'),true,false,false,true],
      ['Transfers','transferts|téléchargements|downloads',openTransfers,false,false,false,true],
      ['Archived conversations','archives|archivées',openArchives],
      ['Toggle focus mode','focus|concentration',()=>save({focus_mode:!prefs().focus_mode}),false,false,true],
      ['Jump to date','date|calendrier|calendar',openCalendar,true],
      ['Toggle microphone mute','micro|microphone|mute',click('mute-button'),false,true],
      ['Toggle deafen','écoute|son|deafen',click('deafen-button'),false,true],
      ['Audio settings','audio|périphériques|devices|micro',openAudio,false,false,true],
      [local('Help and shortcuts','Aide et raccourcis'),'aide|raccourcis|help|shortcuts',()=>openSettings('shortcuts'),false,false,true],
      ['Lock account','verrouiller|lock',lockAccount]
    ]){
      if(window.OchatMobile && desktopOnly)continue;
      if(window.OchatMobile?.textOnly && (needsMedia || needsVoice))continue;
      if(needsVoice&&!activeVoice()?.voice)continue;
      const disabled=needsRoom&&(!selectedRoom||(aliases.startsWith('appel|')&&$('voice-button').disabled));
      actions.push({label:window.OchatI18n?.t(label)??label,aliases:aliases.split('|'),
        detail:!disabled?'Command':selectedRoom?local('Call unavailable here','Appel indisponible ici'):local('Open a conversation first','Ouvrez d’abord une conversation'),run,disabled});
    }
    return actions;
  }
  function paletteRender(){
    results.replaceChildren();
    const q=terms(query.value);
    const matches=choices().map(a=>({...a,match:Math.max(fuzzy(a.label,q),...(a.aliases||[]).map(word=>fuzzy(word,q)))}));
    const threshold=matches.some(a=>a.match>=200)?200:0;
    paletteActions=matches.filter(a=>a.match>=threshold).sort((a,b)=>
      (b.match+(b.score||0))-(a.match+(a.score||0))).slice(0,30);
    paletteIndex=Math.min(paletteIndex,Math.max(0,paletteActions.length-1));
    for(const [i,a] of paletteActions.entries()){
      const b=button('',async()=>{if(!a.disabled){palette.close();await a.run();}},'command-result');
      b.id='command-choice-'+i;b.setAttribute('role','option');b.setAttribute('aria-selected',String(i===paletteIndex));
      if(a.disabled)b.setAttribute('aria-disabled','true');
      const label=make('strong','',a.label);label.translate=false;
      b.append(label,make('small','',a.detail));results.append(b);
    }
    query.setAttribute('aria-activedescendant',paletteActions.length?'command-choice-'+paletteIndex:'');
    if(!paletteActions.length)results.append(make('p','field-hint','No matching commands or conversations.'));
  }
  query.oninput=()=>{paletteIndex=0;paletteRender();};query.onkeydown=e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();palette.close();return;}if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();paletteIndex=(paletteIndex+(e.key==='ArrowDown'?1:-1)+paletteActions.length)%Math.max(1,paletteActions.length);paletteRender();results.children[paletteIndex]?.scrollIntoView({block:'nearest'});}if(e.key==='Enter'){e.preventDefault();results.children[paletteIndex]?.click();}};
  function openPalette(){if(!unlocked)return;query.value='';paletteIndex=0;paletteRender();palette.openPanel();query.focus();}
  document.addEventListener('keydown',e=>{if(unlocked&&(e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='k'&&!e.isComposing){const modal=document.querySelector('dialog:modal');if(modal&&modal!==palette)return;e.preventDefault();e.stopImmediatePropagation();if(palette.open)palette.close();else openPalette();}},true);
  palette.addEventListener('close',()=>{if(palette.open)return;query.value='';results.replaceChildren();paletteActions=[];});
  const quick=button('⌕',openPalette,'icon-button');quick.id='quick-switcher';quick.title=/Mac/i.test(navigator.platform || '')?'Go to… (⌘K)':'Go to… (Ctrl+K)';quick.setAttribute('aria-label','Go to conversation or command');quick.textContent=/Mac/i.test(navigator.platform || '')?'Go to…  ⌘K':'Go to…  Ctrl+K';quick.className='sidebar-action';document.querySelector('.sidebar-shortcuts').append(quick);

  // Navigation and member columns use fixed, responsive widths.
  const focus=button('Focus',()=>save({focus_mode:!prefs().focus_mode}),'text-button');focus.id='workspace-focus';focus.title='Toggle focus mode';
  $('conversation-panel').querySelector('.header-actions').append(focus);
  const restore=button('Show panels',()=>save({focus_mode:false}),'secondary');restore.id='workspace-restore';$('conversation-panel').prepend(restore);

  // Keep a single inspector and a single return target across tab changes.
  const dockOrigins=new Map();
  function inspectorTabs(d) {
    const tabs=make('nav','inspector-tabs');tabs.setAttribute('aria-label','Inspector');
    const actions=[['Members','details-toggle'],['Pins','pinned-messages-button'],['Search','search-button'],['Files','shared-items-button']];
    for(const [text, target] of actions){
      if(!$(target))continue;
      const item=button(text,()=>{
        if(item.hasAttribute('aria-current'))return;
        const keyboard=item.matches(':focus-visible');
        $(target).click();
        if(keyboard)document.querySelector('dialog[open] .inspector-tabs [aria-current]')?.focus({preventScroll:true});
      },'text-button');
      item.dataset.inspectorTarget=target;
      tabs.append(item);
    }
    tabs.addEventListener('keydown',event=>{
      if(event.altKey || event.ctrlKey || event.metaKey)return;
      const buttons=[...tabs.querySelectorAll('[data-inspector-target]')];
      const index=buttons.indexOf(event.target);
      if(index<0)return;
      const next={Home:0,End:buttons.length-1,ArrowRight:(index+1)%buttons.length,ArrowLeft:(index+buttons.length-1)%buttons.length}[event.key];
      if(next===undefined)return;
      event.preventDefault();buttons[next].focus({preventScroll:true});
    });
    const close=button('×',()=>d.close(),'icon-button inspector-close');
    close.setAttribute('aria-label','Close panel');tabs.append(close);
    return tabs;
  }
  function syncInspectorTabs(d){
    if(!d.querySelector('.inspector-tabs'))d.prepend(inspectorTabs(d));
    const active={
      'details-dialog':'details-toggle','search-dialog':'search-button',
      'collection-dialog':$('collection-tabs').hidden?'pinned-messages-button':'shared-items-button'
    }[d.id];
    for(const item of d.querySelectorAll('[data-inspector-target]')){
      if(item.dataset.inspectorTarget===active)item.setAttribute('aria-current','page');
      else item.removeAttribute('aria-current');
    }
  }
  syncInspectorTabs($('details-dialog'));
  function dock(id){
    const d=$(id);
    if(!d)return;
    syncInspectorTabs(d); // Pins and Files share the same open dialog.
    d.scrollTop=0;
    if(d.open)return;
    const previous=document.querySelector('.workspace-side-panel[open]');
    const origin=$('details-dialog').open?$('details-toggle'):dockOrigins.get(previous?.id) || document.activeElement;
    dockOrigins.set(id,origin);
    window.OchatEmojiPopover?.close(false);
    prepareDialog(id);closePanel('details-dialog',false);
    previous?.close();
    d.classList.add('workspace-side-panel');
    document.querySelector('.workspace').append(d);
    d.show();document.body.dataset.inspector='true';
    d.querySelector('textarea,input')?.focus({preventScroll:true});
  }
  for(const id of ['thread-dialog','search-dialog','collection-dialog']){
    const d=$(id);if(!d)continue;
    d.addEventListener('close',()=>{
      if(d.open)return;
      const origin=dockOrigins.get(id);
      dockOrigins.delete(id);
      d.classList.remove('workspace-side-panel');document.body.append(d);
      if(document.querySelector('.workspace-side-panel[open]'))return;
      delete document.body.dataset.inspector;
      if(origin?.isConnected && unlocked && !$('details-dialog').open && !hasBlockingDialog())origin.focus({preventScroll:true});
    });
  }
  const modalShow=show;show=function(id){if(['thread-dialog','search-dialog','collection-dialog'].includes(id)&&unlocked)return dock(id);return modalShow(id);};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('dialog:modal')){const d=document.querySelector('.workspace-side-panel[open]');if(d){e.preventDefault();e.stopImmediatePropagation();d.close();}}},true);
  const thread=$('thread-dialog');if(thread)thread.openPanel=()=>dock('thread-dialog');

  // Friends: identity-bound favorites, offered from each contact's menu.
  function decorateFriends(){const favorites=prefs().favorite_friends;for(const row of document.querySelectorAll('#accepted-friend-list .friend-row')){const peer=row.dataset.peer,menu=row.querySelector('.friend-more-content');if(!peer||!menu)continue;let star=menu.querySelector('.friend-favorite');if(!star){star=button('',async()=>{row.querySelector('.friend-more').open=false;window.OchatCommunity?.focusFriend(peer);const next=new Set(prefs().favorite_friends);if(next.has(peer))next.delete(peer);else next.add(peer);try{await save({favorite_friends:[...next]});}finally{if(document.activeElement===document.body)window.OchatCommunity?.focusFriend(peer);}},'text-button friend-favorite');menu.querySelector('.danger').before(star);}const favorite=favorites.includes(peer);row.dataset.favorite=String(favorite);star.textContent=favorite?'Remove from favorites':'Add to favorites';}window.OchatCommunity?.refresh();}

  // Archive is a presentation preference and never changes credentials or connectivity.
  const archives=dialog('archived-conversations','Archived conversations');const archiveList=make('div');archives.append(archiveList,make('p','field-hint','Archiving hides a conversation from navigation. History and connections are retained.'));
  async function archive(id,value){const preferences={...(conversationLayout.preferences||{})};preferences[id]={...(preferences[id]||{}),archived:value};await saveLayout({...conversationLayout,preferences});renderArchive();sync();}
  function renderArchive(){archiveList.replaceChildren();for(const room of allRooms().filter(r=>conversationLayout.preferences?.[r.id]?.archived)){const row=make('div','archive-row');row.append(button(conversationContext(room.id).title,async()=>{archives.close();await selectRoom(room.id);},'text-button'),button('Restore',()=>archive(room.id,false)));archiveList.append(row);}if(!archiveList.children.length)archiveList.append(make('p','field-hint','No archived conversations.'));}
  function openArchives(){renderArchive();archives.openPanel();}
  const archiveButton=button('Archive conversation',async()=>{const id=selectedRoom;$('room-actions-dialog').close();if(id)await archive(id,!conversationLayout.preferences?.[id]?.archived);},'secondary full');archiveButton.id='archive-conversation';$('room-actions-dialog').append(archiveButton);
  const archiveNav=button('Archived conversations',openArchives,'sidebar-action');archiveNav.id='archived-conversations-button';$('privacy-button').before(archiveNav);

  // Local date navigation uses saved history, with a calendar whose week origin is configurable.
  const calendar=dialog('history-calendar','Jump to date');
  const calendarScope=select(calendar,'calendar-scope','Search in',[]);
  const calendarHeading=make('strong'),calendarGrid=make('div','history-calendar-grid');
  const calendarNav=make('div','calendar-nav'),calendarStatus=make('p','field-hint');
  let month=new Date(),dateRequest=0,chosenDate=null;
  function resetDate(){
    ++dateRequest; chosenDate=null;
    calendarStatus.textContent=local('Choose a date in saved history.','Choisissez une date dans l’historique enregistré.');
    calendar.removeAttribute('aria-busy');
  }
  function shiftMonth(delta){
    month.setMonth(month.getMonth()+delta,1);resetDate();calendarRender();
  }
  const backMonth=button('‹',()=>shiftMonth(-1)),nextMonth=button('›',()=>shiftMonth(1));
  calendarScope.onchange=()=>{resetDate();calendarRender();};
  calendar.addEventListener('close',resetDate);
  calendarNav.append(backMonth,calendarHeading,nextMonth);
  calendarStatus.setAttribute('role','status');
  calendar.append(calendarNav,calendarGrid,calendarStatus);
  async function goToDate(date){
    if(!selectedRoom){calendarStatus.textContent=local('Open a conversation first.','Ouvrez d’abord une conversation.');return;}
    const room=selectedRoom,generation=sessionGeneration,request=++dateRequest;
    const live=()=>valid(generation)&&selectedRoom===room&&calendar.open&&dateRequest===request;
    const end=new Date(date.getFullYear(),date.getMonth(),date.getDate()+1);
    chosenDate=date.getTime();
    for(const b of calendarGrid.querySelectorAll('button'))b.setAttribute('aria-pressed',String(Number(b.dataset.date)===chosenDate));
    calendar.setAttribute('aria-busy','true');
    calendarStatus.textContent=local('Searching…','Recherche en cours…');
    try{
      const found=await invoke('history_on_date',{room,channel:calendarScope.value||null,start:chosenDate,end:end.getTime()});
      if(!live())return;
      if(found){
        const panels=[calendar,$('search-dialog')].filter(panel=>panel.open);
        // Wait for the panels to restore their own focus before focusing the match.
        await Promise.all(panels.map(panel=>new Promise(resolve=>{
          panel.addEventListener('close',resolve,{once:true});panel.close();
        })));
        if(valid(generation)&&selectedRoom===room)await jumpMessage(room,found);
      }
      else calendarStatus.textContent=local('No saved messages on this date.','Aucun message enregistré à cette date.');
    }catch{
      if(live())calendarStatus.textContent=local('Could not read history. Try again.','Historique indisponible. Réessayez.');
      else if(valid(generation)&&selectedRoom===room)toast('The original message is unavailable on this device.');
    }finally{if(live())calendar.removeAttribute('aria-busy');}
  }
  function calendarRender(){
    const lang=document.documentElement.lang||'en',monday=prefs().first_weekday==='monday';
    const year=month.getFullYear(),m=month.getMonth(),today=new Date();
    backMonth.setAttribute('aria-label',local('Previous month','Mois précédent'));
    nextMonth.setAttribute('aria-label',local('Next month','Mois suivant'));
    calendarGrid.replaceChildren();
    calendarHeading.textContent=month.toLocaleDateString(lang,{month:'long',year:'numeric'});
    const short=new Intl.DateTimeFormat(lang,{weekday:'short'}),long=new Intl.DateTimeFormat(lang,{dateStyle:'full'});
    for(let i=0;i<7;i++)calendarGrid.append(make('small','',short.format(new Date(2024,0,(monday?1:0)+i))));
    const offset=(new Date(year,m,1).getDay()+(monday?6:0))%7;
    for(let i=0;i<offset;i++)calendarGrid.append(make('span'));
    const count=new Date(year,m+1,0).getDate();
    for(let day=1;day<=count;day++){
      const date=new Date(year,m,day),b=button(String(day),()=>goToDate(date),'text-button');
      b.dataset.date=String(date.getTime());b.setAttribute('aria-label',long.format(date));
      b.setAttribute('aria-pressed',String(date.getTime()===chosenDate));
      if(today.toDateString()===date.toDateString())b.setAttribute('aria-current','date');
      calendarGrid.append(b);
    }
  }
  function openCalendar(){
    const view=channelContextFor(),search=$('search-dialog').open;
    const channels=view?.channels?.filter(c=>c.kind==='text')||[];
    calendarScope.replaceChildren();
    for(const channel of channels)calendarScope.append(new Option('#'+channel.name,channel.id));
    calendarScope.append(new Option(local('Entire group','Tout le groupe'),''));
    calendarScope.value=search&&$('search-scope').value==='room'?$('search-channel').value:selectedChannel()||'';
    if(calendarScope.selectedIndex<0)calendarScope.value='';
    calendarScope.parentNode.hidden=!channels.length;
    month=new Date();month.setDate(1);resetDate();calendarRender();calendar.openPanel();
  }
  $('search-form').append(button('Jump to date…',openCalendar,'text-button'));
  let dateFormatKey=null,dateFormatter,timeFormatter;
  function date(value,kind='full'){const d=new Date(Number(value));if(!Number.isFinite(d.getTime()))return '';const p=prefs(),key=p.date_format+':'+p.hour_cycle;if(dateFormatKey!==key){dateFormatKey=key;timeFormatter=new Intl.DateTimeFormat('en-US',{hour:'2-digit',minute:'2-digit',hour12:p.hour_cycle==='12'});dateFormatter=new Intl.DateTimeFormat(p.date_format==='dmy'?'en-GB':p.date_format==='mdy'?'en-US':undefined,{year:'numeric',month:'2-digit',day:'2-digit'});}if(kind==='time')return timeFormatter.format(d);const numeric=p.date_format==='iso'?`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`:dateFormatter.format(d);return kind==='day'?numeric:numeric+' '+timeFormatter.format(d);}


  // Snoozes preserve permanent notification overrides and are enforced in Rust.
  const snooze=select($('room-notifications-dialog'),'notification-snooze','Pause message notifications',[['keep','Keep current pause'],['0','Resume now'],['30','30 minutes'],['60','1 hour'],['tomorrow','Until tomorrow at 08:00']]);
  const pause=select(settingsPanel,'global-snooze','Pause all notifications',[['keep','Keep current pause'],['0','Resume now'],['30','30 minutes'],['60','1 hour'],['tomorrow','Until tomorrow at 08:00']]);
  function until(value){if(value==='0')return 0;if(value==='tomorrow'){const d=new Date();d.setDate(d.getDate()+1);d.setHours(8,0,0,0);return d.getTime();}return Date.now()+Number(value)*60000;}
  $('notification-target').addEventListener('change',()=>{snooze.value='keep';});
  $('room-notifications-dialog').addEventListener('close',()=>{snooze.value='keep';});

  // Quick audio settings reuse the native device list; capture is explicit.
  const audio=dialog('quick-audio','Quick audio settings');const input=select(audio,'quick-input','Microphone',[]),output=select(audio,'quick-output','Speakers or headphones',[]);const mic=field(audio,'quick-input-volume','Microphone volume','range'),volume=field(audio,'quick-output-volume','Listening volume','range');for(const n of [mic,volume]){n.min='0';n.max='200';n.step='5';}const level=make('meter');level.min=0;level.max=1;level.setAttribute('aria-label','Processed microphone level');const audioNote=make('p','field-hint');audio.append(level,audioNote);let audioTimer;
  async function audioPoll(){if(!audio.open||!unlocked)return;try{const s=await invoke('audio_status');if(audio.open&&unlocked)level.value=s.level||0;}catch{}}
  const test=button('Test microphone',async()=>{await invoke('test_microphone',{settings:{...settings,audio:{...settings.audio,input_device:input.value||null,output_device:output.value||null,input_volume:Number(mic.value)/100,output_volume:Number(volume.value)/100}}});audioNote.textContent='Local five-second test: Original, then Processed. Nothing is sent.';});audio.append(test,button('Stop test',()=>invoke('stop_microphone_test')),button('Apply devices and levels',async()=>{const generation=sessionGeneration,next={...settings,audio:{...settings.audio,input_device:input.value||null,output_device:output.value||null,input_volume:Number(mic.value)/100,output_volume:Number(volume.value)/100}};await invoke('save_settings',{settings:next});if(valid(generation)){settings=next;audio.close();}}),button('Full audio settings',()=>{audio.close();$('dock-audio-settings').click();},'text-button'));
  async function openAudio(){
    const generation=sessionGeneration;
    const run=Symbol();
    audio.loadToken=run;
    const live=()=>valid(generation)&&audio.open&&audio.loadToken===run;
    const tr=(en,fr)=>document.documentElement.lang.startsWith('fr')?fr:en;
    const current=settings.audio,apply=test.nextElementSibling.nextElementSibling;
    const controls=[input,output,mic,volume,apply];
    const retry=audio.querySelector('#quick-audio-retry')||button('',openAudio);
    retry.id='quick-audio-retry';retry.hidden=true;
    retry.textContent=tr('Try again','Réessayer');
    audioNote.after(retry);
    function fill(control,id,devices){
      const option=(value,label)=>{const entry=make('option','',label);entry.value=value;control.append(entry);};
      control.replaceChildren();
      option('',tr('System default','Par défaut sur cet appareil'));
      for(const device of devices)if(device.input===(control===input))option(device.id,device.name);
      if(id&&![...control.options].some(o=>o.value===id)){
        option(id,tr('Selected device unavailable','Appareil sélectionné indisponible'));
        control.lastElementChild.dataset.unavailable='true';
      }
      control.value=id||'';
    }
    clearInterval(audioTimer);
    mic.value=current.input_volume*100;volume.value=current.output_volume*100;
    fill(input,current.input_device,[]);fill(output,current.output_device,[]);
    for(const control of controls)control.disabled=true;
    test.disabled=true;
    audioNote.textContent=tr('Loading audio devices…','Recherche des périphériques audio…');
    if(!audio.open)audio.openPanel();
    let devices;
    try{
      devices=await invoke('audio_devices');
      if(!Array.isArray(devices))throw Error('Missing audio devices');
    }catch{
      if(!live())return;
      audioNote.textContent=tr('Could not load audio devices. Your settings are unchanged.','Périphériques audio indisponibles. Vos réglages sont conservés.');
      retry.hidden=false;retry.focus();
      return;
    }
    if(!live())return;
    fill(input,current.input_device,devices);fill(output,current.output_device,devices);
    for(const control of controls)control.disabled=false;
    test.disabled=!!activeVoice()?.voice;
    test.title=test.disabled?tr('End your call before testing','Terminez l’appel avant de tester le micro'):tr('Start a local microphone test','Démarrer un test local du micro');
    audioNote.textContent=tr('Opening this panel does not start capture.','Ouvrir ce panneau n’active pas le micro.');
    audioTimer=setInterval(audioPoll,150);audioPoll();
  }
  audio.addEventListener('close',()=>{clearInterval(audioTimer);invoke('stop_microphone_test').catch(()=>{});});
  for(const id of ['mute-button','deafen-button']){const b=button('▾',openAudio,'quick-device-menu');b.setAttribute('aria-label',id==='mute-button'?'Microphone devices and levels':'Output devices and levels');b.title=b.getAttribute('aria-label');const control=$(id),split=make('span','dock-split');control.replaceWith(split);split.append(control,b);}
  // These controls are icon-only, so their current label doubles as the tooltip.
  for(const id of ['deafen-button','camera-button','screen-button']){const control=$(id),sync=()=>{control.title=control.textContent.trim();};sync();new MutationObserver(sync).observe(control,{childList:true,characterData:true,subtree:true});}
  const technical=make('small','dock-technical');technical.id='dock-technical';$('voice-bar').append(technical);

  // Global transfer center merges durable terminal records with live per-recipient progress.
  const transfers=dialog('transfer-center','Transfers');const transferFilter=select(transfers,'transfer-filter','Show',[['all','All'],['active','Active'],['interrupted','Interrupted'],['finished','Finished']]);const transferList=make('div','transfer-center-list');transfers.append(transferList);transferFilter.onchange=()=>{transferMode=transferFilter.value;renderTransfers();};
  const transferKey=r=>[r.room,r.id,r.peer].join('/');
  function transferSize(value){
    const units=local(['B','KB','MB','GB','TB'],['o','Ko','Mo','Go','To']);
    let unit=0;
    while(value>=1024&&unit<units.length-1){value/=1024;unit++;}
    return value.toLocaleString(document.documentElement.lang||'en',{maximumFractionDigits:1})+' '+units[unit];
  }
  function transferStatus(status){
    const labels={offered:['Offered','Proposé'],pending:['Pending','En attente'],sending:['Sending','Envoi'],
      receiving:['Receiving','Réception'],paused:['Paused','En pause'],failed:['Failed','Échec'],
      cancelled:['Cancelled','Annulé'],declined:['Declined','Refusé'],sent:['Sent','Envoyé'],received:['Received','Reçu']};
    return local(...(labels[status]||['Waiting','En attente']));
  }
  const terminalStatus=status=>['sent','received','declined'].includes(status);
  function transferControls(record,active,interrupted){
    const controls=make('div','transfer-actions');
    const scope={room:record.room,peer:record.peer,id:record.id};
    controls.append(button('View message',async()=>{
      if(!unlocked || !transfers.open)return;
      transfers.close();
      // An outgoing transfer is recorded per recipient, but the original
      // offer in conversation history belongs to this account.
      const peer=record.outgoing?state.id:record.peer;
      await jumpMessage(record.room,{peer,id:record.id,channel:record.channel,attachment:true});
    }));
    if(interrupted && !record.outgoing)controls.append(button(window.OchatAndroid?local('Restart','Recommencer'):'Resume',async()=>{
      if(window.OchatAndroid)return invoke('receive_file',scope);
      if(!await invoke('resume_transfer',scope))toast('Open the original offer and choose a destination to restart.');
    }));
    if(active)controls.append(button('Cancel',()=>invoke('cancel_transfer',scope)));
    if(record.status==='received')controls.append(window.OchatAndroid
      ?button(local('Save a copy','Enregistrer une copie'),()=>invoke('save_chat_media',{...scope,name:record.file_name}))
      :button('Show in folder',()=>invoke('reveal_download',scope)));
    return controls;
  }
  window.addEventListener('ochat-language',()=>{
    if(transfers.open)renderTransfers();
    if(palette.open)paletteRender();
    if(calendar.open){calendarScope.lastElementChild.textContent=local('Entire group','Tout le groupe');resetDate();calendarRender();}
  });
  function renderTransfers(){
    if(!transfers.open)return;
    const previous=transferList.scrollTop,focused=document.activeElement;
    const token=focused?.closest?.('.transfer-center-item')?.dataset.transfer;
    const actionId=focused?.dataset?.transferAction;
    transferList.replaceChildren();
    const all=[...transferRecords.values()].sort((a,b)=>(b.updated||0)-(a.updated||0));
    const perRecipient=new Set(all.filter(r=>r.outgoing && r.peer!==state.id).map(r=>r.room+'/'+r.id));
    for(const record of all){
      if(record.outgoing && record.peer===state.id && record.status==='offered' && perRecipient.has(record.room+'/'+record.id))continue;
      const active=['sending','receiving'].includes(record.status),interrupted=['paused','failed','cancelled'].includes(record.status);
      if(transferMode==='active'&&!active || transferMode==='finished'&&!terminalStatus(record.status) || transferMode==='interrupted'&&!interrupted)continue;
      const card=make('article','transfer-center-item');
      card.dataset.transfer=transferKey(record);
      const name=make('strong','',record.file_name||local('File','Fichier'));
      const destination=make('small','',[conversationContext(record.room).title,record.name||record.peer].filter(Boolean).join(' · '));
      name.translate=false;destination.translate=false;
      card.append(name,destination);
      const progress=make('progress');progress.max=record.total||1;progress.value=record.bytes||0;
      const rate=rates.get(transferKey(record))?.rate||0,remaining=rate>0?Math.ceil(((record.total||0)-(record.bytes||0))/rate):0;
      progress.setAttribute('aria-label',name.textContent);
      const eta=remaining>=60?Math.ceil(remaining/60)+' min':Math.max(0,remaining)+' s';
      const detail=active&&rate>0?' · '+transferSize(rate)+'/s · '+local(eta+' remaining','Temps restant '+eta):'';
      card.append(progress,make('p','',transferStatus(record.status)+' · '+transferSize(record.bytes||0)+' / '+transferSize(record.total||0)+detail));
      const controls=transferControls(record,active,interrupted);
      for(const control of controls.children)control.dataset.transferAction=control.textContent;
      card.append(controls);transferList.append(card);
      if(token===card.dataset.transfer){
        const replacement=[...controls.children].find(b=>b.dataset.transferAction===actionId);
        (replacement||controls.firstElementChild)?.focus({preventScroll:true});
      }
    }
    if(!transferList.children.length)transferList.append(make('p','field-hint','No transfers in this view. Transfer history is local to this account.'));
    transferList.scrollTop=previous;
  }
  async function openTransfers(){
    transfers.openPanel();renderTransfers();
    const generation=sessionGeneration,records=await invoke('transfer_history');
    if(!valid(generation) || !transfers.open)return;
    for(const record of records||[]){
      const key=transferKey(record),previous=transferRecords.get(key);
      if(!previous || (!terminalStatus(previous.status) && terminalStatus(record.status)))transferRecords.set(key,record);
    }
    renderTransfers();
  }
  const transferNav=button('Transfers',openTransfers,'sidebar-action');transferNav.id='transfers-button';$('privacy-button').before(transferNav);
  function declined(scope){
    const key=transferKey(scope),record=transferRecords.get(key);
    if(!record || terminalStatus(record.status))return;
    transferRecords.set(key,{...record,status:'declined',updated:Date.now()});
    rates.delete(key);renderTransfers();
  }
  function onEvent(event){
    if(!unlocked)return;
    if(event.room && deletedRooms.has(event.room) && !['room_forgotten','room_deleted'].includes(event.type))return;
    if(['room_forgotten','room_deleted'].includes(event.type)){
      for(const [key,r]of transferRecords)if(r.room===event.room){transferRecords.delete(key);rates.delete(key);}
    }else if(event.type==='file_offered'){
      const r={room:event.room,id:event.offer.id,peer:event.peer,name:event.name,file_name:event.offer.name,channel:eventChannel(event),total:event.offer.size,bytes:0,status:event.resolved||'offered',outgoing:event.outgoing,updated:Date.now()};
      const key=transferKey(r);
      if(!terminalStatus(transferRecords.get(key)?.status))transferRecords.set(key,r);
    }else if(event.type==='file_decision' && !event.accepted && event.peer!==state.id){
      const key=transferKey(event),offer=transferRecords.get(transferKey({...event,peer:state.id}));
      if(!transferRecords.has(key) && offer)transferRecords.set(key,{...offer,peer:event.peer,name:event.name});
      declined(event);
    }else if(event.type==='transfer'){
      const key=transferKey(event),existing=transferRecords.get(key);
      if(existing?.status==='declined')return;
      const old=existing || transferRecords.get(transferKey({...event,peer:state.id})) || {};
      const previous=rates.get(key),now=Date.now();
      let rate=previous?.rate||0;
      if(previous && now-previous.at>=250)rate=Math.max(0,(event.bytes-previous.bytes)*1000/(now-previous.at));
      if(!previous || now-previous.at>=250)rates.set(key,{bytes:event.bytes,at:now,rate});
      const outgoing=old.outgoing ?? ['sending','sent'].includes(event.status);
      transferRecords.set(key,{...old,...event,outgoing,updated:now});
    }else return;
    if(transferRecords.size>1000){const expired=transferRecords.keys().next().value;transferRecords.delete(expired);rates.delete(expired);}
    renderTransfers();
  }

  const formatting=button('Formatting',()=>{$('rich-text-toolbar').classList.toggle('formatting-expanded');},'text-button');formatting.id='formatting-toggle';$('composer').before(formatting);
  function toolbar(){
    const bar=$('rich-text-toolbar');if(!bar)return;
    const mode=prefs().formatting_toolbar,field=$('message');
    const selected=mode==='selection' && field.selectionEnd>field.selectionStart;
    const available=!field.disabled && !$('composer').hidden && document.body.dataset.homeOpen!=='true' && document.body.dataset.voiceView!=='true';
    bar.classList.toggle('formatting-hidden',!available || (mode!=='always'&&!selected&&!bar.classList.contains('formatting-expanded')));
    formatting.hidden=mode!=='collapsed'||!available;
  }
  new MutationObserver(toolbar).observe(document.body,{attributes:true,attributeFilter:['data-home-open','data-voice-view']});
  for(const e of ['select','keyup','mouseup','input'])$('message').addEventListener(e,toolbar);formatting.addEventListener('click',toolbar);
  function apply(){const p=prefs();window.OchatSpelling?.sync(unlocked && p.spellcheck);const clockKey=p.date_format+':'+p.hour_cycle;for(const row of document.querySelectorAll('.message[data-timestamp],.member-join[data-timestamp]')){if(row._clockKey===clockKey)continue;const n=row.querySelector('time');if(n){n.textContent=date(row.dataset.timestamp,'time');n.title=date(row.dataset.timestamp);row._clockKey=clockKey;}}document.body.dataset.roomRail=String(unlocked&&p.room_rail);
    $('rail-mode')?.setAttribute('aria-pressed',document.body.dataset.roomRail);
    document.body.dataset.workspaceFocus=String(unlocked&&p.focus_mode);if(unlocked&&p.focus_mode){if($('voice-bar').parentElement!==$('conversation-panel'))$('conversation-panel').insertBefore($('voice-bar'),$('reply-draft'));}else window.OchatDiscord?.layout();document.body.dataset.density=p.density;const side=Math.max(216,Math.min(p.sidebar_width,360)),details=Math.max(260,Math.min(p.details_width,420));document.documentElement.style.setProperty('--workspace-sidebar',side+'px');document.documentElement.style.setProperty('--workspace-details',details+'px');restore.hidden=!unlocked||!p.focus_mode;focus.setAttribute('aria-pressed',String(p.focus_mode));const metrics=activeVoice();technical.hidden=!p.technical_status||!metrics?.voice;if(!technical.hidden)technical.textContent=(metrics.peers||[]).filter(x=>x.voice).map(peer=>`${peer.name}: ${settings.tor_enabled?'Tor / ':''}${peer.route==='direct'?'Direct':peer.route==='relay'?'Relay':'Route unknown'}${Number.isFinite(peer.latency_ms)?' · '+peer.latency_ms+' ms':''}`).join(' · ')||'Waiting for participants';toolbar();decorateFriends();}
  function sync(){if(syncQueued)return;syncQueued=true;queueMicrotask(()=>{syncQueued=false;if(!unlocked)return;if(selectedRoom&&selectedRoom!==lastSelected){lastSelected=selectedRoom;recentRooms=[selectedRoom,...recentRooms.filter(id=>id!==selectedRoom)].slice(0,20);}archiveNav.disabled=transferNav.disabled=quick.disabled=false;apply();archiveButton.textContent=conversationLayout.preferences?.[selectedRoom]?.archived?'Restore conversation':'Archive conversation';for(const n of document.querySelectorAll('.room-item,.conversation-tab-entry'))n.hidden=!!conversationLayout.preferences?.[n.dataset.key]?.archived;window.OchatShell?.updateTabs();});}
  function fill(){fillDraft();pause.value='keep';queueMicrotask(()=>{syncDensity();settingsBaseline=formValues(true);stamp.textContent='';});}
  function reset(){window.OchatSpelling?.reset();formatting.hidden=true;$('rich-text-toolbar')?.classList.remove('formatting-expanded');recentRooms=[];lastSelected=null;archiveNav.disabled=transferNav.disabled=quick.disabled=true;currentGeneration=-1;loadedTransfers=-1;transferRecords.clear();rates.clear();dockOrigins.clear();queue=Promise.resolve();settingsBaseline=null;settingsSearch.value='';searchResults.replaceChildren();for(const d of [palette,archives,calendar,audio,transfers])if(d.open)d.close();for(const n of [results,archiveList,transferList,calendarGrid])n.replaceChildren();technical.textContent='';document.body.dataset.workspaceFocus='false';document.body.dataset.roomRail='false';restore.hidden=true;}
  window.OchatProductivity={sync,notificationPause:()=>snooze.value==='keep'?null:until(snooze.value),reset,onEvent,declined,fill,openAudio,saveLayoutOptions:patch=>save(patch),read:()=>{const result=read();if(pause.value!=='keep')result.workspace.snoozed_until=until(pause.value);return result;},date,openPalette,openTransfers,dock,defaults};
  window.addEventListener('resize',sync);
  if($('language-select'))fields.language=$('language-select');
  fillDraft();archiveNav.disabled=transferNav.disabled=quick.disabled=!unlocked;apply();
})();
