/* Unicode is the message format. CLDR names and picker choices stay on this device. */
(() => {
  const data=window.OchatEmojiData;
  if(!data)return;
  const $=id=>document.getElementById(id);
  const dialog=$('emoji-dialog'),panel=$('unicode-panel'),grid=$('unicode-grid');
  const french=()=>document.documentElement.lang.startsWith('fr');
  const tr=(fr,en)=>french()?fr:en;
  const text=(tag,cls,label='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=label;return el;};
  const svg=d=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+d+'"/></svg>';
  const star='M12 3l2.9 5.8 6.5 1-4.7 4.5 1.1 6.4-5.8-3-5.8 3 1.1-6.4-4.7-4.5 6.5-1Z';
  const categories=[
    [-1,'Récents','Recent','M12 3a9 9 0 1 1-9 9 9 9 0 0 1 9-9M12 7v5l3 2'],
    [-2,'Favoris','Favorites',star],
    [0,'Visages et émotions','Smileys & emotion','M12 3a9 9 0 1 1-9 9 9 9 0 0 1 9-9M9 10v.5m6-.5v.5M8 14q4 5 8 0'],
    [1,'Personnes et gestes','People & body','M8 21v-2q0-5 4-5t4 5v2M12 4a3.5 3.5 0 1 0 .1 0Z'],
    [3,'Animaux et nature','Animals & nature','M4 20 15 9M6 17Q1 8 20 4q-1 18-14 13Z'],
    [4,'Cuisine','Food & drink','M4 4v5q0 3 3 3t3-3V4M7 4v16M18 20V4q-4 3-4 10h4'],
    [5,'Voyages et lieux','Travel & places','M4 11 2 9l8-2 5-5 2 1-3 5 6 6-1 2-7-3-4 4 1 3-2 1-3-4 4-6Z'],
    [6,'Activités','Activities','M7 3h10v5q0 6-5 6T7 8ZM7 5H3q0 6 5 6M17 5h4q0 6-5 6M12 14v6m-4 0h8'],
    [7,'Objets','Objects','M9 17q0-2-2-4a7 7 0 1 1 10 0q-2 2-2 4ZM10 21h4'],
    [8,'Symboles','Symbols','M12 20 4 12C-2 5 7 0 12 7c5-7 14-2 8 5Z'],
    [9,'Drapeaux','Flags','M5 21V4q4-3 8 0t7 0v9q-3 3-7 0t-8 0']
  ];
  const clean=s=>s.toLowerCase().replaceAll('œ','oe').replaceAll('æ','ae').normalize('NFD').replace(/\p{M}/gu,'').replace(/[-’']/g,' ');
  const key=s=>s.replace(/[\uFE0F\u{1F3FB}-\u{1F3FF}]/gu,'');
  const entries=new Map(), families=new Map(), primary=[];
  const synonyms=new Map([['👍','pouce levé approuvé'],['👎','pouce baissé bof'],
    ['🏖️','vacances plage holiday'],['🏝️','vacances île holiday'],['🥳','fête anniversaire party'],['😂','mdr lol'],['🤣','mdr ptdr lol'],['❤️','coeur love'],['🙏','merci thank you']]);
  for(const [char,group,fr,en,words] of data){
    const row={char,group,fr,en,index:clean([char,fr,en,words,synonyms.get(char)].join(' '))};
    const base=key(char);
    entries.set(char,row);
    let family=families.get(base);
    if(!family){families.set(base,family=[]);primary.push(row);}
    family.push(row);
    row.family=family;
  }
  const head=text('div','catalog-search'),search=text('input','');
  search.type='search';search.autocomplete='off';search.spellcheck=false;search.id='emoji-find';
  head.innerHTML=svg('M10 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14M15 15l6 6');
  head.append(search);
  const tabs=text('div','catalog-tabs'),meta=text('div','catalog-meta'),label=text('span',''),back=text('button','catalog-back');
  tabs.setAttribute('role','group');
  const hint=text('div','catalog-footer'),caption=text('span',''),save=text('button','catalog-star'),variants=text('button','catalog-variants');
  save.innerHTML=svg(star);
  for(const btn of [back,save,variants])btn.type='button';
  meta.append(back,label);hint.append(caption,variants,save);
  panel.prepend(head,tabs,meta);
  panel.append(hint);
  panel.setAttribute('translate','no');
  grid.setAttribute('aria-labelledby','catalog-title');label.id='catalog-title';
  let recent=[],favorites=[],category=0,rows=[],branch=null,active=null,limit=0,busy=false;
  const buttons=new Map();
  let hover;
  function showInfo(item){
    clearTimeout(hover);
    active=item;
    caption.textContent=item?(french()?item.fr:item.en):'';
    caption.title=caption.textContent;
    variants.hidden=!item||item.family.length<2||!!branch;
    save.hidden=!item;
    if(!item)return;
    const favorite=favorites.includes(item.char);
    save.setAttribute('aria-pressed',String(favorite));
    save.title=favorite?tr('Retirer des favoris','Remove from favorites'):tr('Ajouter aux favoris','Add to favorites');
    save.setAttribute('aria-label',save.title);
  }
  function fill(count=72){
    const chunk=rows.slice(limit,limit+count);
    if(!chunk.length)return;
    const fragment=document.createDocumentFragment();
    for(const row of chunk){
      const b=text('button','unicode-emoji',row.char);
      b.type='button'; b.setAttribute('aria-label',row.char); b.tabIndex=-1;
      b.title=(french()?row.fr:row.en)+' · '+tr('Maj + clic pour les favoris','Shift + click for favorites');
      b.classList.toggle('has-variants',row.family.length>1&&!branch);
      // Crossing the grid on the way to the star must not change its target.
      b.onpointerenter=()=>{
        clearTimeout(hover);
        hover=setTimeout(()=>showInfo(row),115);
      };
      b.onpointerleave=()=>clearTimeout(hover);
      b.onfocus=()=>showInfo(row);
      b.onclick=e=>{showInfo(row);if(e.shiftKey)save.click();else{insertEmoji(row.char);if(e.detail===0)$('message').focus({preventScroll:true});}};
      b.oncontextmenu=e=>{e.preventDefault();showInfo(row);if(!variants.hidden)variants.click();};
      b.onkeydown=e=>{
        if(e.key==='Enter'&&e.shiftKey){e.preventDefault();showInfo(row);save.click();}
        if(e.key==='F2'&&!variants.hidden){e.preventDefault();variants.click();}
      };
      fragment.append(b);
    }
    limit+=chunk.length;
    grid.append(fragment);
    window.OchatEmoji?.render(grid);
  }
  const choices=items=>items.map(s=>entries.get(s)||families.get(key(s))?.[0]).filter(Boolean);
  function paint(){
    const terms=clean(search.value).trim().split(/\s+/).filter(Boolean);
    let title;
    if(branch){rows=branch;title=tr('Variantes','Variants');}
    else if(terms.length){
      rows=[...entries.values()].filter(item=>terms.every(t=>item.index.includes(t)));
      title=tr('Résultats','Results')+' · '+rows.length;
    }else{
      const group=categories.find(([n])=>n===category);
      title=tr(group[1],group[2]);
      rows=category===-1?choices(recent):category===-2?choices(favorites):primary.filter(entry=>entry.group===category);
    }
    for(const [id,b] of buttons)b.setAttribute('aria-pressed',String(id===category&&!terms.length&&!branch));
    label.textContent=title;
    back.hidden=!branch;
    limit=0;
    grid.replaceChildren();
    grid.scrollTop=0;
    if(!rows.length)grid.append(text('p','catalog-empty',terms.length?tr('Aucun émoji trouvé','No emoji found'):
      category===-2?tr('Utilisez l’étoile pour enregistrer un émoji.','Use the star to save an emoji.'):tr('Aucun émoji récent','No recent emoji')));
    fill();showInfo(rows[0]);
    requestAnimationFrame(()=>window.OchatEmojiPopover?.place());
  }
  function localize(){
    $('unicode-tab').textContent=tr('Émojis','Emoji');
    tabs.setAttribute('aria-label',tr('Catégories','Categories'));
    search.placeholder=tr('Rechercher un émoji…','Search emoji…');
    search.setAttribute('aria-label',search.placeholder);
    back.textContent=tr('← Retour','← Back');
    variants.textContent=tr('Variantes','Variants');
    for(const [id,fr,en] of categories){
      const b=buttons.get(id);b.title=tr(fr,en);b.setAttribute('aria-label',b.title);
    }
    if(dialog.open)paint();
  }
  for(const [id,,,icon] of categories){
    const b=text('button','');
    b.type='button';b.innerHTML=svg(icon);b.dataset.group=id;
    b.onclick=()=>{category=id;search.value='';branch=null;paint();};
    buttons.set(id,b);tabs.append(b);
  }
  localize();
  window.addEventListener('ochat-language',localize);
  variants.onclick=()=>{if(!active)return;branch=active.family;paint();grid.querySelector('button')?.focus();};
  back.onclick=()=>{const old=branch?.[0];branch=null;paint();if(old)grid.querySelector('[aria-label="'+old.char+'"]')?.focus();};
  search.oninput=()=>{branch=null;paint();};
  search.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Enter'||e.key==='ArrowDown')e.stopPropagation();
    if(e.key==='ArrowDown'){e.preventDefault();grid.querySelector('button')?.focus();}
    if(e.key==='Enter'){e.preventDefault();grid.querySelector('button')?.click();}
  };
  grid.addEventListener('scroll',()=>{
    if(grid.scrollTop+grid.clientHeight>=grid.scrollHeight-60)fill();
  },{passive:true});
  grid.addEventListener('keydown',e=>{
    if(e.key==='End')fill(rows.length);
  },true);
  save.onclick=async()=>{
    if(!unlocked||!active||busy)return;
    const generation=sessionGeneration,value=active.char;
    busy=save.disabled=true;
    try{
      const next=await invoke('favorite_unicode_emoji',{value,enabled:!favorites.includes(value)});
      if(!unlocked||generation!==sessionGeneration||!next)return;
      window.OchatPersonalization.setLibrary(next);
      if(category===-2&&!branch)paint();
      else showInfo(active);
    }catch{if(generation===sessionGeneration)toast(tr('Impossible de modifier les favoris.','Could not update favorites.'),'error');}
    finally{busy=save.disabled=false;}
  };
  dialog.addEventListener('close',()=>{clearTimeout(hover);search.value='';branch=null;});
  // Reactions share the picker index, normalization, favorites and glyph renderer.
  function reactions(container,create){
    const find=document.createElement('input');
    find.id='reaction-search';find.type='search';find.spellcheck=false;find.autocomplete='off';
    find.placeholder=tr('Rechercher un émoji…','Search emoji…');
    find.setAttribute('aria-label',find.placeholder);
    const credit=text('small','field-hint',tr('Récents, favoris et bibliothèque · Twemoji','Recent, favorites and library · Twemoji'));
    container.before(find,credit);
    let matches=[],offset=0;
    function more(){
      const fragment=document.createDocumentFragment();
      for(const row of matches.slice(offset,offset+80)){
        const control=create(row.char);control.title=french()?row.fr:row.en;
        fragment.append(control);offset++;
      }
      container.append(fragment);window.OchatEmoji?.render(container);
    }
    function refresh(){
      const terms=clean(find.value).trim().split(/\s+/).filter(Boolean);
      matches=terms.length?[...entries.values()].filter(item=>terms.every(t=>item.index.includes(t))):
        [...new Set([...choices([...recent,...favorites]),...primary,...entries.values()])];
      container.replaceChildren();container.scrollTop=offset=0;
      if(!matches.length)container.append(text('p','catalog-empty',tr('Aucun émoji trouvé','No emoji found')));
      more();
    }
    container.onscroll=()=>{if(container.scrollTop+container.clientHeight>=container.scrollHeight-60&&offset<matches.length)more();};
    find.oninput=refresh;
    find.onkeydown=e=>{
      if(!e.isComposing&&['Enter','ArrowDown'].includes(e.key)){
        e.preventDefault();e.stopPropagation();container.querySelector('button')?.focus();
      }
    };
    $('reaction-dialog').addEventListener('close',()=>{
      container.onscroll=null;container.replaceChildren();find.remove();credit.remove();
    },{once:true});
    refresh();
  }
  window.OchatCatalog={
    reactions,
    library(value){recent=value.recent||[];favorites=value.favorite_emojis||[];},
    open(){
      category=choices(recent).length?-1:0;
      search.value='';branch=null;paint();
      // Common choices follow the short recent list. Do not reorder while typing.
      if(category===-1){
        label.textContent=tr('Récents et visages','Recent & smileys');
        const used=new Set(rows);
        rows=rows.concat(primary.filter(item=>item.group===0&&!used.has(item)));
        fill();
      }
    },
    reset(){recent=[];favorites=[];search.value='';branch=null;rows=[];showInfo(null);grid.replaceChildren();}
  };
})();
