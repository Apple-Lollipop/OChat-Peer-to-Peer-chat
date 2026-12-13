/* Offline suggestions for the three message editors only. The WebView's
   optional online proofreading stays disabled, including when we are off. */
(() => {
  'use strict';
  Object.assign(window.OchatFR,{
    'Spelling':'Correcteur orthographique','Interface language':'Langue de l’interface',
    'Spelling suggestions':'Suggestions de correction','No spelling suggestions':'Aucune suggestion',
    'Ignore once':'Ignorer cette fois','Checking spelling…':'Vérification…'
  });
  const editors='#message,#edit-message-text,#thread-message';
  const key='ochat-spelling';
  const translate=label=>window.OchatI18n?.t(label)??label;
  let mode='off', language=null, current=null, composing=null, popup=null;
  const valid=s=>current===s && unlocked && sessionGeneration===s.session && !s.field.disabled &&
    s.field.isConnected && !s.field.readOnly && s.scope===draftKey() && s.field.value===s.source;

  // Preserve UTF-16 offsets for the browser. Preserve whole words like
  // aujourd’hui, but correct only the noun in e.g. « l’orthogrpahe ».
  function tokenize(text,lang){
    const masked=text.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|\x60[^\x60\n]*(?:\x60|$)|(?:https?:\/\/|www\.|ochat(?:-[a-z]+\d*)?:)\S+|\S+@\S+|[@#][\p{L}\p{M}\d_.-]+|:[\w+-]+:/giu,match=>' '.repeat(match.length));
    const words=[];
    for(const match of masked.matchAll(/[\p{L}\p{M}\p{N}_]+(?:['’-][\p{L}\p{M}\p{N}_]+)*/gu)){
      const raw=match[0];
      if(/[\p{N}_]/u.test(raw))continue;
      const part=lang==='fr'?raw.replace(/^(?:[cdjlmnst]|qu|jusqu|lorsqu|puisqu)['’]/iu,''):raw;
      const word=part.normalize('NFC');
      if(!/^[\p{L}'’-]+$/u.test(word) || !/\p{L}/u.test(word) || [...word].length>48)continue;
      const end=match.index+raw.length;
      words.push({word,start:end-part.length,end});
    }
    return words;
  }
  function dismiss(focus=false){
    if(!popup)return;
    const element=popup;popup=null;
    element.remove();
    if(focus && current?.field.isConnected)current.field.focus({preventScroll:true});
  }
  function clear(){
    dismiss();
    const s=current;current=null;
    if(!s)return;
    clearTimeout(s.timer);
    CSS.highlights?.delete(key);
    for(const error of s.errors)error.range?.disconnect?.();
    s.observer?.disconnect();
    cancelAnimationFrame(s.frame);
    s.layer?.remove();
    s.corrections=null;
    s.source='';
  }
  function schedule(field){
    clear();
    if(!language || !unlocked || !field?.matches(editors) || field===composing ||
       field.disabled || field.readOnly || !field.value)return;
    const s=current={field,source:field.value,session:sessionGeneration,scope:draftKey(),errors:[]};
    s.timer=setTimeout(()=>check(s),300);
  }
  async function check(s){
    if(!valid(s))return;
    const tokens=tokenize(s.source,language);
    const words=[...new Set(tokens.map(t=>t.word))].sort(),missed=new Set();
    try{
      for(let i=0;i<words.length;i+=256){
        const result=await invoke('spellcheck',{language,words:words.slice(i,i+256),suggest:false});
        if(!valid(s))return;
        for(const error of result)missed.add(error.word);
      }
    }catch{return;} // An unavailable local dictionary never blocks composing.
    s.errors=tokens.filter(t=>missed.has(t.word));
    paint(s);
  }

  function paint(s){
    if(!valid(s))return;
    if(typeof s.field.createValueRange==='function' && CSS.highlights && window.Highlight){
      const highlight=new Highlight();
      for(const error of s.errors){
        error.range??=s.field.createValueRange(error.start,error.end);
        highlight.add(error.range);
      }
      CSS.highlights.set(key,highlight);
      return;
    }
    if(!s.errors.length && !s.layer)return;
    if(!s.layer){
      s.layer=document.createElement('div');
      s.layer.className='spelling-marks';
      s.layer.ariaHidden='true';
      (s.field.closest('dialog')||document.body).append(s.layer);
      s.observer=new ResizeObserver(reposition);s.observer.observe(s.field);
    }
    drawFallback(s);
  }
  // Older WebViews lack opaque text ranges. Measure wrapping in an isolated
  // tree only for this layout pass. The persistent overlay contains no text.
  function drawFallback(s){
    const {field,layer}=s,style=getComputedStyle(field),box=field.getBoundingClientRect();
    const left=box.left+field.clientLeft,top=box.top+field.clientTop;
    const host=document.createElement('div');
    host.style.cssText='all:initial;position:fixed;left:0;top:0;visibility:hidden;pointer-events:none';
    const mirror=document.createElement('div'),text=document.createTextNode(s.source);
    mirror.style.cssText='box-sizing:border-box;width:'+field.clientWidth+'px;white-space:pre-wrap;overflow-wrap:break-word';
    // WebKit can return an empty computed font shorthand. Copy longhands so
    // a marker still matches the editor's exact typeface, size and wrapping.
    for(const name of ['fontFamily','fontSize','fontWeight','fontStyle','fontStretch','fontKerning','fontFeatureSettings','fontVariantLigatures',
      'lineHeight','padding','wordSpacing','letterSpacing','textIndent','textTransform','textAlign','tabSize','direction','wordBreak'])mirror.style[name]=style[name];
    mirror.append(text);host.attachShadow({mode:'closed'}).append(mirror);
    document.body.append(host);
    try{
      Object.assign(layer.style,{left:'0',top:'0',width:field.clientWidth+'px',height:field.clientHeight+'px'});
      const origin=layer.getBoundingClientRect();
      layer.style.left=(left-origin.left)+'px';layer.style.top=(top-origin.top)+'px';
      const range=document.createRange(),marks=document.createDocumentFragment();
      for(const error of s.errors){
        range.setStart(text,error.start);range.setEnd(text,error.end);error.marks=[];
        for(const rect of range.getClientRects()){
          const mark=document.createElement('span');
          const x=rect.left-field.scrollLeft,y=rect.top-field.scrollTop;
          Object.assign(mark.style,{left:x+'px',top:y+'px',width:rect.width+'px',height:rect.height+'px'});
          marks.append(mark);error.marks.push(mark);
        }
      }
      layer.replaceChildren(marks);
    }finally{host.remove();}
  }
  function reposition(){
    const s=current;
    if(!s?.layer || s.frame)return;
    s.frame=requestAnimationFrame(()=>{s.frame=null;if(valid(s))drawFallback(s);});
  }
  function rects(error){
    return error.range?[...error.range.getClientRects()]:error.marks.map(m=>m.getBoundingClientRect());
  }
  // WebKit can group a correction with the entire previous typing session.
  // Store only the changed word and its offset, for this unchanged editor.
  // Any other input, editor switch, conversation change or lock discards it.
  function applyCorrection(s,history,edit,forward,inputType){
    const {field}=s;
    const from=forward?edit.before:edit.after,to=forward?edit.after:edit.before;
    if(!valid(s)||s.source.slice(edit.start,edit.start+from.length)!==from)return clear();
    field.setRangeText(to,edit.start,edit.start+from.length,'end');
    const value=field.value;
    field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType,data:to}));
    // The regular input handler has now scheduled the next spelling check.
    if(current?.field===field && current.scope===s.scope && current.session===s.session &&
       current.source===value && valid(current))current.corrections=history;
  }
  function replace(s,error,value){
    if(!valid(s))return clear();
    dismiss(true);
    const history=s.corrections||{undo:[],redo:[]};
    const edit={start:error.start,before:s.source.slice(error.start,error.end),after:value};
    history.redo.length=0;
    history.undo.push(edit);
    if(history.undo.length>20)history.undo.shift();
    applyCorrection(s,history,edit,true,'insertReplacementText');
  }
  function historyEdit(event,redo){
    const s=current,h=s?.corrections;
    if(!h || event.target!==s.field || !valid(s) || event.isComposing || !event.cancelable)return;
    const src=redo?h.redo:h.undo;
    if(!src.length)return;
    event.preventDefault();event.stopImmediatePropagation();
    const edit=src.pop();
    (redo?h.undo:h.redo).push(edit);
    applyCorrection(s,h,edit,redo,redo?'historyRedo':'historyUndo');
  }
  async function suggestions(event,keyboard=false){
    const s=current;
    if(!s || !valid(s) || event.target!==s.field || event.isComposing || event.shiftKey && !keyboard)return;
    const {selectionStart:start,selectionEnd:end}=s.field;
    // macOS may preselect an entire contraction on right click, including
    // the prefix before an apostrophe. Hit-test the marked word itself.
    let match,rect;
    for(const error of s.errors){
      const boxes=rects(error);
      rect=keyboard
        ? (start>=error.start && end<=error.end ? boxes[0] : null)
        : boxes.find(r=>event.clientX>=r.left && event.clientX<=r.right && event.clientY>=r.top-2 && event.clientY<=r.bottom+2);
      if(rect){match=error;break;}
    }
    if(!rect)return;
    event.preventDefault();event.stopPropagation();dismiss();
    const panel=popup=document.createElement('div');
    const title=document.createElement('strong');
    panel.className='spelling-menu';panel.setAttribute('role','menu');panel.translate=false;
    panel.setAttribute('aria-label',translate('Spelling suggestions'));
    if(panel.showPopover)panel.popover='manual';
    panel.append(title);title.textContent=translate('Checking spelling…');
    (s.field.closest('dialog')||document.body).append(panel);panel.showPopover?.();
    const position=()=>{
      const left=Math.max(6,Math.min(keyboard?rect.left:event.clientX,innerWidth-panel.offsetWidth-6));
      const top=rect.bottom+5+panel.offsetHeight<=innerHeight-6?rect.bottom+5:rect.top-panel.offsetHeight-5;
      panel.style.left=left+'px';panel.style.top=Math.max(36,top)+'px';
    };
    position();
    const button=(label,action)=>{
      const item=document.createElement('button');item.type='button';item.role='menuitem';item.textContent=label;
      item.onclick=action;panel.append(item);
    };
    let results=[];
    try{results=await invoke('spellcheck',{language,words:[match.word],suggest:true});}catch{}
    if(panel!==popup)return;
    if(!valid(s))return clear();
    const choices=(results.find(r=>r.word===match.word)?.suggestions||[]).filter(value=>
      value && (s.field.maxLength<0 || s.source.length-match.end+match.start+value.length<=s.field.maxLength));
    title.textContent=translate(choices.length?'Spelling suggestions':'No spelling suggestions');
    for(const value of choices.slice(0,5))button(value,()=>replace(s,match,value));
    button(translate('Ignore once'),()=>{
      dismiss(true);
      s.errors=s.errors.filter(error=>error!==match);
      match.range?.disconnect?.();paint(s);
    });
    position();
    panel.querySelector('button').focus({preventScroll:true});
  }
  function sync(next){
    const lang=next==='interface'?(document.documentElement.lang==='fr'?'fr':'en'):next;
    const value=['fr','en'].includes(lang)?lang:null;
    mode=next;
    if(value!==language || current && !valid(current)){
      language=value;schedule(document.activeElement);
    }
  }
  window.OchatSpelling={sync,reset(){mode='off';language=null;composing=null;clear();}};
  window.addEventListener('ochat-language',()=>sync(mode));
  document.addEventListener('focusin',event=>{
    if(popup?.contains(event.target) || current?.field===event.target && valid(current))return;
    schedule(event.target);
  });
  document.addEventListener('input',event=>{
    if(!event.target.matches?.(editors) || event.isComposing)return;
    schedule(event.target);
  },true);
  document.addEventListener('selectionchange',event=>{
    if(event.target.matches?.(editors) && current?.field===event.target && !valid(current))schedule(event.target);
  },true);
  document.addEventListener('compositionstart',event=>{
    if(event.target.matches(editors)){composing=event.target;clear();}
  },true);
  document.addEventListener('compositionend',event=>{
    if(event.target===composing){composing=null;schedule(event.target);}
  },true);
  document.addEventListener('contextmenu',event=>suggestions(event),true);
  document.addEventListener('pointerdown',event=>{if(!popup?.contains(event.target))dismiss();},true);
  window.addEventListener('beforeinput',event=>{
    if(event.inputType==='historyUndo'||event.inputType==='historyRedo')historyEdit(event,event.inputType==='historyRedo');
  },true);
  window.addEventListener('keydown',event=>{
    if(!(event.ctrlKey||event.metaKey)||event.altKey||event.keyCode===229)return;
    const k=event.key.toLowerCase();
    if(k==='z'||(k==='y'&&event.ctrlKey))historyEdit(event,event.shiftKey||k==='y');
  },true);
  document.addEventListener('keydown',event=>{
    if(popup){
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismiss(true);return;}
      if(event.key==='Enter' && !popup.contains(event.target)){event.preventDefault();event.stopPropagation();return;}
      if(['ArrowDown','ArrowUp','Tab'].includes(event.key)){
        event.preventDefault();event.stopPropagation();
        const items=[...popup.querySelectorAll('button')],index=items.indexOf(document.activeElement);
        const delta=event.key==='ArrowUp' || event.shiftKey?-1:1;
        items[(index+delta+items.length)%items.length]?.focus();return;
      }
    }
    if(!event.target.matches?.(editors))return;
    if(event.isComposing || event.target===composing || event.keyCode===229){
      if(event.key==='Enter')event.stopPropagation();
      return;
    }
    if(event.key==='ContextMenu' || event.key==='F10' && event.shiftKey)suggestions(event,true);
  },true);
  document.addEventListener('close',event=>{if(current && event.target.contains(current.field))clear();},true);
  document.addEventListener('scroll',event=>{if(!popup?.contains(event.target)){dismiss();reposition();}},true);
  window.addEventListener('resize',()=>{dismiss();reposition();});
  window.addEventListener('blur',()=>dismiss());
  sync(unlocked && (settings?.workspace?.spellcheck??'interface'));
})();
