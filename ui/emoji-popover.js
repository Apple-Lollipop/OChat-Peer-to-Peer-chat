/* A non-modal composer picker; account/room library management can stay modal. */
(() => {
 let restoreOnClose=true;
 const dialog=document.getElementById('emoji-dialog'),opener=document.getElementById('emoji-button');
 function place(){
   if(!dialog.open||!dialog.classList.contains('emoji-popover'))return;
   const a=opener.getBoundingClientRect(),width=dialog.offsetWidth||360,height=dialog.offsetHeight||360;
   const safeTop=(document.querySelector('.app-header')?.getBoundingClientRect().bottom||0)+8;
   dialog.style.left=Math.max(12,Math.min(innerWidth-width-12,a.right-width))+'px';
   const edge=document.getElementById('composer')?.getBoundingClientRect().top||a.top;
   dialog.style.top=Math.max(safeTop,Math.min(innerHeight-height-12,edge-height-8))+'px';
 }
 function open(keyboard=false){if(!dialog.open){restoreOnClose=true;dialog.classList.add('emoji-popover');dialog.show();}opener.setAttribute('aria-expanded','true');place();(keyboard&&document.getElementById('emoji-find')||document.getElementById('message')).focus({preventScroll:true});}
 function close(restore=true){if(!dialog.open)return;restoreOnClose=restore;dialog.close();}
 dialog.addEventListener('close',()=>{const restore=restoreOnClose&&dialog.contains(document.activeElement);restoreOnClose=true;dialog.classList.remove('emoji-popover');dialog.style.removeProperty('left');dialog.style.removeProperty('top');opener.setAttribute('aria-expanded','false');if(restore)opener.focus({preventScroll:true});});
 document.addEventListener('pointerdown',event=>{if(dialog.open&&dialog.classList.contains('emoji-popover')&&!dialog.contains(event.target)&&!opener.contains(event.target))dialog.close();},true);
 dialog.addEventListener('pointerdown',event=>{if(event.button===0&&event.target.closest('.unicode-emoji,.emoji-library-choose'))event.preventDefault();});
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&dialog.open&&dialog.classList.contains('emoji-popover')&&![...document.querySelectorAll('dialog[open]')].some(other=>other!==dialog&&other.matches?.(':modal'))){event.preventDefault();event.stopPropagation();dialog.close();opener.focus({preventScroll:true});}},true);
 if(typeof ResizeObserver==='function')new ResizeObserver(place).observe(dialog);window.addEventListener('resize',place);window.OchatEmojiPopover={open,close,place};
})();
