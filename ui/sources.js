/* Opening the source picker authorizes local thumbnails of visible tiles only.
   The separate private preview must be confirmed before a stream is announced. */
(() => {
  const t=label=>window.OchatI18n?.t(label)??label;
  Object.assign(window.OchatFR ||= {},{
    'Choose what to share':'Choisir le contenu à partager',
    'Change source':'Changer de source','Preview':'Aperçu',
    'Cancel and revoke temporary access':'Annuler et retirer l’accès temporaire',
    'Quality…':'Qualité…','Share sound':'Partager le son','Stop sound':'Couper le son','Starting sound…':'Activation du son…',
    'Displays':'Écrans','Windows':'Fenêtres','Display':'Écran',
    'Show previews':'Afficher les aperçus','Hide previews':'Masquer les aperçus',
    'Preview unavailable':'Aperçu indisponible','Return to settings':'Retour aux réglages',
    'Use system picker':'Sélecteur système','Search windows':'Rechercher une fenêtre',
    'Looking for screens and windows…':'Recherche des écrans et fenêtres…',
    'No windows found':'Aucune fenêtre trouvée','No displays found':'Aucun écran trouvé',
    'Previews stay on this device. Choose a source to review it before sharing.':'Les aperçus restent sur cet appareil. Vérifiez la source choisie avant de partager.',
    'Previews may briefly show the system capture indicator.':'Les aperçus peuvent afficher brièvement l’indicateur de capture du système.',
    'The native source picker is unavailable. Try the system picker.':'Sources indisponibles. Essayez le sélecteur système.',
    'Windows denied access to this source.':'Windows a refusé l’accès à cette source.',
    'Windows capture is unavailable. Try the system picker.':'Capture Windows indisponible. Essayez le sélecteur système.',
    'The selected screen or window is no longer available':'La source choisie n’est plus disponible.',
    'The preview has expired':'L’aperçu a expiré.',
    'Reopen screen sharing settings to choose a source':'Rouvrez les réglages de partage pour choisir une source.',
    'Private preview unavailable':'Aperçu privé indisponible',
    'Preparing the private preview…':'Préparation de l’aperçu privé…'
  });
  const symbol=display=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+(display?
    'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 18v3m-4 0h8':
    'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM2 9h20M6 6.5h.2M9 6.5h.2')+'"/></svg>';
  const bytes=value=>value instanceof ArrayBuffer?new Uint8Array(value):Uint8Array.from(value);
  async function draw(canvas,value,valid,renderer){
    const data=bytes(value);
    if(!data.length)return false;
    const frame=await createImageBitmap(new Blob([data],{type:'image/jpeg'}));
    try{
      if(!valid())return false;
      if(canvas.width!==frame.width||canvas.height!==frame.height){
        canvas.width=frame.width;canvas.height=frame.height;
      }
      if(renderer)renderer.transferFromImageBitmap(frame);
      else canvas.getContext('2d',{alpha:false}).drawImage(frame,0,0);
      return true;
    }finally{frame.close();}
  }

  function pick(token,choice,api,system){
    const request=token.nativeRequest=crypto.randomUUID();
    const dialog=document.createElement('dialog');
    dialog.id='source-picker';
    dialog.setAttribute('aria-labelledby','source-title');
    dialog.innerHTML=`
      <header><h2 id="source-title"></h2><button class="source-close" type="button">×</button></header>
      <p class="source-note"></p>
      <div class="source-tabs">
        <button type="button" class="source-displays"></button>
        <button type="button" class="source-windows"></button>
        <button type="button" class="source-previews"></button>
      </div>
      <input type="search" class="source-search" autocomplete="off" spellcheck="false">
      <div class="source-grid" role="group"></div>
      <p class="source-status" role="status"></p>
      <footer><button type="button" class="source-system"></button>
        <button type="button" class="source-cancel"></button>
        <button type="button" class="source-review" disabled></button></footer>`;
    const el=selector=>dialog.querySelector(selector);
    const grid=el('.source-grid'),search=el('.source-search'),status=el('.source-status');
    const displays=el('.source-displays'),windows=el('.source-windows'),previews=el('.source-previews');
    const button=el('.source-system'),review=el('.source-review');
    el('#source-title').textContent=t('Choose what to share');
    el('.source-close').setAttribute('aria-label',t('Close'));
    el('.source-note').textContent=t('Previews stay on this device. Choose a source to review it before sharing.');
    el('.source-cancel').textContent=t('Cancel');
    el('.source-cancel').title=t('Cancel and revoke temporary access');
    review.textContent=t('Preview');
    button.hidden=!system;button.textContent=t('Use system picker');
    search.placeholder=t('Search windows');search.setAttribute('aria-label',search.placeholder);
    previews.title=t('Previews may briefly show the system capture indicator.');
    let live=true,monitor=true,enabled=choice.showPreviews!==false,loading=false,loaded=false,selected=null;
    let expired=false,expiryTimer;
    const expiredMessage='Reopen screen sharing settings to choose a source';
    const choices=[],visible=new Set();
    function select(row){
      selected=row;
      for(const entry of choices)entry.node.setAttribute('aria-pressed',String(entry===selected));
      review.disabled=!selected||selected.node.hidden;
    }
    function erase(row){
      row.revision++;
      row.canvas.width=row.canvas.height=1;
      row.ready=false;
      row.canvas.hidden=true;
      row.error.hidden=true;
      row.node.title=row.name;
      row.node.removeAttribute('aria-busy');
    }
    function allowed(row){
      return live&&!expired&&enabled&&visible.has(row)&&!row.node.hidden&&dialog.open&&!document.hidden;
    }
    function expire(){
      if(!live||expired)return;
      expired=true;observer.disconnect();visible.clear();choices.forEach(erase);
      api.invoke('stop_linux_screen',{request}).catch(()=>{});
      token.nativeRequest=null;
      grid.replaceChildren();choices.length=0;selected=null;
      grid.hidden=search.hidden=button.hidden=el('.source-tabs').hidden=true;
      status.hidden=false;status.textContent=t(expiredMessage);
      review.disabled=false;review.textContent=t('Return to settings');review.focus();
    }
    async function next(){
      if(loading||!live||!enabled||expired)return;
      const row=[...visible].find(value=>allowed(value)&&!value.ready);
      if(!row)return;
      const revision=row.revision;
      const current=()=>revision===row.revision&&allowed(row);
      row.node.setAttribute('aria-busy','true');
      loading=true;
      try{
        const data=await api.invoke('read_screen_source',{request,source:row.source.id});
        if(current()&&await draw(row.canvas,data,current)&&current())row.canvas.hidden=false;
      }catch(error){
        const message=error?.message||String(error);
        if(message===expiredMessage)expire();
        else if(current()&&['Windows denied access to this source.','Windows capture is unavailable. Try the system picker.'].includes(message)){
          row.node.title=row.name+' · '+t(message);
        }
      }finally{
        if(current()){
          row.ready=true;
          row.error.hidden=!row.canvas.hidden;
          row.node.removeAttribute('aria-busy');
        }
        loading=false;next();
      }
    }
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const row=entry.target.sourceRow;
        if(!row)continue;
        if(entry.isIntersecting&&entry.intersectionRatio>0)visible.add(row);
        else{visible.delete(row);erase(row);}
      }
      next();
    },{root:grid,threshold:[0,.001,.5,1]});
    function visibility(){
      if(Date.now()>=choice.expiresAt){expire();return;}
      if(document.hidden)choices.forEach(erase);
      else next();
    }
    function render(){
      if(expired)return;
      const count=choices.filter(row=>row.source.display).length;
      displays.textContent=t('Displays')+'  '+count;
      windows.textContent=t('Windows')+'  '+(choices.length-count);
      displays.setAttribute('aria-pressed',String(monitor));
      windows.setAttribute('aria-pressed',String(!monitor));
      previews.disabled=loaded&&!choices.length;
      previews.textContent=t(enabled?'Hide previews':'Show previews');
      previews.setAttribute('aria-pressed',String(enabled));
      search.hidden=monitor;
      grid.setAttribute('aria-label',t(monitor?'Displays':'Windows'));
      const query=search.value.toLowerCase().trim();
      let shown=0;
      for(const row of choices){
        row.node.hidden=row.source.display!==monitor||(!monitor&&!row.name.toLowerCase().includes(query));
        if(row.node.hidden||!enabled){erase(row);if(row.node.hidden)visible.delete(row);}
        if(!row.node.hidden)row.node.tabIndex=shown++===0?0:-1;
      }
      if(selected?.node.hidden)select(null);
      if(selected)for(const row of choices)row.node.tabIndex=row===selected?0:-1;
      status.hidden=shown>0;
      grid.dataset.count=String(shown);
      status.textContent=t(!loaded?'Looking for screens and windows…':monitor?'No displays found':'No windows found');
      grid.hidden=!shown;
      next();
    }
    document.body.append(dialog);
    return new Promise(resolve=>{
      function finish(result){
        if(!live)return;
        live=false;
        clearTimeout(expiryTimer);
        document.removeEventListener('visibilitychange',visibility);
        observer.disconnect();visible.clear();choices.forEach(erase);
        token.closePreview=null;
        dialog.close();dialog.remove();grid.replaceChildren();choices.length=0;
        if(!result?.source&&token.nativeRequest){
          api.invoke('stop_linux_screen',{request}).catch(()=>{});
          token.nativeRequest=null;
        }
        resolve(result);
      }
      token.closePreview=()=>finish(null);
      dialog.addEventListener('close',token.closePreview,{once:true});
      el('.source-close').onclick=el('.source-cancel').onclick=token.closePreview;
      review.onclick=()=>{
        if(expired){finish({expired:true});return;}
        if(!selected||selected.node.hidden)return;
        const {source,name}=selected;
        finish({source,selection:{name,display:source.display,width:source.width,height:source.height}});
      };
      button.onclick=()=>{
        // Keep getDisplayMedia inside this user gesture, including after a
        // denied permission or an unavailable native API.
        if(!live||!system)return;
        try{finish({stream:system()});}catch(error){finish({stream:Promise.reject(error)});}
      };
      displays.onclick=()=>{monitor=true;grid.scrollTop=0;render();};
      windows.onclick=()=>{monitor=false;grid.scrollTop=0;render();};
      previews.onclick=()=>{choice.showPreviews=enabled=!enabled;render();};
      search.oninput=render;
      grid.addEventListener('focusin',event=>{
        for(const row of choices)row.node.tabIndex=row.node===event.target?0:-1;
      });
      const first=()=>choices.find(row=>!row.node.hidden)?.node;
      search.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();first()?.focus();}};
      grid.onkeydown=event=>{
        if(!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        const shown=choices.filter(row=>!row.node.hidden);
        const cols=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
        const pos=shown.findIndex(row=>row.node===event.target);
        const to={ArrowDown:pos+cols,ArrowUp:pos-cols,ArrowLeft:pos-1,ArrowRight:pos+1,Home:0,End:shown.length-1}[event.key];
        event.preventDefault();
        shown[Math.min(shown.length-1,Math.max(0,to))]?.node.focus();
      };
      document.addEventListener('visibilitychange',visibility);
      render();dialog.showModal();displays.focus();
      if(choice.expiresAt)expiryTimer=setTimeout(expire,Math.max(0,choice.expiresAt-Date.now()));
      api.invoke('list_screen_sources',{request,room:choice.room,media:choice.media,lease:choice.lease}).then(sources=>{
        if(!live||expired)return;
        loaded=true;let number=0;
        for(const source of sources){
          const name=source.display?t('Display')+' '+(++number):source.name||t('Window');
          const node=document.createElement('button');
          node.type='button';node.className='source-tile';node.translate=false;
          node.innerHTML='<span class="source-frame">'+symbol(source.display)+'<canvas hidden></canvas><span class="source-error" hidden></span></span><strong></strong><small></small>';
          node.querySelector('strong').textContent=name;
          node.querySelector('small').textContent=source.width+' × '+source.height;
          node.title=name;
          const row={source,node,name,canvas:node.querySelector('canvas'),error:node.querySelector('.source-error'),ready:false,revision:0};
          row.error.textContent=t('Preview unavailable');
          node.sourceRow=row;erase(row);choices.push(row);grid.append(node);observer.observe(node);
          node.onclick=()=>select(row);
          node.ondblclick=()=>{select(row);review.click();};
          node.onkeydown=event=>{
            if(event.key!=='Enter'||event.repeat)return;
            event.preventDefault();select(row);review.click();
          };
        }
        const previous=choice.selection;
        monitor=previous&&choices.some(row=>row.source.display===previous.display)?previous.display:!!number;
        // Native ids are minted anew, and window order can change. Restore only
        // an unambiguous choice. No image is shared when a tile is highlighted.
        const matches=previous?choices.filter(row=>row.name===previous.name&&row.source.display===previous.display&&
          row.source.width===previous.width&&row.source.height===previous.height):[];
        select(matches.length===1?matches[0]:null);
        render();
        if(selected){selected.node.scrollIntoView({block:'nearest'});selected.node.focus();}
        else (monitor?displays:windows).focus();
      }).catch(error=>{
        if(!live||expired)return;
        if((error?.message||String(error))===expiredMessage){expire();return;}
        status.hidden=false;status.textContent=t(String(error));
        displays.disabled=windows.disabled=previews.disabled=true;
        if(system)button.focus();
      });
    });
  }

  async function open(token,source,api,ended,prefs={}){
    const request=token.nativeRequest;
    const canvas=document.createElement('canvas');
    canvas.className='native-source';
    canvas.dataset.displaySurface=source.display?'monitor':'window';
    const renderer=canvas.getContext('bitmaprenderer');
    let live=true,rate=5,timer=0,due=0,height=prefs.height||1080;
    let reading=false,decoding=false,latest=null,callback=null,serial=0;
    function stop(){
      if(!live)return;
      live=false;clearTimeout(timer);latest=callback=null;
      if(renderer)renderer.transferFromImageBitmap(null);
      canvas.width=canvas.height=1;
      api.invoke('stop_linux_screen',{request}).catch(()=>{});
    }
    const read=()=>api.invoke('read_screen_source',{request,source:null,height});
    const paint=value=>draw(canvas,value,()=>live,renderer);
    function fail(error){if(live){stop();ended(t(String(error)));}}
    // At most one native read, one decoder and one replacement image. Slow
    // decoders drop obsolete images instead of accumulating capture latency.
    async function present(){
      if(decoding)return;
      decoding=true;
      try{
        while(live&&latest){
          const value=latest;latest=null;
          if(await paint(value)&&live){
            serial++;
            callback?.(performance.now(),serial);
          }
        }
      }catch(error){fail(error);}
      finally{decoding=false;}
    }
    function schedule(){
      if(!live||reading)return;
      clearTimeout(timer);
      timer=setTimeout(pump,Math.max(0,due-performance.now()));
    }
    async function pump(){
      if(!live||reading)return;
      reading=true;
      // Anchor deadlines to the clock rather than JPEG and WebView latency.
      // Skip missed periods instead of sending a catch-up burst.
      const period=1000/rate,now=performance.now();
      due=due+period<=now?now+period:due+period;
      try{
        const value=await read();
        if(live&&(value?.byteLength||value?.length)){latest=value;present();}
      }catch(error){fail(error);}
      finally{reading=false;schedule();}
    }
    try{
      await api.invoke('open_screen_source',{request,source:source.id});
      const deadline=performance.now()+6000;
      while(!await paint(await read())){
        if(performance.now()>deadline)throw Error(t('Private preview unavailable'));
        await new Promise(resolve=>setTimeout(resolve,30));
      }
      serial=1;due=performance.now()+200;schedule();
      return {
        request,canvas,stop,
        get serial(){return serial;},
        onFrame(fn){callback=live?fn:null;},
        // A minimized WebView can throttle JavaScript timers. Native ticks
        // share the existing deadline and cannot start a second pending read.
        wake(){
          if(!live||reading||performance.now()+1<due)return;
          clearTimeout(timer);pump();
        },
        setRate(fps,nextHeight){
          if(!live)return;
          rate=Math.max(1,Math.min(60,Number(fps)||5));
          height=nextHeight||height;
          due=performance.now();schedule();
        }
      };
    }catch(error){stop();throw error;}
  }

  function portal(token,prefs,voice,api){
    const request=token.nativeRequest;
    const image=document.createElement('img');
    image.className='native-source';image.alt=t('Screen preview');
    let live=true;
    const cancel=()=>{
      token.cancelled=true;
      api.invoke('stop_linux_screen',{request}).catch(()=>{});
    };
    image.onload=async()=>{
      image.onload=null;
      if(!live)return;
      window.OchatScreenShare?.preview(image,prefs,voice);
      const accepted=await window.OchatCalls.confirmScreen(image,token,prefs);
      if(!live)return;
      if(!accepted){cancel();return;}
      try{await api.invoke('confirm_linux_screen',{request});}
      catch(error){if(live){api.toast(error);cancel();}}
    };
    image.onerror=()=>{if(live){api.toast(t('Private preview unavailable'));cancel();}};
    return {
      frame(data){if(live)image.src='data:image/jpeg;base64,'+data;},
      dispose(){live=false;image.removeAttribute('src');image.remove();}
    };
  }
  window.OchatSources={pick,open,portal};
})();
