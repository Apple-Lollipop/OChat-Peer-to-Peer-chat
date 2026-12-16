/* One native route shared by the call, voice previews and received notes.
   Never start playback, request the microphone or change a route on render
   of a voice message. A live call always owns its route. */
(() => {
  if (!window.OchatMobile) return;
  const notes = new WeakMap();
  let api, dock, room = null, session = null, switching = null, note = null, pending = Promise.resolve();
  const route = (room, speaker, automatic = false) => {
    // Order teardown before a rapid redial, channel switch or second note.
    const result = pending.then(() => api.invoke('set_audio_route', {room,speaker,automatic}));
    pending = result.catch(() => {});
    return result;
  };
  function paint(button, output) {
    const speaker = output === 'speaker';
    const title = speaker
      ? uiCopy('Turn off speakerphone','Désactiver le haut-parleur')
      : uiCopy('Turn on speakerphone','Activer le haut-parleur');
    button.dataset.output = output;
    button.setAttribute('aria-pressed',String(speaker));
    button.title = title;
    button.setAttribute('aria-label',title);
  }
  function create(media) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary speaker-button';
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4 6 8H3v8h3l5 4V4Z"/><path class="output-loud" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="output-quiet" d="M15 10a3 3 0 0 1 0 4"/></svg>';
    paint(button,'speaker');
    button.onclick = async () => {
      if (button.disabled) return;
      const speaker = button.dataset.output !== 'speaker';
      if (media && media !== note) {
        // A paused note can be switched to private listening before Play.
        button.dataset.explicit = 'true';
        paint(button,speaker ? 'speaker' : 'receiver');
        return;
      }
      const owner = room;
      button.disabled = true;
      try {
        const output = await route(owner,speaker);
        if (room !== owner || (media && media !== note)) return;
        if (media) button.dataset.explicit = 'true';
        paint(button,output);
      } catch (error) {
        if (media && !speaker) release(media);
        api.toast(error);
      }
      finally { button.disabled = false; }
    };
    return button;
  }
  function release(media) {
    if (!media || note !== media) return;
    note = null;
    media.pause();
    if (!room) route(null,null).catch(() => {});
  }
  function attach(media, before) {
    const button = create(media);
    if (media.id === 'voice-message-preview') button.id = 'voice-preview-speaker';
    before.before(button);
    notes.set(media,button);
    for (const event of ['pause','ended','error','emptied']) {
      media.addEventListener(event,() => { if (media.paused) release(media); });
    }
  }
  async function play(media) {
    const button = notes.get(media);
    if (!button) return media.play();
    if (room) throw Error(uiCopy('Leave voice before playing a voice message.','Quittez le vocal avant d’écouter un message vocal.'));
    if (note && note !== media) release(note);
    note = media;
    const src = media.src;
    try {
      const automatic = !button.dataset.explicit;
      const output = await route(null,automatic || button.dataset.output === 'speaker',automatic);
      if (note !== media || room || media.src !== src || !media.isConnected || document.hidden) {
        if (media.src === src || !media.getAttribute('src')) release(media);
        return;
      }
      paint(button,output);
      await media.play();
    } catch (error) { release(media); throw error; }
  }
  function voiceKey(voice) {
    return voice?.room ? [voice.room.id,voice.voice_channel,voice.voice_session,voice.call?.id].join('/') : null;
  }
  function resume(voice,output) {
    // Reusing the existing route avoids switching private audio to speaker
    // and disturbing the native call when only the document was reloaded.
    if (!api || !voice?.voice || !voice.room) return;
    session = voiceKey(voice);
    room = voice.room.id;
    paint(dock,output);
  }
  function sync(voice) {
    const next = voice?.room?.id || null;
    const key = voiceKey(voice);
    if (!api || session === key) return;
    session = key;
    if (note) release(note);
    if (room) route(room,null).catch(() => {});
    room = next;
    if (!room) return;
    // The core closes the old worker before it opens a new channel. Keep
    // private listening across that transition, even if a stop event arrives.
    const quiet = switching?.room === next && switching.channel === voice.voice_channel && switching.quiet;
    switching = null;
    paint(dock,quiet ? 'receiver' : 'speaker');
    route(room,!quiet,!quiet).then(output => {
      if (session === key) paint(dock,output);
    },error => { if (session === key) api.toast(error); });
  }
  function prepareSwitch(target, channel) {
    switching = room && target ? {room:target,channel,quiet:dock.dataset.output !== 'speaker'} : null;
  }
  function init(callbacks) {
    api = callbacks;
    dock = create(null);
    dock.id = 'speaker-button';
    document.querySelector('#voice-bar .visual-controls').append(dock);
    window.addEventListener('ochat-language',() => {
      for (const button of document.querySelectorAll('.speaker-button')) paint(button,button.dataset.output);
    });
    document.addEventListener('visibilitychange',() => { if (document.hidden) release(note); });
    window.addEventListener('pagehide',() => release(note));
  }
  function changed({output,disconnected}) {
    if (room) paint(dock,output);
    else if (note && disconnected) release(note);
    else if (note) paint(notes.get(note),output);
  }
  window.OchatMobileVoice = Object.freeze({init,sync,resume,prepareSwitch,attach,play,release,changed,stopPlayback:() => release(note)});
})();
