// Only inspect the image index on demand. Disk checks run independently of Settings.
(() => {
  const $ = id => document.getElementById(id);
  const dialog = $('settings-dialog');
  const mode = $('storage-mode'), limit = $('storage-limit');
  const MiB = 1024 ** 2, maxMiB = Math.floor(Number.MAX_SAFE_INTEGER / MiB);
  const interval = 120_000;
  const fr = () => document.documentElement.lang === 'fr';
  const text = (english, french) => fr() ? french : english;
  let numbers, status, disk, busy = false, active = false;
  let panelEpoch = 0, diskRevision = 0, timer, due = 0, dismiss;

  function amount(bytes) {
    if (bytes >= 1024 * MiB) return numbers.format(bytes / (1024 * MiB)) + text(' GiB', ' Gio');
    const value = bytes > 0 && bytes < MiB / 100 ? '< ' + numbers.format(0.01) : numbers.format(bytes / MiB);
    return value + text(' MiB', ' Mio');
  }
  function images(count, bytes) {
    return numbers.format(count) + (count === 1 ? ' image' : ' images') + ' · ' + amount(bytes);
  }
  function renderDisk() {
    const free = disk?.free_bytes, total = disk?.total_bytes;
    $('storage-warning').hidden = !disk?.low_space;
    $('storage-disk').textContent = free == null
      ? text('Free space unavailable.', 'Espace disponible inconnu.')
      : text('Free space on device · ', 'Espace disponible sur l’appareil · ') + amount(free) +
        (total == null ? '' : text(' out of ', ' sur ') + amount(total));
  }
  function updateDisk(result, revision) {
    if (revision !== diskRevision) return;
    const wasLow = disk?.low_space;
    const {free_bytes, total_bytes, low_space} = result;
    disk = {free_bytes, total_bytes, low_space};
    if (low_space && !wasLow) {
      dismiss = toast('Device storage is low. Free up space to keep receiving images and saving backups.', 'warning');
    } else if (!low_space && wasLow) {
      dismiss?.();
      dismiss = null;
    }
    if (status) renderDisk();
  }
  function checkDisk() {
    clearTimeout(timer);
    if (!active || document.hidden) return;
    const now = Date.now();
    if (now >= due) {
      due = now + interval;
      const revision = ++diskRevision;
      invoke('storage_space').then(result => updateDisk(result, revision)).catch(() => {});
    }
    timer = setTimeout(checkDisk, due - now);
  }
  function render() {
    if (!status) return;
    numbers = new Intl.NumberFormat(text('en', 'fr'), {maximumFractionDigits: 2});
    const {quota_bytes, used_bytes, favorite_bytes, favorite_count, image_bytes, rooms} = status;
    $('storage-usage').textContent = amount(used_bytes) +
      (quota_bytes == null ? text(' used · No limit', ' utilisés · Sans limite') : ' / ' + amount(quota_bytes));
    const meter = $('storage-meter');
    meter.hidden = quota_bytes == null;
    meter.max = quota_bytes ?? 1;
    meter.value = quota_bytes == null ? 0 : Math.min(used_bytes, quota_bytes);
    renderDisk();
    $('storage-favorites').hidden = $('storage-conversations').hidden = false;
    $('storage-favorites-size').textContent = images(favorite_count, favorite_bytes);
    $('storage-images-size').textContent = images(rooms.reduce((sum, item) => sum + item.count, 0), image_bytes);
    const list = document.createDocumentFragment();
    for (const item of rooms) {
      const row = document.createElement('li'), name = document.createElement('bdi'), value = document.createElement('span');
      row.className = 'storage-row';
      name.textContent = item.name || text('Untitled conversation', 'Conversation sans nom');
      value.textContent = images(item.count, item.bytes);
      row.append(name, value);
      list.append(row);
    }
    $('storage-rooms').replaceChildren(list);
    $('storage-empty').hidden = rooms.length !== 0;
  }
  function draft() {
    if (mode.value !== 'custom') return null;
    const raw = limit.value.trim(), value = Number(raw);
    return /^\d+$/.test(raw) && value >= 1 && value <= maxMiB ? value * MiB : NaN;
  }
  function controls() {
    const custom = mode.value === 'custom', bytes = draft();
    mode.disabled = !status || busy;
    $('storage-custom').hidden = !custom;
    limit.disabled = !custom || mode.disabled;
    $('storage-refresh').disabled = busy || !active;
    $('storage-apply').disabled = mode.disabled || Number.isNaN(bytes) || bytes === status?.quota_bytes;
    $('storage-paused').hidden = !status || !(bytes > 0 && bytes <= status.used_bytes);
    const invalid = Number.isNaN(bytes) && limit.value !== '';
    $('storage-limit-error').hidden = !invalid;
    limit.setAttribute('aria-invalid', String(invalid));
  }
  async function load(apply) {
    if (!active || !dialog.open || busy) return;
    const bytes = draft();
    if (apply && (!status || Number.isNaN(bytes) || bytes === status.quota_bytes)) return;
    const epoch = panelEpoch, revision = ++diskRevision;
    const keepDraft = !apply && status && bytes !== status.quota_bytes;
    busy = true;
    controls();
    $('storage-applied').hidden = $('storage-apply-error').hidden = $('storage-error').hidden = true;
    try {
      const next = apply ? await invoke('set_storage_quota', {bytes}) : await invoke('storage_status');
      if (epoch !== panelEpoch || !dialog.open) return;
      next.rooms.sort((a, b) => b.bytes - a.bytes);
      updateDisk(next, revision);
      status = next;
      if (!keepDraft) {
        mode.value = status.quota_bytes == null ? 'unlimited' : 'custom';
        limit.value = status.quota_bytes == null ? '' : String(status.quota_bytes / MiB);
      }
      render();
      $('storage-applied').hidden = !apply;
    } catch {
      if (epoch === panelEpoch && dialog.open) $(apply ? 'storage-apply-error' : 'storage-error').hidden = false;
    } finally {
      if (epoch === panelEpoch) {
        busy = false;
        controls();
      }
    }
  }
  function clearPanel() {
    ++panelEpoch;
    status = null;
    busy = false;
    mode.value = 'unlimited';
    limit.value = '';
    $('storage-rooms').replaceChildren();
    for (const id of ['usage', 'disk', 'favorites-size', 'images-size']) $('storage-' + id).textContent = '';
    for (const id of ['meter', 'favorites', 'conversations', 'empty', 'applied', 'warning', 'error', 'apply-error']) {
      $('storage-' + id).hidden = true;
    }
    $('storage-meter').removeAttribute('max');
    $('storage-meter').removeAttribute('value');
    controls();
  }
  function reset() {
    active = false;
    ++diskRevision;
    clearTimeout(timer);
    due = 0;
    disk = null;
    dismiss?.();
    dismiss = null;
    clearPanel();
  }
  for (const input of [mode, limit]) {
    input.addEventListener(input === mode ? 'change' : 'input', () => {
      $('storage-applied').hidden = $('storage-apply-error').hidden = true;
      controls();
    });
  }
  $('storage-refresh').onclick = () => load(false);
  $('storage-apply').onclick = () => load(true);
  const backup = $('export-backup');
  $('storage-export').onclick = () => { if (active && dialog.open) backup.click(); };
  new MutationObserver(() => { $('storage-export').disabled = backup.disabled; })
    .observe(backup, {attributes: true, attributeFilter: ['disabled']});
  dialog.addEventListener('close', clearPanel);
  document.addEventListener('visibilitychange', checkDisk);
  window.addEventListener('ochat-language', render);
  window.OchatStorage = {
    accountOpened() { reset(); active = true; checkDisk(); },
    show() { if (!status) return load(false); },
    reset
  };
})();
