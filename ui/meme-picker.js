/* Public media search; images are sent over encrypted P2P, never as draft links. */
(() => {
 const mobile=!!window.OchatMobile;
 let api,dialog,button,query,grid,status,origin,page=1,sequence=0,timer,mode='latest',favorites=[],savedImages=[];
 const $=id=>document.getElementById(id),cache=new Map();let cacheBytes=0;
 const node=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls||'';if(text!==undefined)n.textContent=text;return n;};
 const control=(text,fn,cls='secondary')=>{const n=node('button',cls,text);n.type='button';n.onclick=fn;return n;};
 const valid=g=>api.context().unlocked&&api.context().generation===g;
 const tr=(en,fr)=>document.documentElement.lang==='fr'?fr:en;
 let preview=null,photo,picking=null;
 function destination(){
  const c=api.context();
  if(!c.unlocked||!c.room||button.disabled)return null;
  return {generation:c.generation,destination:$('room-title').title||$('room-title').textContent,
   room:c.room,channel:c.channel,replyTo:c.replyTo||null};
 }
 function atDestination(){
  const c=api.context();
  return origin&&valid(origin.generation)&&origin.room===c.room&&origin.channel===c.channel
   &&(preview?.sending||(origin.replyTo?.id===c.replyTo?.id&&origin.replyTo?.peer===c.replyTo?.peer));
 }
 function closePreview(restore=true){
  if(!preview)return;
  const {panel,item,image}=preview;preview=null;
  image.onload=image.onerror=null;image.removeAttribute('src');panel.remove();
  delete dialog.dataset.preview;
  if(restore&&dialog.open&&item?.isConnected)item.focus({preventScroll:true});
 }
 async function openPreview(media,item,request){
  if(preview||!dialog.open||request!==sequence)return;
  if(!atDestination()){dialog.close();return;}
  const target=origin;
  const panel=node('section','meme-preview');panel.tabIndex=-1;
  const heading=node('h3','',tr('Preview','Aperçu'));heading.id='meme-preview-heading';
  panel.setAttribute('aria-labelledby',heading.id);
  const description=node('p','meme-destination');
  const room=node('strong','',target.destination);room.setAttribute('translate','no');
  description.append(tr('Send to ','Envoyer dans '),room);
  if(target.replyTo)description.append(tr(' · Reply',' · Réponse'));
  const image=node('img');image.alt=media.file?media.file.name:media.slug.replaceAll('-',' ');image.hidden=true;
  const note=node('p','meme-preview-note',tr('Loading preview…','Chargement de l’aperçu…'));note.setAttribute('role','status');
  const actions=node('div','dialog-actions');
  const back=control(media.file?tr('Cancel','Annuler'):tr('Back','Retour'),()=>media.file?dialog.close():closePreview());back.id='meme-back';
  const send=control(tr('Send','Envoyer'),event=>{if(!(event.detail>1))submit();},'primary');send.id='meme-send';send.disabled=true;
  actions.append(back,send);panel.append(heading,description,image,note,actions);
  const state={panel,item,image,sending:false};preview=state;
  const live=()=>preview===state&&request===sequence&&dialog.open&&origin===target&&valid(target.generation);
  async function submit(){
   if(!live()||send.disabled||state.sending)return;
   if(!atDestination()){dialog.close();return;}
   state.sending=true;send.disabled=back.disabled=true;note.textContent=tr('Sending image…','Envoi de l’image…');
   const args={room:target.room,channel:target.channel,replyTo:target.replyTo};
   try{
    if(media.file)await api.invoke('send_clipboard_image',{...args,data:image.src.split(',')[1]});
    else await api.invoke(media.saved?'send_saved_image':'send_risibank_image',media.saved?{...args,hash:media.hash}:{...args,url:media.cache_url});
    if(live()){
     dialog.close();if(!mobile)$('message').focus({preventScroll:true});api.toast(tr('Image sent.','Image envoyée.'),'success');
    }
   }catch(error){
    if(live()){
     const message=String(error?.message||error);
     note.textContent=message==='Image quota reached. Increase the limit in Settings > Storage.'
       ?window.OchatI18n?.t(message)??message
       :tr('Could not send this image. Try again.','Envoi impossible. Réessayez.');
     state.sending=false;send.disabled=back.disabled=false;send.focus();
    }
   }
  }
  panel.onkeydown=event=>{
   if(event.key==='Enter'&&(event.target===panel||event.target===send)){
    event.preventDefault();if(!event.repeat&&!event.isComposing)submit();
   }
  };
  dialog.dataset.preview='true';dialog.append(panel);panel.focus({preventScroll:true});
  const fail=()=>{
   if(!live())return;
   note.textContent=tr('Preview unavailable. Go back and try again.','Aperçu indisponible. Revenez en arrière et réessayez.');
   image.hidden=true;send.disabled=true;back.focus();
  };
  image.onload=()=>{
   if(!live())return;
   image.hidden=false;note.setAttribute('translate','no');note.textContent=image.alt;send.disabled=false;
  };
  image.onerror=fail;
  try{
   const data=media.file?await readPhoto(media.file):
    await api.invoke(media.saved?'saved_image':'risibank_image',media.saved?{hash:media.hash,thumbnail:false}:{url:media.cache_url,animated:true});
   if(!live())return;
   if(!atDestination()){dialog.close();return;}
   if(typeof data!=='string'||!data.startsWith('data:image/')){fail();return;}
   image.src=data;
  }catch{fail();}
 }
 async function load(){
  if(!dialog.open||!api.context().unlocked)return;
  const request=++sequence,generation=api.context().generation,text=query.value.trim();grid.replaceChildren();grid.setAttribute('aria-busy','true');status.textContent='Loading…';$('risibank-next').disabled=$('risibank-previous').disabled=true;
  try{
   const library=await api.invoke('media_library');if(!valid(generation)||request!==sequence||!dialog.open)return;window.OchatPersonalization?.setLibrary(library);favorites=library?.favorites||[];savedImages=library?.saved_images||[];
   let result;
   if(mode==='favorites'){
    // Keep thumbnail requests bounded even when the local library has years of images.
    const perPage=30,term=text.toLowerCase();
    const matches=[...savedImages.map(image=>({...image,id:image.hash,slug:image.name,saved:true})),...favorites]
      .filter(media=>media.slug.toLowerCase().includes(term));
    page=Math.min(page,Math.max(1,Math.ceil(matches.length/perPage)));
    result={medias:matches.slice((page-1)*perPage,page*perPage),has_more:page*perPage<matches.length};
   }else result=await api.invoke('risibank_browse',{query:text,page});
   if(!valid(generation)||request!==sequence||!dialog.open)return;
   const medias=result.medias||[],label=mode==='favorites'?'Favorites':text?'Search results':'Latest memes';grid.setAttribute('aria-busy','false');status.textContent=medias.length?(window.OchatI18n?.t(label) || label)+' · '+medias.length+(medias.length===1?' image':' images'):mode==='favorites'?'No favorites yet. Save a meme with its star.':'No matching memes.';
   $('risibank-next').disabled=!result.has_more;$('risibank-previous').disabled=page<=1;
   grid.scrollTop=0;
   const queue=[];
   for(const media of medias){
    const tile=node('div','meme-tile'),kind=node('span','meme-kind',/\.gif(?:[?#]|$)/i.test(media.cache_url||'')?'GIF':'Photo');tile.append(kind);
    const item=control('',()=>openPreview(media,item,request),'risibank-item');
    item.setAttribute('aria-label',tr('Preview ','Aperçu de ')+media.slug.replaceAll('-',' '));
    const image=node('img');image.alt=media.slug.replaceAll('-',' ');image.loading='lazy';image.decoding='async';const loader=node('span','meme-loading','Loading preview');loader.setAttribute('role','status');item.classList.add('is-loading');item.setAttribute('aria-busy','true');
    function settlePreview(failed=false){loader.remove();item.classList.remove('is-loading');item.setAttribute('aria-busy','false');if(failed){image.hidden=true;const unavailable=node('span','meme-unavailable','Preview unavailable');item.prepend(unavailable);item.title=tr('Preview unavailable. Select to retry.','Aperçu indisponible. Sélectionnez pour réessayer.');}}
    let animated=false;
    const animate=async()=>{if(animated||!dialog.open||!valid(generation))return;if(kind.textContent!=='GIF'&&!media.saved)return;animated=true;try{const data=await api.invoke(media.saved?'saved_image':'risibank_image',media.saved?{hash:media.hash,thumbnail:false}:{url:media.cache_url,animated:true});if(valid(generation)&&request===sequence&&dialog.open&&/^data:image\/gif;/.test(data)){kind.textContent='GIF';image.src=data;}}catch{animated=false;}};
    // On touch, fetch the full animation only when opening the preview.
    if(!mobile){item.addEventListener('pointerenter',animate);item.addEventListener('focus',animate);}
    image.onload=()=>settlePreview();image.onerror=()=>settlePreview(true);item.append(image,loader,node('span','meme-caption',image.alt));
    const star=control('☆',async()=>{const active=media.saved?false:!favorites.some(m=>m.id===media.id);star.disabled=true;try{const library=await api.invoke(media.saved?'favorite_chat_image':'favorite_risibank',media.saved?{room:origin.room,channel:origin.channel,hash:media.hash,active:false}:{media,active});if(!valid(generation)||request!==sequence)return;favorites=library.favorites||[];savedImages=library.saved_images||[];window.OchatPersonalization?.setLibrary(library);paint();if(mode==='favorites'&&!active)load();}catch(error){if(valid(generation))api.toast(error);}finally{if(valid(generation))star.disabled=false;}},'meme-favorite');
    function paint(){const active=media.saved?savedImages.some(m=>m.hash===media.hash):favorites.some(m=>m.id===media.id);star.textContent=active?'★':'☆';star.setAttribute('aria-pressed',String(active));star.setAttribute('aria-label',active?'Remove from favorites':'Save to favorites');}paint();tile.append(item,star);grid.append(tile);
    queue.push(async()=>{if(!valid(generation)||request!==sequence)return;try{const key=media.saved?'saved:'+media.hash:media.cache_url;let data=cache.get(key);if(!data){data=await api.invoke(media.saved?'saved_image':'risibank_image',media.saved?{hash:media.hash,thumbnail:true}:{url:media.cache_url});if(!valid(generation)||request!==sequence)return;if(typeof data!=='string'||!data.startsWith('data:image/'))throw Error('Invalid preview');while(cacheBytes+data.length>16*1024*1024&&cache.size){const key=cache.keys().next().value;cacheBytes-=cache.get(key).length;cache.delete(key);}cache.set(key,data);cacheBytes+=data.length;}if(valid(generation)&&request===sequence){image.src=data;if(/^data:image\/gif;/.test(data))kind.textContent='GIF';}}catch{if(valid(generation)&&request===sequence)settlePreview(true);}});
   }
   let index=0;await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{while(index<queue.length)await queue[index++]();}));
  }catch(error){if(valid(generation)&&request===sequence){grid.setAttribute('aria-busy','false');status.textContent=String(error);}}
 }
 // A user-selected image never goes through the public search service. Reuse
 // the preview, destination and confirmation checks before sending any bytes.
 function readPhoto(file){
  return new Promise((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>resolve(reader.result);
   reader.onerror=reader.onabort=reject;
   reader.readAsDataURL(file);
  });
 }
 function addPhotoPicker(){
  photo=node('input');photo.id='photo-button';photo.type='file';photo.hidden=true;photo.disabled=true;
  photo.accept='image/jpeg,image/png,image/webp,image/gif';
  photo.onclick=()=>{picking=destination();};
  photo.oncancel=()=>{picking=null;};
  photo.onchange=()=>{
   const file=photo.files?.[0],target=picking;
   picking=null;photo.value='';
   if(!file||!target||dialog.open||document.querySelector('dialog:modal')||!valid(target.generation))return;
   if(file.size>8*1024*1024||!photo.accept.split(',').includes(file.type)){
    api.toast(tr('Choose a JPEG, PNG, GIF or WebP up to 8 MiB, or send a file.','Choisissez une image JPEG, PNG, GIF ou WebP de 8 Mio maximum ou envoyez un fichier.'));
    return;
   }
   closePreview(false);origin=target;
   if(!atDestination()){origin=null;return;}
   api.show(dialog.id);
   openPreview({file},null,++sequence);
  };
  document.body.append(photo);
 }
 function init(callbacks){
  api=callbacks;
  button=control('GIF',()=>{
   if(dialog.open){dialog.close();return;}
   window.OchatEmojiPopover?.close(false);
   closePreview(false);origin=destination();if(!origin)return;
   mode='latest';query.value='';page=1;selectTab();
   query.title=tr('Select an image to preview before sending. Previews contact Risibank. Favorites stay encrypted on this device.','Sélectionnez une image pour la prévisualiser avant l’envoi. Les aperçus contactent Risibank. Les favoris restent chiffrés sur cet appareil.');
   if(mobile){api.show(dialog.id);place();}
   else{dialog.show();place();query.focus();}
   button.setAttribute('aria-expanded','true');load();
  },'icon-button gif-button');button.id='gif-button';button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','risibank-dialog');button.title='GIFs and memes';button.setAttribute('aria-label',button.title);button.disabled=true;$('emoji-button').after(button);
  if(mobile)addPhotoPicker();
  dialog=node('dialog','risibank-dialog');dialog.id='risibank-dialog';dialog.setAttribute('aria-labelledby','risibank-title');const header=node('div','panel-heading'),title=node('h2','','GIFs & memes');title.id='risibank-title';header.append(title,control('×',()=>dialog.close(),'icon-button'));header.lastChild.setAttribute('aria-label','Close GIF picker');
  const tabs=node('div','meme-tabs');tabs.setAttribute('role','tablist');
  function selectTab(){
    query.placeholder=mode==='favorites'?tr('Search favorites','Rechercher dans les favoris'):tr('Search Risibank','Rechercher sur Risibank');
    for(const tab of tabs.children){
      const selected=tab.dataset.memeMode===mode;
      tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
    }
  }
  for(const [key,text]of [['latest','Risibank'],['favorites','Favorites']]){
    const tab=control(text,()=>{clearTimeout(timer);mode=key;page=1;selectTab();load();});
    tab.dataset.memeMode=key;tab.setAttribute('role','tab');tabs.append(tab);
  }
  tabs.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    const first=e.key==='Home'||(e.key!=='End'&&e.target!==tabs.firstElementChild);
    const target=first?tabs.firstElementChild:tabs.lastElementChild;target.focus();target.click();
  };
  const label=node('label','','Search memes');label.htmlFor='risibank-search';query=node('input');query.id='risibank-search';query.type='search';query.maxLength=120;query.placeholder='Search Risibank';query.oninput=()=>{clearTimeout(timer);++sequence;timer=setTimeout(()=>{page=1;load();},350);};query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(timer);page=1;load();}};
  status=node('p','field-hint');status.id='risibank-results-status';status.setAttribute('role','status');grid=node('div','risibank-grid');grid.id='risibank-grid';const actions=node('div','dialog-actions'),previous=control('Previous',()=>{if(page>1){page--;load();}}),next=control('Next',()=>{page++;load();});previous.id='risibank-previous';next.id='risibank-next';actions.append(previous,next);
  dialog.append(header,tabs,label,query,status,grid,actions);document.body.append(dialog);
  if(mobile){
   query.enterKeyHint='search';
   query.addEventListener('keydown',event=>{if(event.key==='Enter')query.blur();});
   dialog.addEventListener('cancel',event=>{
    if(preview?.item&&!preview.sending){event.preventDefault();closePreview();}
   });
  }
  dialog.addEventListener('close',()=>{if(dialog.open)return;closePreview(false);button.setAttribute('aria-expanded','false');++sequence;clearTimeout(timer);grid.replaceChildren();query.value='';origin=null;status.textContent='';if(api.context().unlocked && (document.activeElement===document.body || dialog.contains(document.activeElement)))button.focus({preventScroll:true});});
 }
 function place(){
  if(!dialog?.open)return;
  if(mobile){
   dialog.dataset.compact=String((window.visualViewport?.height||innerHeight)<510);
   return;
  }
  const anchor=button.getBoundingClientRect();
  const top=Math.max(12,(document.querySelector('.app-header')?.getBoundingClientRect().bottom||0)+6);
  dialog.style.maxHeight=Math.max(0,innerHeight-top-12)+'px';
  const rect=dialog.getBoundingClientRect();
  dialog.style.left=Math.max(12,Math.min(innerWidth-rect.width-12,anchor.right-rect.width))+'px';
  dialog.style.top=Math.max(top,Math.min(innerHeight-rect.height-12,anchor.top-rect.height-8))+'px';
 }
 document.addEventListener('pointerdown',event=>{if(dialog?.open&&!dialog.contains(event.target)&&!button.contains(event.target))dialog.close();},true);
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&dialog?.open){event.preventDefault();if(preview?.item&&!preview.sending)closePreview();else dialog.close();}},true);
 window.addEventListener('resize',place);
 if(mobile)window.visualViewport?.addEventListener('resize',place);
 function reset(){++sequence;clearTimeout(timer);closePreview(false);origin=picking=null;cache.clear();cacheBytes=0;favorites=[];savedImages=[];dialog?.close();if(button)button.disabled=true;if(photo){photo.value='';photo.disabled=true;}}
 window.OchatGifPicker={init,reset,sync(){
  if(dialog?.open&&!atDestination())dialog.close();
  if(button)button.disabled=!api.context().unlocked||$('emoji-button').disabled;
  if(photo)photo.disabled=button.disabled;
 }};
})();
