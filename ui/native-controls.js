/* Presentation-only grouping; original controls, handlers and IDs stay intact. */
(() => {
 const settings=document.getElementById('settings-dialog');
 settings.classList.add('native-preferences');
 const title=settings.querySelector('h2');
 title.id='settings-title';settings.setAttribute('aria-labelledby',title.id);
 function group(title,children){const card=document.createElement('div');card.className='preference-group';const heading=document.createElement('h3');heading.textContent=title;card.append(heading,...children.filter(Boolean));return card;}
 function reorderAudio(){
  const panel=settings.querySelector('[data-settings-panel="audio"]'),original=[...panel.children],shortcuts=original.find(n=>n.tagName==='H3'&&n.textContent==='Keyboard shortcuts'),divider=original.find(n=>n.classList.contains('settings-divider'));
  const between=(first,last)=>original.slice(original.indexOf(first),original.indexOf(last));
  const node=id=>document.getElementById(id),inputLabel=panel.querySelector('label[for="input-device"]'),noise=node('noise-suppression').closest('label'),processing=panel.querySelector('.audio-processing-options');
  const devices=group('Devices and microphone test',[...between(inputLabel,noise),panel.querySelector('label[for="microphone-level"]'),node('microphone-level'),node('microphone-detection'),node('test-microphone'),node('stop-test'),node('test-description')]);devices.id='audio-device-preferences';
  const voice=group('Voice processing',[processing,noise,node('echo-cancellation').closest('label'),node('automatic-gain').closest('label')]);
  const transmission=group('Transmission',between(original[1],shortcuts));
  const advanced=document.createElement('details');advanced.className='audio-shortcuts preference-group';advanced.id='audio-shortcuts';const summary=document.createElement('summary');summary.textContent='Keyboard shortcuts';advanced.append(summary,...between(shortcuts,divider).filter(n=>n!==shortcuts));
  const groups=[devices,voice,transmission,advanced];
  // Keep future controls accessible even if the audio panel gains another section.
  for(const child of original)if(child!==original[0]&&child!==shortcuts&&child!==divider&&!groups.some(g=>g.contains(child)))advanced.append(child);
  panel.replaceChildren(...groups);
 }
 reorderAudio();
 const voiceMode=document.getElementById('voice-mode'),talkKey=document.getElementById('talk-key');
 const talkHint=talkKey.nextElementSibling;
 const openHint=document.createElement('p');
 openHint.className='field-hint';openHint.id='open-mic-hint';
 openHint.textContent='With an open microphone, mute yourself to stop transmitting. The shortcut is used only in push-to-talk mode.';
 talkHint.after(openHint);
 function syncTalkMode(){
  const open=voiceMode.value!=='ptt';
  talkKey.disabled=open;talkHint.hidden=open;openHint.hidden=!open;
 }
 voiceMode.addEventListener('change',syncTalkMode);
 syncTalkMode();
 if(/Mac/i.test(navigator.platform || '')){
  const hint=document.querySelector('#audio-shortcuts .field-hint');
  if(hint)hint.textContent='Record a key combination such as Command + Shift + M. Global shortcuts work outside Ochat when macOS allows them. Control, Option, Shift or Command alone are not supported as global shortcuts on macOS. Deafen mutes playback and your microphone; undeafening keeps the microphone muted.';
 }
 for(const panel of settings.querySelectorAll('[data-settings-panel]')){
  if(panel.dataset.settingsPanel==='audio')continue;
  const children=[...panel.children];let group=null;
  for(const child of children){
   if(child.classList.contains('settings-divider')){child.remove();group=null;continue;}
   if(child.tagName==='H3'||!group){group=document.createElement('div');group.className='preference-group';panel.append(group);}
   group.append(child);
  }
 }
 // Move existing controls so that recording, photo and verification handlers keep their state.
 const panelFor=id=>settings.querySelector('[data-settings-panel="'+id+'"]');
 const tabFor=id=>settings.querySelector('[data-settings-tab="'+id+'"]');
 const content=settings.querySelector('.settings-content'),nav=settings.querySelector('.settings-nav');
 const chooser=document.getElementById('settings-section');
 function addSection(id,label,...controls){
  const tab=document.createElement('button');tab.type='button';tab.textContent=label;tab.dataset.settingsTab=id;
  const panel=document.createElement('section');panel.dataset.settingsPanel=id;panel.hidden=true;
  nav.append(tab);content.append(panel);panel.append(...controls);
 }
 addSection('profile','Profile',settings.querySelector('.bio-editor').closest('.preference-group'));
 const general=settings.querySelector('.keyboard-shortcuts'),audio=document.getElementById('audio-shortcuts');
 general.classList.add('preference-group');general.open=true;
 general.querySelector('summary').textContent='Navigation and messages';
 audio.querySelector('summary').textContent='Voice shortcuts';
 for(const [key,record,clear]of [
  ['microphone','Record microphone shortcut','Clear microphone shortcut'],
  ['deafen','Record deafen shortcut','Clear deafen shortcut']
 ]){
  document.getElementById(key+'-shortcut').setAttribute('aria-label',record);
  document.getElementById('clear-'+key+'-shortcut').setAttribute('aria-label',clear);
 }
 addSection('shortcuts','Shortcuts',general,audio);
 const privacy=panelFor('privacy');
 for(const id of ['link-previews','read-receipts'])privacy.append(document.getElementById(id).closest('.preference-group'));
 privacy.append(document.getElementById('privacy-help').content);
 const order=['profile','appearance','audio','notifications','privacy','shortcuts','workspace','storage','account'];
 function refreshSections(){
  const selected=chooser.value||'appearance';
  chooser.replaceChildren();
  for(const id of order){
   const tab=tabFor(id),panel=panelFor(id);
   if(!tab||!panel)continue;
   tab.id='settings-tab-'+id;panel.id='settings-panel-'+id;
   if(window.OchatAndroid?.desktopSections.has(id)){tab.hidden=true;continue;}
   tab.setAttribute('aria-controls',panel.id);panel.setAttribute('aria-labelledby',tab.id);
   tab.onclick=()=>select(id);
   tab.setAttribute('aria-current',String(id===selected));
   nav.append(tab);content.append(panel);
   const option=document.createElement('option');option.value=id;option.textContent=tab.textContent;chooser.append(option);
  }
  chooser.value=selected;
 }
 function select(id){
  if(!order.includes(id)||!tabFor(id)||tabFor(id).hidden)id='appearance';
  if(id!=='audio'&&!panelFor('audio').hidden)stopSettingsMicrophoneTest();
  for(const tab of nav.querySelectorAll('[data-settings-tab]')){
   const active=tab.dataset.settingsTab===id;
   tab.classList.toggle('selected',active);
   tab.setAttribute('aria-current',String(active));
   panelFor(tab.dataset.settingsTab).hidden=!active;
  }
  chooser.value=id;
  if(id==='audio')syncTalkMode();
  content.scrollTop=0;
  window.OchatPreferences?.sync();
  if(id==='storage'&&settings.open)window.OchatStorage?.show();
  window.OchatWorkspace?.showPrivacy?.(id==='privacy'&&settings.open);
 }
 chooser.onchange=()=>select(chooser.value);
 refreshSections();
 window.OchatSettings={open:id=>openSettings(id).catch(toast),select,refreshSections};
 for(const id of ['room-actions-dialog','room-notifications-dialog','channel-editor-dialog'])document.getElementById(id)?.classList.add('native-preferences');
 const manage=document.getElementById('room-management');if(manage){manage.classList.add('native-preferences');manage.setAttribute('aria-label','Room roles and invitations');}
})();
