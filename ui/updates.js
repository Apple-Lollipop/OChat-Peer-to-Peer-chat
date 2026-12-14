/* Metadata checks only; release downloads remain in the user's browser. */
(() => {
  const RELEASES = 'https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/releases/latest';
  let api, checked = false, pending = null, epoch = 0, queuedNotice = false, retry;
  const t = (value) => window.OchatI18n?.t(value) ?? value;
  function dismiss() {
    queuedNotice = false;
    if (notice.open) notice.close();
    notice.hidden = true;
  }
  function showNotice() {
    if (!queuedNotice || notice.open || !api.context().unlocked) return;
    // The top layer of a modal settings window obscures all ordinary banners.
    // Avoid interrupting another task, such as a recovery key or incoming call.
    if ([...document.querySelectorAll('dialog[open]')].some(d =>
        d.id !== 'settings-dialog' && d.matches(':modal'))) return;
    notice.hidden = false;
    notice.showModal();
    queuedNotice = false;
  }
  let status, checkedAt, checkButton, automatic, releaseButton, notice, noticeText;
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const valid = (generation, requestEpoch) => {
    const context = api.context();
    return context.unlocked && context.generation === generation && epoch === requestEpoch;
  };
  function revealResult() {
    // Keep a manual check and its response together, unless the user has moved on.
    const pane = checkButton.closest('.settings-content');
    if (!pane) return;
    const button = checkButton.getBoundingClientRect(), bounds = pane.getBoundingClientRect();
    if (!button.height || button.bottom <= bounds.top || button.top >= bounds.bottom) return;
    (checkedAt.hidden ? status : checkedAt).scrollIntoView({block: 'nearest'});
  }
  async function openRelease() {
    if (!api.context().unlocked) return;
    const generation = api.context().generation, requestEpoch = epoch;
    dismiss();
    try { await api.openExternalLink(RELEASES); }
    catch (error) {
      if (!valid(generation, requestEpoch)) return;
      status.textContent = t('Unable to open GitHub. Try again.');
      api.toast(error);
    }
  }
  async function check(manual = false, retried = false) {
    const context = api.context();
    if (!context.unlocked || pending || (!manual && (checked || context.settings?.automatic_update_checks === false))) return;
    clearTimeout(retry);
    checked = true;
    dismiss();
    releaseButton.hidden = true;
    const generation = context.generation, requestEpoch = epoch;
    checkButton.disabled = true;
    status.textContent = t('Checking for updates…');
    status.setAttribute('aria-busy', 'true');
    // Keep the last confirmed result while retrying or after a network error.
    if (manual) revealResult();
    const request = Promise.resolve().then(() => api.invoke('check_for_updates'));
    pending = request;
    try {
      const result = await request;
      if (!valid(generation, requestEpoch)) return;
      if (typeof result?.available !== 'boolean' || !result.current || (result.available && !result.latest))
        throw Error('Invalid update information');
      const time = new Date();
      checkedAt.dateTime = time.toISOString();
      checkedAt.textContent = t('Last successful check at {time}').replace('{time}',time.toLocaleTimeString(document.documentElement.lang || undefined));
      checkedAt.hidden = false;
      releaseButton.hidden = !result.available;
      if (result.available) {
        status.textContent = t('Ochat {latest} is available. You have {current}.').replace('{latest}', result.latest).replace('{current}', result.current);
        noticeText.textContent = status.textContent;
        queuedNotice = true;
        showNotice();
      } else {
        status.textContent = !result.latest ? t('No published release is available yet.')
          : result.latest === result.current ? t('Ochat {current} is up to date.').replace('{current}',result.current)
          : t('No newer version. Installed {current} · GitHub {latest}').replace('{current}',result.current).replace('{latest}',result.latest);
        notice.hidden = true;
      }
    } catch (error) {
      if (!valid(generation, requestEpoch)) return;
      const limited = String(error).includes('GitHub rate limit');
      status.textContent = t(limited ? 'GitHub request limit reached. Try again later.' : manual
        ? 'Could not check for updates. Check your connection and try again later.'
        : 'Update check unavailable. You can retry here.');
      // A Tor connection may still be starting just after unlock. Retry once.
      if (!manual && !retried && !limited && context.settings?.tor_enabled) {
        retry = setTimeout(() => {
          if (!valid(generation, requestEpoch) || api.context().settings?.automatic_update_checks === false) return;
          checked = false;
          check(false, true);
        }, 30000);
      }
    } finally {
      if (pending === request) pending = null;
      if (valid(generation, requestEpoch)) {
        checkButton.disabled = false;
        status.removeAttribute('aria-busy');
        if (manual) revealResult();
      }
    }
  }
  function init(callbacks) {
    api = callbacks;
    const section = node('section', '', 'update-settings');
    section.id = 'update-settings';
    const version = node('p', 'Ochat', 'field-hint');
    version.id = 'installed-version';
    status = node('p', '', 'field-hint'); status.id = 'update-status'; status.setAttribute('role', 'status');
    checkedAt = node('time', '', 'field-hint'); checkedAt.id = 'update-checked-at'; checkedAt.hidden = true;
    automatic = node('input'); automatic.type = 'checkbox'; automatic.id = 'automatic-update-checks';
    const label = node('label', '', 'checkbox-row');
    label.append(automatic, node('span', 'Check for updates after unlocking'));
    checkButton = node('button', 'Check for updates', 'secondary'); checkButton.type = 'button'; checkButton.id = 'check-for-updates';
    checkButton.onclick = () => check(true);
    releaseButton = node('button', 'View latest release', 'text-button'); releaseButton.type = 'button'; releaseButton.hidden = true; releaseButton.onclick = openRelease;
    section.append(node('h3', 'App updates'), version, label, node('p', 'Checks GitHub for a new stable version. Uses Ochat’s Tor connection when enabled. Downloads and installation are manual.', 'field-hint'), checkButton, releaseButton, status, checkedAt);
    document.querySelector('[data-settings-panel="account"]').append(section);
    notice = node('dialog', '', 'update-notice'); notice.id = 'update-notice'; notice.hidden = true;
    notice.setAttribute('aria-labelledby', 'update-title');
    notice.setAttribute('aria-describedby', 'update-description');
    notice.addEventListener('close', () => { if (!notice.open) notice.hidden = true; });
    document.addEventListener('close', () => { if (queuedNotice) queueMicrotask(showNotice); }, true);
    noticeText = node('p'); noticeText.id = 'update-description';
    const later = node('button', 'Stay on this version', 'secondary'); later.type = 'button'; later.onclick = dismiss; later.autofocus = true;
    const open = node('button', 'Open GitHub', 'primary'); open.type = 'button'; open.onclick = openRelease;
    const actions = node('div', '', 'update-actions'); actions.append(later, open);
    const title = node('h2', 'Update available'); title.id = 'update-title';
    notice.append(title, noticeText, actions); document.body.append(notice);
    api.invoke('app_version').then(value => { if(value)version.textContent = `Ochat ${value}`; }).catch(() => {});
  }
  window.OchatUpdates = {
    init,
    accountOpened: () => check(),
    fill: settings => { automatic.checked = settings.automatic_update_checks !== false; },
    read: () => ({ automatic_update_checks: automatic.checked }),
    reset: () => {
      epoch++; pending = null; checked = false;
      clearTimeout(retry);
      checkedAt.hidden = true; checkedAt.textContent = ''; checkedAt.removeAttribute('datetime');
      dismiss(); status.removeAttribute('aria-busy'); noticeText.textContent = ''; status.textContent = '';
      releaseButton.hidden = true; checkButton.disabled = false;
    }
  };
})();
