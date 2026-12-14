/* Check the resources consumed by the bundler without launching the native app. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {bundle}=require('../src-tauri/tauri.conf.json');
const {definitions}=require('../node_modules/@tauri-apps/cli/config.schema.json');
const read=file=>fs.readFileSync(path.join(__dirname,'../src-tauri',file),'utf8');

test('macOS packages English and French purpose strings in both localized resource directories',()=>{
  const {files,infoPlist}=bundle.macOS;
  assert.equal(definitions.MacConfig.properties.files.additionalProperties.type,'string');
  const defaults=read(infoPlist);
  const permissions=[...defaults.matchAll(/<key>(NS\w+UsageDescription)<\/key>\s*<string>([^<]+)<\/string>/g)];
  const keys=permissions.map(([,key])=>key).sort();
  assert.deepEqual(keys,['NSCameraUsageDescription','NSLocalNetworkUsageDescription','NSMicrophoneUsageDescription']);
  for(const lang of ['en','fr']){
    const source=files['Resources/'+lang+'.lproj/InfoPlist.strings'];
    assert.equal(source,lang+'.lproj/InfoPlist.strings');
    const strings=read(source).trim().split(/\r?\n/).map(line=>{
      const match=line.match(/^"(\w+)"\s*=\s*"([^"]+)";$/);
      assert.ok(match,line);
      return match.slice(1);
    });
    assert.deepEqual(strings.map(([key])=>key).sort(),keys);
    for(const [key,explanation] of strings){
      const fallback=permissions.find(([,id])=>id===key)[2];
      if(lang==='en')assert.equal(explanation,fallback);
      else {
        assert.notEqual(explanation,fallback);
        assert.match(explanation,/votre (?:caméra|micro|réseau local)/);
      }
    }
  }
});

test('Windows setup and removal allow both supported languages',()=>{
  const {languages,displayLanguageSelector}=bundle.windows.nsis;
  const schema=definitions.NsisConfig.properties;
  assert.equal(schema.languages.items.type,'string');
  assert.equal(schema.displayLanguageSelector.type,'boolean');
  assert.deepEqual(languages,['English','French']);
  assert.equal(displayLanguageSelector,true);
});
