const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  prepare, configureManifest, environment, linkDenied, buildPlan, requireUnsigned, checkReleaseEntries
} = require('../scripts/android/build.cjs');
const config = require('../src-tauri/tauri.android.conf.json');
const capability = require('../src-tauri/capabilities/android-main.json');

const xml = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET" />
  <application android:label="Ochat"><activity android:name=".MainActivity" /></application>
</manifest>`;

test('regenerating the Android manifest preserves the template and protects the local account', t => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'ochat-android-'));
  t.after(() => fs.rmSync(project, { recursive:true, force:true }));
  const main = path.join(project, 'app/src/main');
  fs.mkdirSync(main, { recursive:true });
  const kotlin = path.join(main,'java/app/ochat/mobile');
  fs.mkdirSync(kotlin, {recursive:true});
  const activity = path.join(kotlin,'MainActivity.kt');
  fs.writeFileSync(activity, '    super.onCreate(savedInstanceState)\n');
  const file = path.join(main, 'AndroidManifest.xml');
  fs.writeFileSync(file, xml);
  fs.writeFileSync(path.join(project,'app/build.gradle.kts'), 'applicationId = "app.ochat.mobile"\nminSdk = 26');
  prepare(project);
  const result = fs.readFileSync(file, 'utf8');
  prepare(project);
  assert.equal(fs.readFileSync(file, 'utf8'), result);
  assert.equal(fs.readFileSync(activity,'utf8'), '    super.onCreate(savedInstanceState)\n    applyOchatInsets()\n');
  assert.ok(fs.existsSync(path.join(kotlin,'OchatInsets.kt')));
  for (const plugin of ['Network','Audio','Documents','Notifications','Projection']) {
    assert.ok(fs.existsSync(path.join(kotlin,'Ochat'+plugin+'Plugin.kt')),plugin);
  }
  assert.ok(fs.existsSync(path.join(kotlin, 'OchatCallService.kt')));
  for (const permission of ['CAMERA','RECORD_AUDIO','MODIFY_AUDIO_SETTINGS','POST_NOTIFICATIONS','FOREGROUND_SERVICE_SPECIAL_USE','FOREGROUND_SERVICE_MEDIA_PROJECTION','FOREGROUND_SERVICE_MICROPHONE']) {
    assert.equal(result.split('android.permission.'+permission+'"').length,2);
  }
  assert.doesNotMatch(result,/READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|MANAGE_EXTERNAL_STORAGE|READ_MEDIA_/);
  assert.match(result,/OchatProjectionService" android:exported="false".*android:foregroundServiceType="mediaProjection"/);
  assert.match(result,/OchatCallService" android:exported="false" android:stopWithTask="true" android:foregroundServiceType="microphone"/);
  assert.match(result,/OchatConnectionService" android:exported="false".*android:foregroundServiceType="specialUse"/);
  assert.match(result,/android.hardware.camera" android:required="false"/);
  assert.match(result, /android:label="Ochat"/);
  assert.match(result, /android:allowBackup="false"/);
  assert.match(result, /android:dataExtractionRules="@xml\/ochat_extraction_rules"/);
  assert.match(result, /android:windowSoftInputMode="adjustResize"/);
  assert.match(result, /android:configChanges="[^"]*density"/);
  const withFlags = configureManifest(xml.replace('<activity ', '<activity android:configChanges="orientation|screenSize" '));
  assert.match(withFlags, /android:configChanges="orientation\|screenSize\|density"/);
  assert.equal(result.match(/android.permission.ACCESS_NETWORK_STATE/g).length, 1);
  assert.equal(result.match(/android.permission.ACCESS_LOCAL_NETWORK/g).length, 1);
  assert.ok(fs.existsSync(path.join(main,'res/mipmap-anydpi-v26/ic_launcher.xml')));
  const rules = fs.readFileSync(path.join(main,'res/xml/ochat_extraction_rules.xml'), 'utf8');
  for (const section of ['cloud-backup','device-transfer']) {
    const body = rules.split('<' + section + '>')[1].split('</' + section + '>')[0];
    assert.match(body, /<exclude domain="file" path="\."/);
  }
  assert.throws(() => configureManifest(xml.replace('<application ', '<application android:allowBackup="true" ')), /Conflicting/);
  assert.throws(() => configureManifest('<manifest/>'), /INTERNET/);
});

test('Windows packaging can only recover from a denied link on the requested ABI', () => {
  const reason = 'Failed to create a symbolic link to jniLibs/arm64-v8a/libochat_lib.so\n' +
    'Creation symbolic link is not allowed for this system.';
  assert.equal(linkDenied(reason, 'arm64-v8a'), true);
  assert.equal(linkDenied(reason, 'x86_64'), false);
  assert.equal(linkDenied('target x86_64\n' + reason, 'x86_64'), false);
  assert.equal(linkDenied(reason.replaceAll('/', '\\\\'), 'arm64-v8a'), true);
  assert.equal(linkDenied('error: could not compile ochat', 'x86_64'), false);
  assert.equal(linkDenied(reason.replace('libochat_lib.so','libc++_shared.so'), 'arm64-v8a'), false);
});

test('debug keeps the emulator default and the optional ARM64 APK', () => {
  assert.equal(buildPlan('init'), null);
  const emulator = buildPlan('apk');
  assert.deepEqual(emulator.tauri, [
    'build','--ci','--debug','--apk','--split-per-abi','--target','x86_64','--','--locked'
  ]);
  assert.deepEqual(emulator.gradle, [
    ':app:packageX86_64Debug','--rerun',':app:assembleX86_64Debug',
    '-x',':app:rustBuildX86_64Debug','--console=plain'
  ]);
  const arm = buildPlan('apk','aarch64');
  assert.equal(arm.abi, 'arm64-v8a');
  assert.equal(arm.profile, 'debug');
  assert.ok(arm.gradle.includes(':app:assembleArm64Debug'));
  assert.ok(!arm.tauri.includes('--aab'));
});

test('personal previews use optimized Rust and keep the existing test package for both architectures', () => {
  for(const target of ['aarch64','x86_64']){
    const plan = buildPlan('preview',target);
    assert.equal(plan.profile,'release');
    assert.deepEqual(plan.tauri,['build','--ci','--apk','--split-per-abi','--target',target,'--','--locked']);
    assert.deepEqual(plan.gradle,buildPlan('apk',target).gradle);
    assert.equal(plan.abi,buildPlan('apk',target).abi);
  }
  assert.throws(()=>buildPlan('preview','unknown'));
});

test('unsigned release builds the ARM64 APK and bundle on both packaging paths', () => {
  const release = buildPlan('release');
  assert.equal(release.target, 'aarch64');
  assert.equal(release.abi, 'arm64-v8a');
  assert.equal(release.profile, 'release');
  assert.deepEqual(release.tauri, [
    'build','--ci','--apk','--aab','--split-per-abi','--target','aarch64','--','--locked'
  ]);
  assert.deepEqual(release.gradle, [
    ':app:packageArm64Release','--rerun',':app:assembleArm64Release',':app:bundleArm64Release',
    '-x',':app:rustBuildArm64Release','--console=plain'
  ]);
  assert.throws(() => buildPlan('release','x86_64'), /android:release/);
  assert.throws(() => buildPlan('release','aarch64','--debug'), /android:release/);
  assert.throws(() => buildPlan('publish'), /android:release/);
});

test('unsigned release rejects Gradle signing overrides without printing values', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ochat-release-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'app'));
  const gradle = path.join(dir,'app/build.gradle.kts');
  fs.writeFileSync(gradle,'getByName("release") { optimization { enable = true } }');
  assert.doesNotThrow(() => requireUnsigned(dir,{}));
  const signing = 'android.injected.signing.store.password';
  for (const env of [{['ORG_GRADLE_PROJECT_' + signing]:'synthetic'}, {GRADLE_OPTS:'-P' + signing + '=synthetic'}]) {
    assert.throws(() => requireUnsigned(dir,env), err => /signing/.test(err.message) && !err.message.includes('synthetic'));
  }
  fs.writeFileSync(gradle,'signingConfig = signingConfigs.getByName("release")');
  assert.throws(() => requireUnsigned(dir,{}), /signing/);
});

test('release output checks require the proper ARM64 library and reject JAR signatures', () => {
  const lib = 'lib/arm64-v8a/libochat_lib.so';
  const apk = ['AndroidManifest.xml',lib];
  const bundle = ['base/manifest/AndroidManifest.xml','base/' + lib];
  assert.doesNotThrow(() => checkReleaseEntries(apk,false));
  assert.doesNotThrow(() => checkReleaseEntries(bundle,true));
  assert.throws(() => checkReleaseEntries(apk,true), /manifest/);
  assert.throws(() => checkReleaseEntries(['AndroidManifest.xml'],false), /ABI/);
  assert.throws(() => checkReleaseEntries([...apk,'lib/x86_64/libochat_lib.so'],false), /ABI/);
  assert.throws(() => checkReleaseEntries([...bundle,'META-INF/UPLOAD.SF'],true), /signature/);
  assert.throws(() => checkReleaseEntries([...apk,'META-INF/CERT.RSA'],false), /signature/);
});

test('native dependencies resolve the same NDK without modifying the parent environment', t => {
  const sdk = fs.mkdtempSync(path.join(os.tmpdir(), 'ochat-sdk-'));
  t.after(() => fs.rmSync(sdk, { recursive:true, force:true }));
  const env = { ANDROID_HOME:sdk, JAVA_HOME:'jdk', PATH:'other' };
  assert.throws(() => environment(env), /NDK/);
  for (const version of ['28.2','28.10']) {
    const cmake = path.join(sdk,'ndk',version,'build/cmake');
    fs.mkdirSync(cmake, { recursive:true });
    fs.writeFileSync(path.join(cmake,'android.toolchain.cmake'), '');
  }
  const android = environment(env);
  assert.equal(android.ANDROID_NDK_HOME, path.join(sdk,'ndk','28.10'));
  assert.equal(android.NDK_HOME, android.ANDROID_NDK_HOME);
  assert.equal(android.ANDROID_PLATFORM, 'android-26');
  assert.equal(env.ANDROID_NDK_HOME, undefined);
  assert.equal(env.PATH, 'other');
});

test('Android has one local window and only the event listener capability', () => {
  assert.deepEqual(config.app.windows.map(w => w.label), ['main']);
  assert.deepEqual(config.app.security.capabilities, [capability.identifier]);
  assert.deepEqual(capability.platforms, ['android']);
  assert.deepEqual(capability.windows, ['main']);
  assert.deepEqual(capability.permissions, ['core:event:allow-listen','core:event:allow-unlisten']);
  assert.equal(capability.remote, undefined);
  assert.equal(config.app.windows[0].useHttpsScheme, true);
  assert.match(config.app.security.csp, /connect-src ipc: https:\/\/ipc.localhost;/);
});
