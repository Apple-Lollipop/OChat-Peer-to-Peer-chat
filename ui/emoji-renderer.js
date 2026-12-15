/* Twemoji 17.0.3. Artwork by Twitter and contributors, CC-BY 4.0.
 * Additional Unicode 18 artwork is original to Ochat. All assets stay local.
 * Drafts and clipboard content remain Unicode text. */
(() => {
  if (window.OchatMobile?.ios || /^Mac/.test(navigator.platform)) {
    document.documentElement.classList.add('apple-emoji');
    window.OchatEmoji={init(){},render(){},destroy(){}};
    return;
  }
  const excluded='script,style,textarea,input,select,option,pre,code,svg,[contenteditable],.twemoji-wrap,[hidden],dialog:not([open])';
  let observer,scheduled=false;
  const pending=new Set();
  const supplemental=/^[\u{1f6d9}\u{1fa8b}-\u{1fa8d}\u{1facc}\u{1fadd}\u{1faeb}\u{1faf9}\u{1fafa}]/u;
  let artwork;
  // Match the catalogue rather than the browser's Unicode version. Always
  // prefer a complete flag, joined sequence or tone variant over its base.
  function indexArtwork(){
    const groups=new Map();
    for(const [emoji] of window.OchatEmojiData){
      const bare=emoji.replace(/\ufe0f/g,'');
      // Twemoji keeps presentation selectors in joined filenames, except
      // for the original "eye in speech bubble" illustration.
      const filename=emoji.includes('\u200d') && bare!=='👁‍🗨' ? emoji : bare;
      const key=Array.from(filename,c=>c.codePointAt(0).toString(16)).join('-');
      const src='vendor/'+(supplemental.test(emoji)?'unicode':'twemoji')+'/svg/'+key+'.svg';
      const initial=emoji.codePointAt(0);
      if(!groups.has(initial))groups.set(initial,[]);
      const variants=groups.get(initial);
      variants.push({emoji,src});
      if(emoji!==bare && /[\u200d\u20e3]/u.test(emoji))variants.push({emoji:bare,src});
    }
    for(const list of groups.values())list.sort((a,b)=>b.emoji.length-a.emoji.length);
    return groups;
  }
  function parse(fragment,data){
    if(!window.OchatEmojiData){
      fragment.textContent=data;
      window.twemoji.parse(fragment,{base:'vendor/twemoji/',folder:'svg',ext:'.svg',className:'twemoji'});
      return;
    }
    artwork ||= indexArtwork();
    let start=0;
    for(let i=0;i<data.length;){
      const cp=data.codePointAt(i);
      const hit=artwork.get(cp)?.find(item=>data.startsWith(item.emoji,i));
      if(!hit || data[i+hit.emoji.length]==='\ufe0e'){i+=cp>0xffff?2:1;continue;}
      if(i>start)fragment.append(document.createTextNode(data.slice(start,i)));
      const image=document.createElement('img');
      image.className='twemoji';image.draggable=false;
      const end=i+hit.emoji.length;
      start=end+(data[end]==='\ufe0f'?1:0);
      image.alt=data.slice(i,start);image.src=hit.src;
      fragment.append(image);
      i=start;
    }
    if(start && start<data.length)fragment.append(document.createTextNode(data.slice(start)));
  }
  function render(root){
    if(!window.twemoji || !root || root.nodeType!==1 || root.closest(excluded))return;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),texts=[];
    while(walker.nextNode())if(!walker.currentNode.parentElement?.closest(excluded))texts.push(walker.currentNode);
    for(const text of texts){
      if(!/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3\u{1f6d9}\u{1fa8b}-\u{1fa8d}\u{1facc}\u{1fadd}\u{1faeb}\u{1faf9}\u{1fafa}]/u.test(text.data))continue;
      const fragment=document.createElement('span');
      parse(fragment,text.data);
      if(!fragment.querySelector('img.twemoji'))continue;
      for(const image of fragment.querySelectorAll('img.twemoji')){
        image.loading=text.parentElement.closest('.unicode-emoji')?'eager':'lazy';image.decoding='async';
        const wrap=document.createElement('span'),original=document.createElement('span');
        wrap.className='twemoji-wrap twemoji-loading';original.className='twemoji-original';original.textContent=image.alt;original.setAttribute('aria-hidden','true');
        image.replaceWith(wrap);wrap.append(image,original);
        image.onload=()=>wrap.classList.remove('twemoji-loading');image.onerror=()=>{image.hidden=true;wrap.classList.remove('twemoji-loading');wrap.classList.add('twemoji-failed');original.removeAttribute('aria-hidden');};if(image.complete&&image.naturalWidth>0)wrap.classList.remove('twemoji-loading');
      }
      text.replaceWith(...fragment.childNodes);
    }
  }
  function init(){
    if(observer)return;render(document.body);
    observer=new MutationObserver(records=>{
      for(const record of records){
        if(record.type==='attributes')pending.add(record.target);
        else if(record.type==='characterData')pending.add(record.target.parentElement);
        else for(const node of record.addedNodes)pending.add(node.nodeType===1?node:node.parentElement);
      }
      if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;const roots=new Set(pending);pending.clear();for(const root of roots){if(!root?.isConnected)continue;let ancestor=root.parentElement;while(ancestor&&!roots.has(ancestor))ancestor=ancestor.parentElement;if(!ancestor)render(root);}});
    });
    observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['open','hidden']});
  }
  function destroy(){observer?.disconnect();observer=null;pending.clear();scheduled=false;}
  window.addEventListener('unload',destroy);
  window.OchatEmoji={init,render,destroy};
})();
