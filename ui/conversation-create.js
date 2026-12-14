/* Keep the original action buttons and handlers; only their presentation moves. */
(() => {
  const toggle=document.getElementById('conversation-create-toggle');
  const menu=document.getElementById('conversation-create-menu');
  if(!toggle||!menu)return;
  const actions=()=>[...menu.querySelectorAll('button:not(:disabled)')];
  // Docking the navigation drawer can make it the last dialog shown even
  // though the creation form still owns the keyboard.
  for(const id of ['create-dialog','join-dialog']){
    const form=document.getElementById(id);
    form?.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!e.isComposing&&!e.defaultPrevented&&form.open){
        e.preventDefault();e.stopPropagation();form.close();
      }
    });
  }
  // The actual launcher is hidden as soon as the menu action opens a dialog.
  menu.addEventListener('click',event=>{
    const action=event.target.closest('button');
    if(!action)return;
    const dialog=document.getElementById(action.id==='join-button'?'join-dialog':'create-dialog');
    if(dialog?.open)dialog.addEventListener('close',()=>{
      if(!dialog.open&&dialogReturnFocus.has(dialog.id))
        dialogReturnFocus.set(dialog.id,toggle.getClientRects().length?toggle:document.getElementById('navigation-toggle'));
    },{once:true,capture:true});
  });
  function close(restore=false){menu.hidden=true;toggle.setAttribute('aria-expanded','false');if(restore)toggle.focus({preventScroll:true});}
  toggle.addEventListener('click',()=>{if(!menu.hidden){close(true);return;}if(!actions().length)return;menu.hidden=false;toggle.setAttribute('aria-expanded','true');actions()[0]?.focus();});
  menu.addEventListener('click',e=>{if(e.target.closest('button'))close();});
  document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!e.target.closest('.conversation-create'))close();});
  document.addEventListener('keydown',e=>{if(menu.hidden)return;if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(true);}else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){const items=actions(),index=items.indexOf(document.activeElement);e.preventDefault();items[e.key==='Home'?0:e.key==='End'?items.length-1:(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();}},true);
  document.addEventListener('focusin',e=>{if(!menu.hidden&&!e.target.closest('.conversation-create'))close();});
  new MutationObserver(()=>{toggle.disabled=!actions().length;if(toggle.disabled)close();}).observe(menu,{subtree:true,attributes:true,attributeFilter:['disabled']});
  toggle.disabled=!actions().length;
  document.getElementById('navigation-dialog')?.addEventListener('close',()=>close());
  window.addEventListener('resize',()=>close());
})();
