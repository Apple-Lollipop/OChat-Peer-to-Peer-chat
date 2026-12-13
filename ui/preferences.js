/* Final settings layout. Keep the existing controls as the single source of
   values for drafts, live previews, keyboard shortcuts and persistence. */
(() => {
  const $ = id => document.getElementById(id);
  const dialog = $('settings-dialog');
  const panel = id => $('settings-panel-' + id);
  const make = (tag, cls, label) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (label) node.textContent = label;
    return node;
  };
  const button = (cls, label) => {
    const node = make('button', cls);
    node.type = 'button';
    node.setAttribute('aria-label', label);
    node.title = label;
    return node;
  };
  // Local line icons remain legible under custom accent and forced colors.
  const paths = {
    close:'M6 6l12 12M6 18 18 6',
    check:'M5 12l4 4 10-10',
    search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
    system:'M4 4h16a2 2 0 0 1 2 2v10H2V6a2 2 0 0 1 2-2ZM12 16v4m-4 0h8',
    light:'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
    dark:'M20.8 14.3A9 9 0 0 1 9.7 3.2a9 9 0 1 0 11.1 11.1Z',
    reset:'M3 11a9 9 0 1 1 2.8 8M3 5v6h6',
    copy:'M9 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM16 5V4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2',
    mic:'M9 5a3 3 0 1 1 6 0v7a3 3 0 0 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3',
    photo:'M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    download:'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5',
    key:'M21 8a6 6 0 1 1-12 0 6 6 0 1 1 12 0ZM11 12 3 20v1h4v-3h3v-3h2M16 7h.5',
    lock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
    bell:'M5 11a7 7 0 0 1 14 0v4l2 2H3l2-2ZM10 21h4',
    smile:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9 10h.1m5.9 0h.1M8.5 14a4 4 0 0 0 7 0'
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns,'svg'), path = document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.classList.add('pref-icon');
    path.setAttribute('d',paths[name]);
    svg.append(path);
    return svg;
  }
  const heading = make('header','settings-current');
  const title = make('h2','settings-current-title');
  const close = button('pref-close','Close settings');
  close.append(icon('close'));
  close.onclick = () => $('settings-cancel').click();
  heading.append(title,close);
  dialog.querySelector('.settings-heading').after(heading);
  $('settings-title').tabIndex=-1;
  $('settings-title').autofocus=true;
  $('settings-search').before(icon('search'));
  $('settings-search').placeholder='Search';
  const sectionName = () => {
    const current = dialog.querySelector('.settings-nav [aria-current="true"]');
    const label=current?.textContent || '';
    if(title.textContent!==label)title.textContent=label;
  };
  dialog.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='f'&&!event.altKey){
      event.preventDefault();
      event.stopPropagation();
      $('settings-search').focus();
      $('settings-search').select();
    }
    if(event.target.matches('[data-settings-tab]')&&['ArrowUp','ArrowDown','Home','End'].includes(event.key)){
      navigate(event,[...dialog.querySelectorAll('[data-settings-tab]')]);
    }
  });
  window.addEventListener('ochat-language',sectionName);
  for (const [id,name] of Object.entries({
    'settings-save':'check','check-for-updates':'reset','test-microphone':'mic',
    'test-notification':'bell','copy-identity':'copy','export-backup':'download',
    'change-password-button':'lock','reveal-key-button':'key','choose-profile-photo':'photo',
    'bio-emoji-button':'smile','my-emojis-button':'smile','refresh-devices':'reset'
  })) $(id).prepend(icon(name));
  for (const reset of dialog.querySelectorAll('[data-settings-panel] > button.secondary')) {
    reset.classList.add('pref-reset');
    reset.prepend(icon('reset'));
  }

  function pair(id, cls='pref-row') {
    const input = $(id), label = dialog.querySelector('label[for="'+id+'"]');
    const row = make('div',cls);
    label.before(row);
    row.append(label,input);
    const output=label.querySelector('output');
    if(output)row.append(output);
    return row;
  }
  const appearance = panel('appearance').querySelector('.preference-group');
  const theme = $('theme-choice'), themeLabel=theme.previousElementSibling;
  const themeHint = theme.nextElementSibling;
  const accent = $('accent-color'), accentControls=accent.parentElement;
  const accentLabel=accentControls.previousElementSibling, accentHint=$('accent-error').nextElementSibling;
  const preview=appearance.querySelector('.settings-preview');
  const language=pair('language-select');
  // The detailed settings remain searchable even when collapsed.
  const canvas = appearance.querySelector('.personalization-fields');
  const more = make('details','pref-more');
  const typography = make('section','pref-typography');
  typography.append(make('h3',null,'Message display'));
  for(const id of ['message-font-size','message-spacing','chat-image-size'])
    typography.append($(id).closest('label'));
  more.append(make('summary',null,'Window and background'),canvas);
  for(const [index,line] of [...preview.children].entries()){
    const item = make('div','pref-sample');
    const name=make('strong',null,index?'Noah':'Maya');
    name.setAttribute('translate','no');
    const content=make('div');
    content.append(name,line);
    item.append(make('b',null,index?'N':'M'),content);
    preview.append(item);
  }
  typography.append(preview);
  const themeGrid=make('div','pref-themes');
  themeGrid.setAttribute('role','radiogroup');
  themeGrid.setAttribute('aria-labelledby','pref-theme-label');
  const themeTitle=make('h3',null,themeLabel.textContent);
  themeTitle.id='pref-theme-label';
  themeLabel.replaceWith(themeTitle);
  theme.hidden=true;
  themeHint.classList.add('visually-hidden');
  themeHint.id='pref-theme-hint';
  // Static miniatures use the actual navigation and conversation proportions.
  function miniature(mode) {
    const frame=make('span','pref-mini mini-'+mode);
    frame.setAttribute('aria-hidden','true');
    const rail=make('span','mini-rail');
    rail.append(make('i'),make('i'),make('i'),make('i'));
    const body=make('span','mini-thread');
    body.append(make('i'),make('i'),make('i'));
    frame.append(rail,body);
    return frame;
  }
  for(const option of theme.options){
    const choice=make('button','pref-theme');
    choice.type='button';
    choice.dataset.themeValue=option.value;
    choice.setAttribute('role','radio');
    const scene=make('span','pref-scene');
    if(option.value==='system'){
      scene.append(miniature('light'),miniature('dark'));
      choice.setAttribute('aria-describedby',themeHint.id);
    }else scene.append(miniature(option.value));
    const label=make('span','pref-theme-name');
    label.append(icon(option.value),make('span',null,option.textContent));
    const mark=make('span','pref-selected');
    mark.append(icon('check'));
    choice.append(scene,label,mark);
    choice.onclick=()=>{
      theme.value=option.value;
      theme.dispatchEvent(new Event('change',{bubbles:true}));
    };
    themeGrid.append(choice);
  }
  function navigate(event,items) {
    const current=items.indexOf(event.target);
    if(current<0)return;
    const n=items.length;
    const next={ArrowLeft:(current+n-1)%n,ArrowRight:(current+1)%n,
      ArrowUp:(current+n-1)%n,ArrowDown:(current+1)%n,Home:0,End:n-1}[event.key];
    if(next===undefined)return;
    event.preventDefault();
    event.stopPropagation();
    items[next].focus();
    items[next].click();
  }
  themeGrid.onkeydown=e=>navigate(e,[...themeGrid.children]);
  const palette=make('div','pref-palette');
  palette.setAttribute('role','group');
  palette.setAttribute('aria-label','Color presets');
  for(const [name,value] of Object.entries({
    Blue:'#007AFF',Indigo:'#5865F2',Violet:'#9358DE',Pink:'#D74395',
    Coral:'#EA5057',Amber:'#DA8616',Green:'#219B65',Teal:'#0B9EA6'
  })){
    const swatch=button('pref-swatch',name);
    swatch.dataset.color=value;
    swatch.style.setProperty('--swatch',value);
    swatch.append(icon('check'));
    swatch.onclick=()=>{
      $('accent-hex').value=value;
      $('accent-hex').dispatchEvent(new Event('input',{bubbles:true}));
    };
    palette.append(swatch);
  }
  palette.onkeydown=e=>navigate(e,[...palette.children]);
  const colorSection=make('div','pref-colors');
  accentControls.prepend(palette);
  colorSection.append(accentLabel,accentControls,$('accent-error'));
  accentHint.classList.add('visually-hidden');
  appearance.replaceChildren(themeTitle,themeGrid,theme,themeHint,colorSection,accentHint,language,typography,more);

  // Horizontal label / control pairs and separate units for sliders.
  for(const id of ['input-device','output-device','noise-profile','voice-mode','talk-key',
    'notification-scope','voice-threshold'])pair(id);
  for(const id of ['input-volume','output-volume','sound-volume'])pair(id,'pref-row pref-slider');
  for(const [id,unit] of [['gradient-angle','°'],['window-opacity','%']]){
    const input=$(id), box=make('div','custom-color-row'), value=make('output');
    value.setAttribute('for',id);
    input.before(box);box.append(input,value);
    value.id=id+'-reading';
    value.dataset.unit=unit;
  }
  const audio=$('audio-device-preferences');
  const test=make('section','pref-test');
  const meter=pair('microphone-level','pref-meter');
  const testButtons=make('div','pref-test-buttons');
  testButtons.append($('test-microphone'),$('stop-test'));
  test.append(meter,$('microphone-detection'),testButtons,$('test-description'));
  audio.append(test);
  const quiet=$('workspace-quiet_enabled').closest('fieldset');
  quiet.classList.add('pref-quiet');
  const times=make('div','pref-times');
  quiet.querySelector('.quiet-days').before(times);
  times.append($('workspace-quiet_start').parentElement,$('workspace-quiet_end').parentElement);
  const workspace=panel('workspace');
  workspace.querySelector('h3').textContent='Interface';
  const regional=make('section','pref-regional');
  regional.append(make('h3',null,'Region and time'));
  for(const key of ['date_format','hour_cycle','first_weekday'])
    regional.append($('workspace-'+key).parentElement);
  const reset=workspace.querySelector('.pref-reset');
  reset.before(regional);
  const pause=$('global-snooze').parentElement;
  reset.before(pause);
  const account=panel('account');
  account.prepend($('update-settings'));
  const identity=make('div','pref-identity');
  $('identity-value').before(identity);
  identity.append($('identity-value'),$('copy-identity'));
  const security=$('reveal-key-button').parentElement;
  security.prepend(make('h3',null,'Account security'));
  const recovery=make('div','pref-recovery');
  security.querySelector('h3').after(recovery);
  recovery.append($('reveal-key-button'),$('export-backup'));
  account.append($('discord-webhook-settings'));
  const credit=security.querySelector('.emoji-credit');
  if(credit)account.append(credit);
  // One live profile preview doubles as the photo viewer.
  const photo=$('profile-photo-preview');
  const controls=photo.parentElement, photoHint=controls.nextElementSibling;
  const bioPreview=panel('profile').querySelector('.bio-preview');
  $('bio-preview-avatar').after(photo);
  bioPreview.after(controls,photoHint);

  function sync(){
    sectionName();
    for(const choice of themeGrid.children) {
      const active=choice.dataset.themeValue===theme.value;
      choice.setAttribute('aria-checked',String(active));
      choice.tabIndex=active?0:-1;
    }
    const selected=$('accent-hex').value.toUpperCase();
    for(const swatch of palette.children)
      swatch.setAttribute('aria-pressed',String(swatch.dataset.color===selected));
    for(const slider of dialog.querySelectorAll('input[type=range]')){
      const min=Number(slider.min||0),max=Number(slider.max||100);
      slider.style.setProperty('--fill',100*(Number(slider.value)-min)/(max-min)+'%');
      const reading=$(slider.id+'-reading');
      if(reading)reading.textContent=slider.value+reading.dataset.unit;
    }
  }
  dialog.addEventListener('input',sync);
  dialog.addEventListener('change',sync);
  dialog.addEventListener('click',e=>{
    if(e.target.closest('#accent-reset'))$('accent-hex').dispatchEvent(new Event('input',{bubbles:true}));
    else if(e.target.closest('.pref-reset'))sync();
  });
  window.OchatPreferences={sync};
  sync();
})();
