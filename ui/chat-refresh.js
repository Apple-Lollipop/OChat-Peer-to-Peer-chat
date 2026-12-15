/* One tab stop for history. Focusable controls stay accessible with F2,
 * including links, reactions, attachment buttons and audio controls. */
(() => {
  const get = id => document.getElementById(id);
  const t = text => window.OchatI18n?.t(text) || text;
  const local = (key, value) => t(key).replace('{count}', String(value));
  const timeline = get('timeline'), composer = get('composer'), field = get('message');
  const controls = 'button,a[href],input,select,textarea,summary,[tabindex],audio[controls],video[controls]';
  const create = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = t(text);
    if (tag === 'button') n.type = 'button';
    return n;
  };
  const hint = create('span','visually-hidden','Use Up and Down to read, Enter for actions and F2 for controls. Press Escape to return.');
  hint.id = 'message-keys';
  const announcements = create('span','visually-hidden');
  announcements.setAttribute('role','status');
  timeline.before(hint,announcements);
  timeline.setAttribute('aria-live','off'); // Do not announce every message on page changes.
  timeline.setAttribute('aria-label', t('Conversation history'));
  const rowSelector = 'article.message,.member-join > .join-toggle';
  const allRows = () => [...timeline.querySelectorAll(rowSelector)];
  let tabRow = null, frame = 0;
  function select(row) {
    if (tabRow && tabRow !== row) tabRow.tabIndex = -1;
    tabRow = row;
    if (row && row.tabIndex !== 0) row.tabIndex = 0;
  }
  function localizeRow(row) {
    const own = row.classList.contains('own');
    const author = row.querySelector('.message-author'), avatar = row.querySelector('.avatar');
    const name = row._toolEvent?.name || avatar?.dataset.avatarName || author?.textContent;
    const profile = own ? t('View your profile') : t("View {name}'s profile").replace('{name}', () => name);
    if (author) {
      if (own) author.textContent = t('You');
      author.setAttribute('aria-label',profile);
    }
    avatar?.setAttribute('aria-label',profile);
    const time = row.querySelector('time');
    if (time) {
      row.setAttribute('aria-label',t('Message from') + ' ' + (own ? t('you') : name) + ', ' + time.title);
    }
    const reply = row.querySelector('.message-reply');
    reply?.setAttribute('aria-label',t('Reply to')+' '+name);
    reply?.nextElementSibling?.setAttribute('aria-label',t('React to message from')+' '+name);
    row.querySelector('.message-toolbar button:last-child')?.setAttribute('aria-label',t('More actions for message from')+' '+name);
    for (const [selector,label] of [['.message-pin','Pinned'],['.mention-marker','Mentioned you'],
      ['.edited-label',row.classList.contains('deleted-message') ? 'Deleted' : 'Edited']]) {
      const el = row.querySelector(selector);
      if (el && !el.hidden && el.textContent !== t(label)) el.textContent = t(label);
    }
  }
  let descriptionId = 0;
  function prepare(row) {
    row.tabIndex = -1;
    const content = row.querySelector('.bubble,.file-card');
    if (content && !content.id) content.id = 'message-content-' + (++descriptionId);
    row.setAttribute('aria-describedby',content ? content.id + ' ' + hint.id : hint.id);
    row.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown Enter Shift+F10 F2');
    if (row.classList.contains('mentions-you')) {
      row.classList.remove('continuation');
      if (!row.querySelector('.mention-marker')) row.querySelector('.message-header')?.append(create('small','mention-marker','Mentioned you'));
    }
    localizeRow(row);
  }
  function focus(row) {
    if (!row?.isConnected) return;
    select(row);
    window.OchatTimeline?.pause();
    row.focus({preventScroll:true});
    row.scrollIntoView({block:'nearest',behavior:'instant'});
  }
  function interactive(row) {
    return [...row.querySelectorAll(controls)].filter(n => !n.matches(':disabled') &&
      n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
  }
  async function move(row, delta) {
    const next = () => { const rows = allRows(); return rows[rows.indexOf(row) + delta]; };
    if (!next()) {
      // Use the same exclusive cursor and generation guards as a wheel scroll.
      await extendHistory(delta < 0 ? 'before' : 'after');
      if (!row.isConnected || document.activeElement !== row) return;
    }
    focus(next());
  }
  timeline.addEventListener('focusin', e => {
    const row = e.target.closest(rowSelector);
    if (row) select(row);
  });
  timeline.addEventListener('focusout',scheduleView);
  timeline.addEventListener('keydown', e => {
    const row = e.target.closest(rowSelector);
    if (!row || e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (row.matches('.join-toggle') && (e.key === 'Enter' || e.key === ' ')) return;
    if (e.target !== row) {
      if (e.key === 'Escape' || e.key === 'F2') {
        e.preventDefault(); e.stopPropagation();
        const options = e.target.closest('details[open]');
        if (options) options.open = false;
        focus(row);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const list = interactive(row), dest = list[list.indexOf(e.target) + (e.shiftKey ? -1 : 1)];
        if (dest) dest.focus(); else focus(row);
      }
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      move(row,e.key === 'ArrowUp' ? -1 : 1).catch(toast);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      focus(allRows().at(e.key === 'Home' ? 0 : -1));
    } else if (e.key === 'F2' || e.key === 'ArrowRight') {
      e.preventDefault(); interactive(row)[0]?.focus();
    } else if (e.key === 'Enter' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      if (row._toolEvent && !row.classList.contains('deleted-message')) {
        const rect = row.getBoundingClientRect();
        openMessageTools(row._toolEvent,{anchor:row,point:{x:rect.left + 52,y:rect.top + 28}});
      } else {
        const action = row.querySelector('.file-card button:not(:disabled)');
        (action || interactive(row)[0])?.focus();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault(); field.focus();
    }
  });
  const jump = create('button','history-jump');
  jump.id = 'history-jump';
  jump.hidden = true;
  timeline.after(jump);
  jump.onclick = () => {
    const first = unreadBelow();
    if (first) focus(first);
    else { timeline.scrollTop = timeline.scrollHeight; focus(allRows().at(-1));window.OchatTimeline?.resume(); }
  };
  function positionJump() {
    jump.style.bottom = Math.max(8, timeline.parentElement.getBoundingClientRect().bottom - timeline.getBoundingClientRect().bottom + 8) + 'px';
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(positionJump).observe(timeline);
  const newLabel = count => count === 1 ? t('1 new message') : local('{count} new messages', count);
  function unreadBelow() {
    const edge = timeline.getBoundingClientRect().bottom;
    return [...timeline.querySelectorAll('.message.unread')].find(row => row.getBoundingClientRect().bottom > edge);
  }
  function visibleRow(rows,box) {
    // The usual case is the bottom edge. Avoid reading every row's layout on each wheel event.
    if (timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 60) return rows.at(-1);
    const at = document.elementFromPoint?.(box.left+box.width/2, box.top+box.height/2)?.closest('article.message');
    return at && timeline.contains(at) ? at : rows.find(n => n.getBoundingClientRect().bottom > box.top);
  }
  function updateView() {
    frame = 0;
    const rows = allRows();
    if (!rows.length) {
      select(null);jump.hidden = true;announcements.textContent = '';return;
    }
    const box = timeline.getBoundingClientRect();
    const focused = document.activeElement?.closest(rowSelector);
    const current = focused && timeline.contains(focused) ? focused : visibleRow(rows,box);
    select(current || rows.at(-1));
    const unread = timeline.querySelectorAll('.message.unread');
    const divider = timeline.querySelector('.unread-divider');
    if (divider && unread.length) {
      const date = divider.previousElementSibling;
      const label = (date?.matches('.day-divider') ? date.textContent + ' · ' : '') + newLabel(unread.length);
      if (divider.textContent !== label) divider.textContent = label;
      divider.setAttribute('role','separator');
    }
    const away = timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop > 90;
    jump.hidden = !away || !get('history-context').hidden;
    if (!jump.hidden) {
      const text = unread.length && unreadBelow() ? newLabel(unread.length) : t('Back to latest');
      if (jump.textContent !== text) jump.textContent = text;
    }
  }
  function scheduleView() { if (!frame) frame = requestAnimationFrame(updateView); }
  timeline.addEventListener('scroll', scheduleView, {passive:true});
  // Keep the original notice rows and their cursors in document order, even
  // when consecutive events of the same kind are collapsed.
  function groupNotices() {
    let toggle = null, count = 0, date = '', kind = '';
    for (const row of timeline.querySelectorAll(':scope > .member-join')) {
      const label = row.querySelector('span');
      const left = row.dataset.kind === 'left', self = row.dataset.peer === state?.id;
      const name = self ? t('You') : row.dataset.name;
      const text = self ? t(left ? 'You left the room.' : 'You joined the room.') :
        t(left ? '{name} left the room.' : '{name} joined the room.').replace('{name}',() => name);
      if (!label.firstElementChild || label.textContent !== text) {
        label.translate = false;
        const person = create('strong');
        person.textContent = name;
        label.replaceChildren(person, text.slice(name.length));
      }
      const time = row.querySelector('time');
      const stamp = window.OchatProductivity?.date(row.dataset.timestamp,'time');
      if (stamp && time && time.textContent !== stamp) time.textContent = stamp;
      const day = new Date(Number(row.dataset.timestamp)).toDateString();
      if (!row.previousElementSibling?.matches('.member-join') || day !== date || kind !== row.dataset.kind) {
        date = day;
        kind = row.dataset.kind;
        count = 1;
        row.removeAttribute('data-grouped');
        row.removeAttribute('data-expanded');
        toggle = row.querySelector('.join-toggle');
        if (!row.nextElementSibling?.matches('.member-join') || row.nextElementSibling.dataset.kind !== kind ||
            new Date(Number(row.nextElementSibling.dataset.timestamp)).toDateString() !== day) {
          toggle?.remove();
          continue;
        }
        if (!toggle) {
          toggle = create('button','join-toggle');
          toggle.tabIndex = -1;
          toggle.setAttribute('aria-expanded','false');
          toggle.onclick = e => {
            const button = e.currentTarget;
            button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded') !== 'true'));
            groupNotices();
            scheduleView();
          };
          row.prepend(toggle);
        }
      } else {
        row.querySelector('.join-toggle')?.remove();
        row.toggleAttribute('data-grouped',toggle.getAttribute('aria-expanded') !== 'true');
        row.toggleAttribute('data-expanded',toggle.getAttribute('aria-expanded') === 'true');
        const caption = local(left ? '{count} departures' : '{count} arrivals',++count);
        if (toggle.textContent !== caption) toggle.textContent = caption;
      }
    }
  }
  // Adjacent photos remain separate articles, preserving their IDs, reactions,
  // focus, and reply targets even as the history window moves.
  function arrangeMedia() {
    let candidate = null;
    for (const row of timeline.children) {
      if (row.dataset.fileId) {
        const previous = row.previousElementSibling;
        const gap = Number(row.dataset.timestamp) - Number(previous?.dataset.timestamp);
        row.toggleAttribute('data-adjacent-file',!!previous?.matches('.message:not(.deleted-message)') &&
          previous.dataset.peer === row.dataset.peer && gap >= 0 && gap <= 120000 &&
          !row.classList.contains('deleted-message'));
      }
      const eligible = row.matches('.message:has(.inline-image):not(.mentions-you,[data-has-reply="true"])') &&
        !row.querySelector('.message-pin:not([hidden]),.edited-label:not([hidden])');
      if (eligible && candidate && row.classList.contains('continuation') &&
          candidate.dataset.peer === row.dataset.peer && Number(row.dataset.timestamp)-Number(candidate.dataset.timestamp) < 10000) {
        candidate.dataset.photo = 'first';
        row.dataset.photo = candidate.classList.contains('continuation') ? 'second' : 'second-with-header';
        candidate = null;
      } else {
        if (row.dataset.photo) delete row.dataset.photo;
        candidate = eligible ? row : null;
      }
    }
  }
  const mutations = new MutationObserver(records => {
    let layout = false;
    for (const record of records) {
      if (record.target === timeline || record.target.classList?.contains('bubble')) layout = true;
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        const row = node.closest('article.message');
        if (!row) continue;
        if (node === row) prepare(row);
        else if (node.matches(controls)) node.tabIndex = -1;
        for (const control of node.querySelectorAll(controls)) control.tabIndex = -1;
      }
    }
    if (layout) {
      if (!timeline.querySelector('article.message')) {
        announcements.textContent = '';
        jump.hidden = true;
        select(null);
      }
      groupNotices();
      arrangeMedia();
      scheduleView();
    }
  });
  mutations.observe(timeline,{childList:true,subtree:true});
  function announce(row) {
    if (row.classList.contains('own') || !row.isConnected) return;
    announcements.textContent = [row.querySelector('.message-author')?.textContent,
      row.querySelector('.bubble,.file-name')?.textContent || t('Shared image')].filter(Boolean).join(' · ');
  }

  // Present extra actions behind one menu without replacing the original
  // handlers, device checks or origin checks in the attachment pickers.
  const plus = create('button','icon-button','+');
  plus.id = 'composer-add';
  plus.setAttribute('aria-haspopup','menu');
  plus.setAttribute('aria-expanded','false');
  plus.setAttribute('aria-label', t('Add to message'));
  plus.title = t('Add to message');
  const menu = create('div','composer-add-menu');
  menu.id = 'composer-add-menu';
  menu.setAttribute('role','menu');
  menu.setAttribute('aria-label',t('Add to message'));
  menu.hidden = true;
  plus.setAttribute('aria-controls',menu.id);
  composer.prepend(plus,menu);
  get('emoji-button').before(field);
  const items = [
    ['Send a file','attach-button'],['Formatting','formatting-toggle']
  ];
  if (window.OchatMobile) items.unshift(['Send a photo','photo-button']);
  function closeAdd(restore=true) {
    if (menu.hidden) return;
    menu.hidden = true;
    plus.setAttribute('aria-expanded','false');
    if (restore) plus.focus({preventScroll:true});
  }
  for (const [label,id] of items) {
    const trigger = get(id);
    if (!trigger) continue;
    trigger.hidden = true;
    const item = create('button','',label);
    item.dataset.control = id;
    item.setAttribute('role','menuitem');
    item.onclick = () => {
      closeAdd();
      if (id === 'formatting-toggle') {
        const bar = get('rich-text-toolbar');
        if (!bar || field.disabled) return;
        bar.classList.add('formatting-expanded');
        bar.classList.remove('formatting-hidden');
        bar.querySelector('button')?.focus();
      } else if (!trigger.disabled) trigger.click();
    };
    menu.append(item);
  }
  const enabled = () => [...menu.querySelectorAll('button:not(:disabled)')];
  function openAdd() {
    if (field.disabled) return;
    window.OchatEmojiPopover?.close(false);
    for (const item of menu.children) item.disabled = get(item.dataset.control).disabled;
    menu.hidden = false;
    plus.setAttribute('aria-expanded','true');
    enabled()[0]?.focus({preventScroll:true});
  }
  plus.onclick = () => menu.hidden ? openAdd() : closeAdd();
  plus.onkeydown = e => { if (e.key === 'ArrowDown') { e.preventDefault();openAdd(); } };
  menu.addEventListener('keydown', e => {
    const list = enabled();
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();e.stopPropagation();closeAdd();
      if (e.key === 'Tab' && !e.shiftKey) field.focus();
    } else if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
      e.preventDefault();
      const i = list.indexOf(document.activeElement);
      list[e.key === 'Home' ? 0 : e.key === 'End' ? list.length-1 :
        (i + list.length + (e.key === 'ArrowDown' ? 1 : -1)) % list.length]?.focus();
    }
  });
  document.addEventListener('pointerdown', e => {
    if (!menu.contains(e.target) && !plus.contains(e.target)) closeAdd(false);
  },true);
  document.addEventListener('focusin', e => {
    if (!menu.contains(e.target) && !plus.contains(e.target)) closeAdd(false);
  });
  function available() {
    plus.disabled = field.disabled;
    if (field.disabled) announcements.textContent = '';
    if (field.disabled || document.body.dataset.homeOpen === 'true' || document.body.dataset.voiceView === 'true') closeAdd(false);
  }
  available();
  new MutationObserver(available).observe(field,{attributes:true,attributeFilter:['disabled']});
  new MutationObserver(available).observe(document.body,{attributes:true,attributeFilter:['data-home-open','data-voice-view']});
  const bar = get('rich-text-toolbar');
  if (bar) {
    // Older profiles explicitly request a permanent toolbar. Keep all four
    // actions visible inside the editor, without rewriting the preference.
    get('emoji-button').before(bar);
    const paths = [
      'M6 4h7a4 4 0 0 1 0 8H6z M6 12h8a4 4 0 0 1 0 8H6z',
      'M4 6h.1 M4 12h.1 M4 18h.1 M9 6h11 M9 12h11 M9 18h11',
      'M7 6l-5 6 5 6 M17 6l5 6-5 6 M14 4l-4 16',
      'M3 3l18 18 M9 5q8-2 13 7l-3 4 M6 6l-4 6q6 10 15 6 M10 10a3 3 0 0 0 4 4'
    ];
    bar.querySelectorAll('button').forEach((button,i) => {
      if (!paths[i]) return;
      const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 24 24');
      svg.setAttribute('aria-hidden','true');
      const path = document.createElementNS(svg.namespaceURI,'path');
      path.setAttribute('d',paths[i]);
      svg.append(path);
      button.replaceChildren(svg);
    });
    if (typeof ResizeObserver !== 'undefined') {
      let priorWidth = 0, fieldWidth = 0, composerWidth = 0, frame;
      const resize = new ResizeObserver(changes => {
        for (const {target, contentRect} of changes) {
          if (target === composer) composerWidth = contentRect.width;
          else fieldWidth = contentRect.width;
        }
        // The toolbar and a wrapping draft can resize one another. Apply the
        // latest sizes outside WebKit's current observer delivery cycle.
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = null;
          if (composerWidth) {
            const threshold = matchMedia('(pointer:coarse)').matches ? 540 : 390;
            composer.classList.toggle('stacked-tools',composerWidth < Math.max(threshold,bar.classList.contains('formatting-hidden')?0:565));
          }
          if (fieldWidth && priorWidth !== fieldWidth) {
            priorWidth = fieldWidth;
            fitComposerLabel();
            const fieldBox=field.getBoundingClientRect(),panelBox=get('conversation-panel').getBoundingClientRect();
            const inset=fieldBox.left-panelBox.left+parseFloat(getComputedStyle(field).paddingLeft);
            get('conversation-panel').style.setProperty('--typing-start',Math.max(0,inset-30)+'px');
            if (field.value) {
              field.style.height = 'auto';
              field.style.height = Math.min(130,field.scrollHeight)+'px';
            }
          }
        });
      });
      resize.observe(composer);
      new MutationObserver(()=>{
        const threshold=bar.classList.contains('formatting-hidden')?(matchMedia('(pointer:coarse)').matches?540:390):565;
        if(composerWidth)composer.classList.toggle('stacked-tools',composerWidth<threshold);
      }).observe(bar,{attributes:true,attributeFilter:['class']});
      resize.observe(field);
    }
    function collapse() {
      bar.classList.remove('formatting-expanded');
      field.dispatchEvent(new Event('select'));
    }
    bar.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); field.focus(); collapse(); }
    });
    field.addEventListener('input', () => { if (bar.classList.contains('formatting-expanded')) collapse(); });
    field.addEventListener('keydown', e => {
      if (e.key === 'Escape' && bar.classList.contains('formatting-expanded')) collapse();
    });
  }

  function progress(card,event,outgoing) {
    const host = outgoing ? [...card.querySelectorAll('.file-recipient')].find(n => n.dataset.peer === event.peer) : card.querySelector('.file-progress');
    if (!host) return;
    let group = host.nextElementSibling;
    if (group?.classList.contains('file-transfer') && group.dataset.peer !== event.peer) group = null;
    if (!group?.classList.contains('file-transfer')) group = null;
    if (!['sending','receiving'].includes(event.status)) { group?.remove();return; }
    if (!group) {
      group = create('div','file-transfer');
      group.dataset.peer = event.peer;
      const meter = create('progress');
      meter.setAttribute('aria-label',t('Transfer progress'));
      const cancel = create('button','text-button','Cancel');
      const scope = {room:event.room,peer:event.peer,id:event.id};
      cancel.onclick = () => action(cancel, () => invoke('cancel_transfer',scope));
      group.append(meter,cancel);
      host.after(group);
    }
    const meter = group.querySelector('progress');
    meter.max = Math.max(1,event.total);
    meter.value = event.bytes;
  }
  function delivery(row,node,text,info,wasRead) {
    const compact = ['delivered','sending'].includes(info.status) || wasRead;
    node.classList.toggle('delivery-compact',compact);
    let label = t(text);
    if (info.status === 'pending' && info.received?.length && !wasRead) {
      label = t('Delivered to {received}/{total} · {pending} pending')
        .replace('{received}',info.received.length).replace('{total}',info.expected.length)
        .replace('{pending}',info.expected.length-info.received.length);
    }
    node.firstElementChild.textContent = label;
    const header = row.querySelector('.message-header');
    let indicator = header.querySelector('.delivery-indicator');
    if (!indicator) {
      indicator = create('span','delivery-indicator');
      indicator.tabIndex = -1;
      indicator.setAttribute('role','img');
      header.append(indicator);
    }
    indicator.dataset.state = wasRead ? 'read' : info.status;
    indicator.setAttribute('aria-label',label);
    indicator.title = label;
    indicator.dataset.label = label;
    const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 20 20');
    icon.setAttribute('aria-hidden','true');
    const path = document.createElementNS(icon.namespaceURI,'path');
    path.setAttribute('d',({
      delivered:'M2 10l3 3 7-7 M7 11l3 3 8-8',
      read:'M2 10l3 3 7-7 M7 11l3 3 8-8',
      failed:'M10 5v6 M10 14v.1 M2 10a8 8 0 1 1 16 0 8 8 0 1 1-16 0',
      cancelled:'M6 6l8 8 M6 14l8-8',
      pending:'M10 5v5l3 2 M2 10a8 8 0 1 1 16 0 8 8 0 1 1-16 0'
    })[indicator.dataset.state] || 'M3 10l4 4 10-10');
    icon.append(path);indicator.replaceChildren(icon);
  }
  function day(date) {
    const now = new Date();
    if (date.toDateString() === now.toDateString()) return t('Today');
    now.setDate(now.getDate()-1);
    if (date.toDateString() === now.toDateString()) return t('Yesterday');
    return date.toLocaleDateString(document.documentElement.lang === 'fr' ? 'fr-FR' : 'en-US',
      {weekday:'long',month:'short',day:'numeric',year:'numeric'});
  }
  window.addEventListener('ochat-language', () => {
    if (!unlocked) return;
    renderComposer();
    renderReply();
    groupNotices();
    for (const row of timeline.querySelectorAll(':scope > article.message')) {
      localizeRow(row);
      if (row._toolEvent && row.classList.contains('own')) renderDelivery(row);
    }
    for (const divider of timeline.querySelectorAll('.day-divider')) {
      let row = divider.nextElementSibling;
      while (row && !row.dataset.timestamp) row = row.nextElementSibling;
      if (row) divider.textContent = day(new Date(Number(row.dataset.timestamp)));
    }
    scheduleView();
  });
  window.OchatChatRefresh = {progress,delivery,day,announce,closeAdd};
})();
