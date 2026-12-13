/* node scripts/qa/emoji-supplement.cjs [--screenshots]
   Offline checks of the local SVG catalogue, picker, chat and editor fonts. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const {server,fixture} = require('./visual.cjs');
const ui = path.resolve(__dirname,'../../ui');

async function catalogue(){
  const {Window} = await import('happy-dom');
  const window = new Window({url:'http://tauri.localhost/',settings:{
    enableJavaScriptEvaluation:true,suppressInsecureJavaScriptEnvironmentWarning:true
  }});
  try {
    Object.defineProperty(window.navigator,'platform',{value:'Win32'});
    for(const script of ['vendor/unicode/catalog.js','vendor/twemoji/twemoji.min.js','emoji-renderer.js']){
      window.eval(fs.readFileSync(path.join(ui,script),'utf8'));
    }
    const root = window.document.createElement('div');
    const entries = Array.from(window.OchatEmojiData,s => s[0]);
    const special = [];
    assert.equal(entries.length,3963);
    for(let i=0;i<entries.length;i+=64){
      const chunk = entries.slice(i,i+64);
      root.textContent = chunk.join(' ');
      window.OchatEmoji.render(root);
      const images = Array.from(root.querySelectorAll('img.twemoji'));
      assert.deepEqual(images.map(img => img.alt),chunk);
      assert.equal(root.textContent,chunk.join(' '));
      for(const img of images){
        const src = img.getAttribute('src');
        assert.match(src,/^vendor\/(twemoji|unicode)\/svg\/[0-9a-f-]+\.svg$/);
        assert.ok(fs.existsSync(path.join(ui,src)),src);
        const key = Array.from(img.alt.replace(/\ufe0f/g,''),c=>c.codePointAt(0).toString(16)).join('-');
        assert.equal(path.basename(src,'.svg').replaceAll('-fe0f',''),key);
        if(src.startsWith('vendor/unicode/')) special.push(img.alt);
      }
    }
    assert.equal(new Set(special).size,19);
    // Platform dispatch only. A real macOS system remains necessary to judge
    // which newly assigned characters its installed Apple Color Emoji covers.
    const mac = new Window({settings:{
      enableJavaScriptEvaluation:true,suppressInsecureJavaScriptEnvironmentWarning:true
    }});
    try {
      Object.defineProperty(mac.navigator,'platform',{value:'MacIntel'});
      mac.eval(fs.readFileSync(path.join(ui,'emoji-renderer.js'),'utf8'));
      mac.document.body.textContent = special.join('');
      mac.OchatEmoji.init();
      mac.OchatEmoji.render(mac.document.body);
      assert.equal(mac.document.documentElement.classList.contains('apple-emoji'),true);
      assert.equal(mac.document.body.querySelector('img'),null);
      assert.equal(mac.document.body.textContent,special.join(''));
    } finally { await mac.happyDOM.close(); }
    console.log('3,963 sequences use a single matching local SVG, including 19 Ochat originals');
    return special;
  } finally { await window.happyDOM.close(); }
}

async function editorAndChat(page,special){
  const tested = [...special,'👍','👍🏽','👩🏿‍🚀','✌️','✌🏾','👁️‍🗨️'];
  await page.evaluate(async emojis=>{
    const row = {room:state.room.id,channel:state.text_channel,peer:state.peers[0].id,
      type:'message',name:'Maya',id:'emoji18',timestamp:Date.now(),text:emojis.join(' '),emojis:[],mentions:[]};
    await handleEvent(row);
    const field = document.getElementById('message');
    field.value = row.text;
    field.dispatchEvent(new Event('input',{bubbles:true}));
  },tested);
  const bubble = page.locator('[data-message-id=emoji18] .bubble');
  await bubble.scrollIntoViewIfNeeded();
  await page.waitForFunction(count=>{
    const images = [...document.querySelectorAll('[data-message-id=emoji18] img.twemoji')];
    return images.length === count && images.every(img => img.complete && img.naturalWidth > 0);
  },tested.length);
  assert.equal(await bubble.textContent(),tested.join(' '));
  assert.equal(await page.inputValue('#message'),tested.join(' '));
  assert.equal(await bubble.locator('img[src^="vendor/unicode/svg/"]').count(),19);
  const results = await page.evaluate(async emojis => {
    const field = document.getElementById('message');
    const font = '36px ' + getComputedStyle(field).fontFamily;
    await document.fonts.load(font,emojis.join(''));
    const canvas = document.createElement('canvas');
    canvas.width = 100;
    canvas.height = 60;
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    ctx.font = font;
    return emojis.map(emoji=>{
      ctx.clearRect(0,0,100,60);
      ctx.fillText(emoji,0,43);
      const data = ctx.getImageData(0,0,100,60).data;
      const colors = new Map();
      for(let i=0;i<data.length;i+=4) if(data[i+3] === 255){
        const rgb = data[i]*65536 + data[i+1]*256 + data[i+2];
        colors.set(rgb,(colors.get(rgb)||0)+1);
      }
      const flat = [...colors].filter(([,n])=>n>6).sort((a,b)=>b[1]-a[1]);
      return {emoji,width:ctx.measureText(emoji).width,colors:flat.length,primary:flat[0]?.[0]};
    });
  },tested);
  for(const sample of results){
    assert.equal(sample.width,45,JSON.stringify(sample));
    assert.ok(sample.colors >= 2,JSON.stringify(sample));
  }
  for(const cp of [0x1faf9,0x1fafa]){
    const tones = results.filter(row=>row.emoji.codePointAt(0)===cp);
    assert.equal(new Set(tones.map(row=>row.primary)).size,6);
  }
  await page.fill('#message','');
}

async function picker(page,special){
  await page.click('#emoji-button');
  await page.click('#unicode-tab');
  const search = page.locator('#emoji-find');
  for(const emoji of special){
    await search.fill(emoji);
    const button = page.locator('#unicode-grid button[aria-label="'+emoji+'"]');
    await button.waitFor();
    assert.equal(await button.locator('img.twemoji').count(),1);
    await button.locator('img.twemoji').evaluate(image=>image.decode());
    assert.equal(await button.locator('img.twemoji').getAttribute('alt'),emoji);
  }
  await search.fill('🫹');
  await page.locator('#unicode-grid button[aria-label="🫹"]').press('F2');
  assert.equal(await page.locator('#unicode-grid button').count(),6);
  const selected = '🫹🏿';
  await page.locator('#unicode-grid button[aria-label="'+selected+'"]').click();
  assert.equal(await page.inputValue('#message'),selected);
  if(await page.isVisible('#emoji-dialog'))await page.keyboard.press('Escape');
}

async function screenshots(page,special){
  if(!process.argv.includes('--screenshots'))return;
  await page.evaluate(emojis=>{
    const section = document.createElement('section');
    section.id = 'qa-emoji-comparison';
    section.style.cssText = 'background:#20232b;color:#eceff4;padding:22px;position:fixed;inset:30px auto auto 30px;z-index:9999;border-radius:20px;';
    const rows = [emojis.filter(e=>![0x1faf9,0x1fafa].includes(e.codePointAt(0))),
      ...[0x1faf9,0x1fafa].map(cp=>emojis.filter(e=>e.codePointAt(0)===cp))];
    for(const native of [false,true]){
      const title = document.createElement('h2');
      title.textContent = native ? 'Champs de saisie · COLR' : 'Messages et sélecteur · SVG';
      title.style.cssText = 'font:600 16px system-ui;padding:8px 12px;color:#e0e5f3';
      section.append(title);
      for(const row of rows){
        const line = document.createElement('div');
        line.style.cssText = 'display:flex;gap:8px;font-size:42px;';
        for(const emoji of row){
          const tile = document.createElement('div');
          tile.style.cssText = 'height:70px;width:78px;display:grid;place-items:center';
          const item = document.createElement(native ? 'input':'span');
          item.textContent = emoji;
          if(native){
            item.value = emoji;
            item.readOnly = true;
            item.style.cssText = 'border:0;background:transparent;text-align:center;padding:0;width:78px;height:70px;font-size:42px;';
            item.style.fontFamily = getComputedStyle(document.getElementById('message')).fontFamily;
          }
          tile.append(item);
          line.append(tile);
        }
        section.append(line);
      }
    }
    document.body.append(section);
    OchatEmoji.render(section);
  },special);
  const section = page.locator('#qa-emoji-comparison');
  await section.locator('img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
  await section.screenshot({path:path.resolve(__dirname,'../../releases/reports/emoji-supplement/overview.png')});
}

(async()=>{
  const special = await catalogue();
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({channel:process.env.OCHAT_QA_BROWSER || 'msedge',headless:true});
    const page = await browser.newPage({viewport:{width:1180,height:800},reducedMotion:'reduce',locale:'fr-FR'});
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
    await page.addInitScript(fixture,'dark');
    await page.goto(origin);
    await page.waitForFunction(()=>document.body.dataset.qaReady === 'true');
    await editorAndChat(page,special);
    await picker(page,special);
    await screenshots(page,special);
    assert.deepEqual(errors,[]);
    console.log('19 additional emoji verified in Edge, with all thumb tones and existing sequences');
  } finally { await browser?.close();server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
