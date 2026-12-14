/* Presentation and local filters for saved activity. Queries never leave the dialog. */
(() => {
  const $=id=>document.getElementById(id);
  const dialog=$('activity-dialog'),query=$('activity-query'),newOnly=$('activity-new-only');
  const filters=[...dialog.querySelectorAll('[data-activity-filter]')];
  const content=dialog.querySelector('.activity-body'),empty=$('activity-empty');
  const feedback=$('activity-feedback'),retry=feedback.querySelector('button');
  const t=value=>window.OchatI18n?.t(value) ?? value;
  const fold=window.OchatCommunity.fold;
  const review=$('review-activity'),scope=document.createElement('p');
  scope.id='activity-scope';scope.hidden=true;review.closest('.activity-heading').after(scope);
  review.setAttribute('aria-describedby',scope.id);
  const paths={
    mention:'M15.5 9v5a2.5 2.5 0 0 0 5 0v-2a8.5 8.5 0 1 0-5.3 7.9 M15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 0 0 7 0',
    reply:'M10 5 3 12l7 7v-4c5.5 0 8.5.8 11 4-1-6-4-10-11-10z',
    request:'M14 8a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0M2 21c.1-4 3-6 7.5-6s7.5 2 7.5 6M19 8v6m-3-3h6',
    call:'M4 4h5M4 4v5m0-5 8 8 8-8M3 20l-1-3q10-8 20 0l-1 3-5-1v-3q-4-1.6-8 0v3z'
  };
  function icon(kind){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.classList.add('activity-type-icon');
    path.setAttribute('d',paths[kind]);svg.append(path);return svg;
  }
  function select(kind){
    for(const button of filters)button.setAttribute('aria-pressed',String(button.dataset.activityFilter===kind));
  }
  function reset(){
    query.value='';$('activity-clear').hidden=true;
    newOnly.setAttribute('aria-pressed','false');select('all');
    content.scrollTop=0;feedback.hidden=true;
    $('activity-status').textContent='';$('activity-count').textContent='';$('activity-count').hidden=true;
  }
  function update(){
    if(!unlocked || !dialog.open)return;
    renderActivity();content.scrollTop=0;
  }
  function view(items,{count,loaded,error}){
    const filter=filters.find(button=>button.getAttribute('aria-pressed')==='true').dataset.activityFilter;
    const pending=newOnly.getAttribute('aria-pressed')==='true';
    const terms=fold(query.value.trim()).split(/\s+/).filter(Boolean);
    const shown=items.filter(item=>{
      if(filter!=='all' && item.kind!==filter || pending && !item.unseen)return false;
      if(!terms.length)return true;
      const source=fold([item.name,item.label,item.context,item.text].join(' '));
      return terms.every(term=>source.includes(term));
    });
    const today=new Date(),yesterday=new Date(today);
    today.setHours(0,0,0,0);yesterday.setHours(0,0,0,0);yesterday.setDate(yesterday.getDate()-1);
    let previous;
    for(const item of shown){
      const timestamp=item.entry?.timestamp;
      const group=item.kind==='request'?'Pending requests':timestamp>=today?'Today':timestamp>=yesterday?'Yesterday':'Earlier';
      if(previous!==group)item.group=t(group);
      previous=group;
      if(timestamp){
        const format=window.OchatProductivity?.date;
        item.date=format?.(timestamp) || new Date(timestamp).toLocaleString();
        item.time=format?.(timestamp,group==='Earlier'?'day':'time') || item.date;
      }
    }
    $('activity-count').textContent=String(count);$('activity-count').hidden=!count;
    $('activity-clear').hidden=!query.value;
    const active=filter!=='all' || pending || terms.length;
    const unread=items.filter(item=>item.kind!=='request'&&item.unseen).length;
    const hiddenUnread=unread-shown.filter(item=>item.kind!=='request'&&item.unseen).length;
    const statement=document.documentElement.lang==='fr'
      ?`${unread} élément${unread===1?'':'s'} à marquer comme lu${unread===1?'':'s'} dans toute l’activité. Les demandes restent en attente.`
      :`${unread} item${unread===1?'':'s'} across all activity will be marked as read. Requests stay pending.`;
    scope.hidden=!hiddenUnread;
    if(scope.textContent!==statement)scope.textContent=statement;
    if(review.title!==statement)review.title=statement;
    const loading=!loaded && !error;
    feedback.hidden=!error;
    retry.hidden=!error;
    if(error)feedback.querySelector('span').textContent=t(error==='review'?'Could not mark activity as read.':'Could not refresh activity.');
    empty.hidden=shown.length>0 || !!error;
    if(!empty.hidden){
      const title=loading?'Loading activity…':terms.length?'No matching activity':pending?'You are all caught up.':{
        all:'No activity yet',call:'No missed calls',mention:'No mentions yet',reply:'No replies yet',request:'No pending requests'
      }[filter];
      empty.dataset.mode=loading?'loading':terms.length?'search':pending?'reviewed':'empty';
      empty.querySelector('h3').textContent=t(title);
      const hint=empty.querySelector('p');hint.hidden=loading;
      hint.textContent=t(terms.length?'Try another name, conversation or message.':active?
        'Clear the filters to see all activity.':'Mentions, replies, friend requests and missed calls saved on this device.');
      $('activity-reset').hidden=loading || !active;
    }
    const summary=shown.length?t('Activity results')+' '+shown.length:empty.hidden?'':empty.querySelector('h3').textContent;
    if($('activity-status').textContent!==summary)$('activity-status').textContent=summary;
    return shown;
  }
  function reviewed(success){
    if(!dialog.open)return;
    if(success)$('activity-status').textContent=t('Activity marked as read. Friend requests stay pending.');
    if(document.activeElement===document.body || document.activeElement===dialog)query.focus({preventScroll:true});
  }
  function clearSearch(){query.value='';update();query.focus();}
  query.addEventListener('input',update);
  $('activity-clear').onclick=clearSearch;
  $('activity-reset').onclick=()=>{reset();update();query.focus();};
  newOnly.onclick=()=>{newOnly.setAttribute('aria-pressed',String(newOnly.getAttribute('aria-pressed')!=='true'));update();};
  for(const button of filters)button.onclick=()=>{select(button.dataset.activityFilter);update();};
  retry.onclick=async()=>{
    retry.disabled=true;
    try{
      if(activityError==='review')await $('review-activity').onclick();
      else await refreshActivity();
    }finally{
      retry.disabled=false;
      if(dialog.open)(feedback.hidden?query:retry).focus();
    }
  };
  dialog.addEventListener('keydown',event=>{
    if(event.isComposing || event.altKey)return;
    const {key,target}=event;
    if(event.ctrlKey || event.metaKey){
      if(key.toLowerCase()==='f'){event.preventDefault();query.focus();query.select();}
      return;
    }
    if(key==='Escape'){
      event.preventDefault();
      if(target===query && query.value)clearSearch();
      else dialog.close();
      return;
    }
    const filterIndex=filters.indexOf(target);
    if(filterIndex!==-1 && ['Home','End','ArrowLeft','ArrowRight'].includes(key)){
      const next=key==='Home'?0:key==='End'?filters.length-1:(filterIndex+(key==='ArrowLeft'?-1:1)+filters.length)%filters.length;
      event.preventDefault();filters[next].focus();filters[next].click();return;
    }
    const rows=[...$('activity-results').querySelectorAll('button')];
    if(!rows.length)return;
    if(target===query && key==='Enter'){event.preventDefault();rows[0].click();return;}
    const index=rows.indexOf(target);
    if((target===query || filterIndex!==-1) && key==='ArrowDown'){event.preventDefault();rows[0].focus();return;}
    if(index<0 || !['ArrowUp','ArrowDown','Home','End'].includes(key))return;
    event.preventDefault();
    const next=key==='Home'?0:key==='End'?rows.length-1:index+(key==='ArrowDown'?1:-1);
    (next<0?query:rows[Math.min(next,rows.length-1)]).focus();
  });
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    // On resize the launcher may have moved into a closed navigation drawer.
    if(dialogReturnFocus.has(dialog.id))dialogReturnFocus.set(dialog.id,innerWidth<900?$('navigation-toggle'):$('activity-button'));
    reset();
  },true);
  window.addEventListener('ochat-language',update);
  window.OchatActivity={view,reset,reviewed,icon};
})();
