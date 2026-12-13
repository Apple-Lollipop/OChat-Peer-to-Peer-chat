/* Zoom only the message image already opened by the account-scoped viewer.
   No asset lookup, copy, URL or position is retained between openings. */
(() => {
  const $=id=>document.getElementById(id);
  const dialog=$('profile-photo-dialog'), image=$('photo-viewer-image');
  if(!dialog || !image)return;
  Object.assign(window.OchatFR,{
    'Zoom out':'Zoom arrière','Zoom in':'Zoom avant','Fit':'Ajuster',
    'Fit image to window':'Ajuster l’image à la fenêtre',
    'Image zoom':'Zoom de l’image','Actual size':'Taille réelle',
    'Zoom with the wheel or + and −. Drag or use arrows to move. Press 0 to fit.':'Zoomez avec la molette ou + et −. Déplacez l’image avec la souris ou les flèches. Appuyez sur 0 pour ajuster.',
    'Scroll to zoom · Drag to move':'Molette pour zoomer · Glisser pour déplacer'
  });
  const title=$('photo-viewer-name');
  title.translate=false;
  dialog.setAttribute('aria-labelledby',title.id);
  const viewport=document.createElement('div'),tools=document.createElement('div');
  viewport.id='photo-viewport';viewport.tabIndex=0;
  viewport.setAttribute('role','group');
  viewport.setAttribute('aria-label','Shared image');
  viewport.setAttribute('aria-description','Zoom with the wheel or + and −. Drag or use arrows to move. Press 0 to fit.');
  viewport.setAttribute('aria-keyshortcuts','+ - 0 1 ArrowLeft ArrowRight ArrowUp ArrowDown');
  tools.id='photo-tools';tools.hidden=true;
  tools.innerHTML=`
    <span class="photo-hint">Scroll to zoom · Drag to move</span>
    <div role="group" aria-label="Image zoom">
      <button type="button" id="photo-out" title="Zoom out" aria-label="Zoom out">−</button>
      <button type="button" id="photo-size" title="Actual size"><output id="photo-percent">100%</output></button>
      <button type="button" id="photo-in" title="Zoom in" aria-label="Zoom in">+</button>
      <button type="button" id="photo-fit" title="Fit image to window">Fit</button>
    </div>`;
  image.before(viewport);
  viewport.append(image);
  dialog.append(tools);
  let origin=null,scale=1,minimum=1,maximum=8,x=0,y=0,drag=null,ready=false;
  const clamp=(n,lo,hi)=>Math.min(Math.max(n,lo),hi);
  const resized=new ResizeObserver(()=>layout());
  // A deleted message or a changed conversation must not leave the old image open.
  const sourceChanges=new MutationObserver(()=>{
    if(origin && !origin.isConnected && dialog.open)dialog.close();
  });

  function paint(){
    if(!ready)return;
    const w=scale*image.naturalWidth,h=scale*image.naturalHeight;
    const dx=Math.max(0,(w-viewport.clientWidth)/2);
    const dy=Math.max(0,(h-viewport.clientHeight)/2);
    x=clamp(x,-dx,dx);y=clamp(y,-dy,dy);
    image.style.transform='translate3d('+(x-w/2)+'px,'+(y-h/2)+'px,0) scale('+scale+')';
    viewport.classList.toggle('can-pan',dx>0.5||dy>0.5);
    $('photo-percent').textContent=Math.round(scale*100)+'%';
    $('photo-out').disabled=scale<=minimum;
    $('photo-in').disabled=scale>=maximum;
  }
  function layout(){
    if(!origin || !dialog.open || !image.naturalWidth || !image.naturalHeight || !viewport.clientWidth || !viewport.clientHeight)return;
    const fitted=!ready || scale===minimum;
    minimum=Math.min(1,viewport.clientWidth/image.naturalWidth,viewport.clientHeight/image.naturalHeight);
    maximum=Math.min(8,65536/Math.max(image.naturalWidth,image.naturalHeight));
    scale=fitted?minimum:clamp(scale,minimum,maximum);
    ready=true;
    paint();
  }
  function zoom(next,pointX=0,pointY=0){
    if(!ready)return;
    const target=clamp(next,minimum,maximum);
    if(target===scale)return;
    // Keep the same source pixel underneath the cursor until an edge is reached.
    x=pointX+(x-pointX)*target/scale;
    y=pointY+(y-pointY)*target/scale;
    scale=target;
    paint();
  }
  function atPointer(event,next){
    const rect=viewport.getBoundingClientRect();
    zoom(next,event.clientX-rect.left-rect.width/2,event.clientY-rect.top-rect.height/2);
  }
  function fit(){
    scale=minimum;x=y=0;paint();
  }
  function release(){
    if(drag && viewport.hasPointerCapture(drag.id))viewport.releasePointerCapture(drag.id);
    drag=null;
    viewport.classList.remove('dragging');
  }
  function reset(){
    release();
    resized.disconnect();sourceChanges.disconnect();
    origin=null;ready=false;x=y=0;minimum=scale=1;maximum=8;
    image.style.removeProperty('transform');
    image.removeAttribute('draggable');
    viewport.classList.remove('can-pan');
    viewport.tabIndex=-1;
    dialog.classList.remove('message-photo-view');
    tools.hidden=true;
    $('photo-percent').textContent='100%';
  }
  function prepare(trigger){
    reset();
    if(!trigger)return;
    origin=trigger;
    dialog.classList.add('message-photo-view');
    viewport.tabIndex=0;tools.hidden=false;
    image.draggable=false;
    const root=origin.closest('#thread-messages,#timeline');
    if(root)sourceChanges.observe(root,{childList:true,subtree:true});
  }
  function open(){
    if(!origin || !dialog.open)return;
    resized.observe(viewport);
    layout();
    viewport.focus({preventScroll:true});
  }

  image.addEventListener('load',layout);
  dialog.addEventListener('close',reset);
  $('photo-in').onclick=()=>zoom(scale*1.25);
  $('photo-out').onclick=()=>zoom(scale/1.25);
  $('photo-size').onclick=()=>zoom(1);
  $('photo-fit').onclick=fit;
  viewport.addEventListener('wheel',e=>{
    if(!origin || !e.deltaY)return;
    e.preventDefault();e.stopPropagation();
    const pixels=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1);
    atPointer(e,scale*Math.pow(1.25,-clamp(pixels/100,-2,2)));
  },{passive:false});
  viewport.addEventListener('dblclick',e=>{
    if(!origin)return;
    if(scale>minimum)fit();
    else atPointer(e,Math.max(1,minimum*2));
  });
  viewport.addEventListener('pointerdown',e=>{
    if(e.button!==0 || !e.isPrimary || !viewport.classList.contains('can-pan'))return;
    e.preventDefault();
    viewport.focus({preventScroll:true});
    viewport.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX-x,y:e.clientY-y};
    viewport.classList.add('dragging');
  });
  viewport.addEventListener('pointermove',e=>{
    if(!drag || drag.id!==e.pointerId)return;
    x=e.clientX-drag.x;y=e.clientY-drag.y;paint();
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture']){
    viewport.addEventListener(name,e=>{if(drag?.id===e.pointerId)release();});
  }
  dialog.addEventListener('keydown',e=>{
    if(!origin || !ready || e.isComposing || e.ctrlKey || e.metaKey || e.altKey)return;
    const step=e.shiftKey?120:42;
    switch(e.key){
      case '+':case '=':zoom(scale*1.25);break;
      case '-':zoom(scale/1.25);break;
      case '0':fit();break;
      case '1':zoom(1);break;
      case 'ArrowLeft':x+=step;paint();break;
      case 'ArrowRight':x-=step;paint();break;
      case 'ArrowUp':y+=step;paint();break;
      case 'ArrowDown':y-=step;paint();break;
      default:return;
    }
    e.preventDefault();e.stopPropagation();
  });
  viewport.tabIndex=-1;
  window.OchatPhotoZoom={prepare,open,reset};
})();
