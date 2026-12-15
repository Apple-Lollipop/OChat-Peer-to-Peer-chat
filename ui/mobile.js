/* The iOS flag is supplied by the packaged client before this script loads.
   Permissions and command registration are enforced independently in Rust. */
(() => {
  const ios = window.__OCHAT_IOS__ === true;
  if (!ios && !window.OchatAndroid) return;
  const root = document.documentElement;
  root.classList.add('ochat-mobile');
  window.OchatMobile = Object.freeze({
    // Text-only messages still support a separate one-to-one audio call.
    ios, textOnly:ios,
    hiddenSections:new Set(ios ? ['shortcuts','audio','notifications','storage'] : ['shortcuts'])
  });
  if (ios) {
    root.classList.add('ochat-ios');
    document.querySelector('meta[name=viewport]').content += ',viewport-fit=cover,interactive-widget=resizes-content';
  }

  document.addEventListener('DOMContentLoaded', () => {
    const get = id => document.getElementById(id);
    const message = get('message');
    message.enterKeyHint = 'enter';
    // Keep focus on the editor while tapping Send.
    // Cancel mousedown only. Canceling pointerdown suppresses taps in WebKit.
    get('send-button').addEventListener('mousedown', event => event.preventDefault());

    // Some WebViews resize only the visual viewport for the keyboard. Leave
    // pinch zoom independent and preserve the reader's place in older history.
    const visual = window.visualViewport;
    function resize() {
      if (!visual || Math.abs(visual.scale - 1) > 0.01) return;
      const height = Math.round(Math.min(innerHeight, visual.height));
      const timeline = get('timeline');
      const latest = timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop < 24;
      root.style.setProperty('--mobile-height', height + 'px');
      if (ios) root.style.setProperty('--ios-offset', Math.max(0, Math.round(visual.offsetTop)) + 'px');
      if (latest) timeline.scrollTop = timeline.scrollHeight;
      const input = document.activeElement;
      if (input && input.matches('input,textarea') && input !== message) {
        input.scrollIntoView({block:'nearest'});
      }
    }
    if (visual) visual.addEventListener('resize', resize);
    if (ios && visual) {
      // WKWebView can pan its visual viewport to a focused field without
      // changing the layout viewport, especially after an orientation change.
      visual.addEventListener('scroll', resize);
      window.addEventListener('resize', resize);
      window.addEventListener('pageshow', resize);
    }
    resize();

    // Use a single history entry whenever Back has an in-app destination.
    // Keep room IDs, drafts and login data out of WebView history entirely.
    let stack = [...document.querySelectorAll('dialog[open]')], returning = false;
    const auth = get('auth-dialog');
    const panels = () => stack.filter(dialog => dialog.open && dialog.isConnected &&
      dialog !== auth && (dialog.id !== 'navigation-dialog' || dialog.matches(':modal')));
    const inChat = () => document.body.dataset.homeOpen === 'false';
    function syncBack() {
      if (returning) return;
      const needed = auth.open ? !get('auth-back').hidden : panels().length > 0 || inChat();
      const pushed = history.state && history.state.ochatBack;
      if (needed && !pushed) history.pushState({ochatBack:true}, '');
      else if (!needed && pushed) {
        returning = true;
        history.back();
      }
    }
    new MutationObserver(changes => {
      for (const {target} of changes) {
        if (!(target instanceof HTMLDialogElement)) continue;
        stack = stack.filter(dialog => dialog !== target && dialog.isConnected);
        if (target.open) stack.push(target);
      }
      syncBack();
    }).observe(document.body, {subtree:true, attributes:true, attributeFilter:['open','data-home-open','data-mode']});
    window.addEventListener('popstate', () => {
      if (returning) returning = false;
      else if (auth.open) get('auth-back').click();
      else {
        const dialog = panels().at(-1);
        if (dialog) {
          // Respect dialogs which veto cancellation, e.g. first recovery key.
          if (dialog.dispatchEvent(new Event('cancel', {cancelable:true}))) dialog.close();
        } else if (inChat()) get('friends-button').click();
      }
      syncBack();
    });
    syncBack();
  });
})();
