// Tauri's generated Android Studio project is local to the checkout.
// Apply our Android settings on both first initialization and subsequent builds.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const config = require('../../src-tauri/tauri.android.conf.json');
const root = path.resolve(__dirname, '../..');
const native = path.join(root, 'src-tauri');
const project = path.join(native, 'gen', 'android');

function configureManifest(xml) {
  const internet = /<uses-permission\s+android:name="android\.permission\.INTERNET"\s*\/>/;
  if (!internet.test(xml)) throw Error('Missing INTERNET permission in the Tauri manifest');
  for (const permission of [
    'ACCESS_NETWORK_STATE','ACCESS_LOCAL_NETWORK','POST_NOTIFICATIONS',
    'FOREGROUND_SERVICE','FOREGROUND_SERVICE_SPECIAL_USE','FOREGROUND_SERVICE_MEDIA_PROJECTION',
    'FOREGROUND_SERVICE_MICROPHONE',
    'RECORD_AUDIO','MODIFY_AUDIO_SETTINGS','CAMERA'
  ]) {
    if (!xml.includes('"android.permission.' + permission + '"')) {
      xml = xml.replace(internet, '$&\n    <uses-permission android:name="android.permission.' + permission + '" />');
    }
  }
  for (const feature of ['microphone', 'camera', 'camera.autofocus']) {
    const name = 'android.hardware.' + feature;
    if (!xml.includes('android:name="' + name + '"')) {
      xml = xml.replace(internet, '$&\n    <uses-feature android:name="' + name + '" android:required="false" />');
    }
  }
  const service = (name, type, body = '') => {
    const fullName = config.identifier + '.' + name;
    if (!xml.includes('android:name="' + fullName + '"')) {
      xml = xml.replace('</application>', '<service android:name="' + fullName +
        '" android:exported="false" android:stopWithTask="true" android:foregroundServiceType="' +
        type + '">' + body + '</service>\n    </application>');
    }
  };
  service('OchatConnectionService','specialUse',
    '<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="User-initiated active peer-to-peer Ochat messaging session without a push server" />');
  service('OchatProjectionService','mediaProjection');
  service('OchatCallService','microphone');
  function attribute(tag, key, value) {
    const match = xml.match(new RegExp('<' + tag + '\\s[^>]*>'));
    if (!match) throw Error('Missing Android ' + tag);
    const attr = 'android:' + key + '="' + value + '"';
    const current = match[0].match(new RegExp('android:' + key + '\\s*=\\s*"[^"]*"'));
    if (current && current[0] !== attr) throw Error('Conflicting Android attribute ' + key);
    const indent = tag === 'activity' ? '            ' : '        ';
    if (!current) xml = xml.replace(match[0], text => text.replace('<' + tag, '<' + tag + '\n' + indent + attr));
  }
  attribute('application', 'allowBackup', 'false');
  attribute('application', 'dataExtractionRules', '@xml/ochat_extraction_rules');
  attribute('activity', 'windowSoftInputMode', 'adjustResize');
  // Keep the WebView attached to its unlocked Rust session when Android
  // changes display density, just as on a resize or rotation.
  xml = xml.replace(/<activity\s[^>]*>/, tag => {
    const configChanges = /android:configChanges\s*=\s*"([^"]*)"/;
    if (!configChanges.test(tag)) return tag.replace('<activity', '<activity android:configChanges="density"');
    return tag.replace(configChanges, (attr, flags) => flags.split('|').includes('density')
      ? attr : 'android:configChanges="' + [flags,'density'].filter(Boolean).join('|') + '"');
  });
  return xml;
}

function prepare(dir) {
  const gradle = fs.readFileSync(path.join(dir, 'app/build.gradle.kts'), 'utf8');
  if (!gradle.includes('applicationId = "' + config.identifier + '"') ||
      !gradle.includes('minSdk = ' + config.bundle.android.minSdkVersion)) {
    throw Error('Unexpected Android project or SDK level. Check src-tauri/gen/android before regenerating it.');
  }
  const main = path.join(dir, 'app/src/main');
  const manifest = path.join(main, 'AndroidManifest.xml');
  const original = fs.readFileSync(manifest, 'utf8');
  const updated = configureManifest(original);
  const kotlin = path.join(main, 'java', ...config.identifier.split('.'));
  const activity = path.join(kotlin, 'MainActivity.kt');
  const source = fs.readFileSync(activity, 'utf8');
  const onCreate = 'super.onCreate(savedInstanceState)';
  if (!source.includes(onCreate)) throw Error('Unexpected Tauri MainActivity. Check the Android inset hook.');
  for (const file of ['OchatInsets.kt', 'OchatNetworkPlugin.kt', 'OchatDocumentsPlugin.kt',
    'OchatNotificationsPlugin.kt', 'OchatAudioPlugin.kt', 'OchatCallService.kt', 'OchatProjectionPlugin.kt']) {
    fs.copyFileSync(path.join(native, 'android', file), path.join(kotlin, file));
  }
  if (!source.includes('applyOchatInsets()')) {
    fs.writeFileSync(activity, source.replace(onCreate, onCreate + '\n    applyOchatInsets()'));
  }
  fs.mkdirSync(path.join(main, 'res/xml'), { recursive: true });
  fs.cpSync(path.join(native, 'icons/android'), path.join(main, 'res'), { recursive:true });
  fs.copyFileSync(path.join(native, 'android/ochat_extraction_rules.xml'),
    path.join(main, 'res/xml/ochat_extraction_rules.xml'));
  if (original !== updated) fs.writeFileSync(manifest, updated);
}

function environment(env) {
  const e = { ...env };
  const windows = process.platform === 'win32';
  e.ANDROID_HOME ||= e.ANDROID_SDK_ROOT || (windows && path.join(e.LOCALAPPDATA, 'Android/Sdk'));
  if (!e.ANDROID_HOME || !fs.existsSync(e.ANDROID_HOME)) throw Error('Android SDK missing. Set ANDROID_HOME (docs/ANDROID.md).');
  if (windows) e.JAVA_HOME ||= path.join(e.ProgramFiles, 'Android/Android Studio/jbr');
  const latest = folder => {
    const parent = path.join(e.ANDROID_HOME, folder);
    if (!fs.existsSync(parent)) return;
    const version = fs.readdirSync(parent).filter(name => /^\d+(\.\d+)+$/.test(name))
      .sort((a,b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
    if (version) return path.join(parent, version);
  };
  e.NDK_HOME ||= e.ANDROID_NDK_HOME || latest('ndk');
  if (!e.NDK_HOME || !fs.existsSync(path.join(e.NDK_HOME, 'build/cmake/android.toolchain.cmake'))) {
    throw Error('Android NDK missing. Install NDK (Side by side) or set NDK_HOME.');
  }
  // opusic-sys uses ANDROID_NDK_HOME independently of Tauri's NDK_HOME.
  e.ANDROID_NDK_HOME = e.NDK_HOME;
  e.ANDROID_PLATFORM = 'android-' + config.bundle.android.minSdkVersion;
  const cmake = latest('cmake');
  const extra = [e.JAVA_HOME && path.join(e.JAVA_HOME, 'bin'), cmake && path.join(cmake, 'bin'),
    path.join(e.ANDROID_HOME, 'platform-tools')].filter(Boolean);
  const pathKey = Object.keys(e).find(key => key.toLowerCase() === 'path') || 'PATH';
  e[pathKey] = [...extra, e[pathKey]].join(path.delimiter);
  return e;
}

// cargo-mobile2 links the compiled .so into jniLibs. Windows can deny
// symlinks even when the SDK works. Only recover from that particular failure.
function linkDenied(log, abi) {
  return log.includes('Creation symbolic link is not allowed for this system') &&
    log.split('\n').some(line => line.includes('Failed to create a symbolic link') &&
      line.replace(/\\+/g, '/').includes('jniLibs/' + abi + '/libochat_lib.so'));
}

function buildPlan(action, target = action === 'release' ? 'aarch64' : 'x86_64', ...extra) {
  const release = action === 'release';
  const preview = action === 'preview';
  if (!['init','apk','release','preview'].includes(action) || !['x86_64','aarch64'].includes(target) ||
      (release && target !== 'aarch64') || extra.length) {
    throw Error('Use npm run android:init, npm run android:apk -- [x86_64|aarch64], npm run android:preview -- [x86_64|aarch64] or npm run android:release');
  }
  if (action === 'init') return null;
  const abi = target === 'x86_64' ? 'x86_64' : 'arm64-v8a';
  const variant = (target === 'x86_64' ? 'X86_64' : 'Arm64') + (release ? 'Release' : 'Debug');
  return {
    // A personal preview uses the same local debug signature and application
    // ID as the emulator APK, with optimized audio/video code from Rust.
    target, abi, profile:release || preview ? 'release' : 'debug',
    tauri:['build', '--ci', ...(release ? ['--apk', '--aab'] : preview ? ['--apk'] : ['--debug', '--apk']),
      '--split-per-abi', '--target', target, '--', '--locked'],
    // Repack from scratch to avoid retaining unused space from a previous .so.
    gradle:[':app:package' + variant, '--rerun', ':app:assemble' + variant,
      ...(release ? [':app:bundle' + variant] : []),
      '-x', ':app:rustBuild' + variant, '--console=plain']
  };
}

function packageOnWindows(env, plan) {
  const {target, abi, profile} = plan;
  const filename = 'libochat_lib.so';
  const source = path.resolve(root, env.CARGO_TARGET_DIR || 'target', target + '-linux-android', profile, filename);
  const dest = path.join(project, 'app/src/main/jniLibs', abi, filename);
  // Tauri just built this ABI and removed any previous link for the same ABI.
  fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
  console.log('Windows symlinks unavailable. Packaging the compiled ' + abi + ' library with Gradle.');
  runGradle(env, plan);
}

function runGradle(env, plan) {
  const java = env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java';
  const result = spawnSync(java, [
    '-classpath', 'gradle/wrapper/gradle-wrapper.jar', 'org.gradle.wrapper.GradleWrapperMain',
    ...plan.gradle
  ], { cwd:project, env, stdio:'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error('Android packaging failed');
  if (plan.gradle.some(task => task.endsWith('Debug'))) console.log('APK directory: ' + path.join(project,'app/build/outputs/apk'));
}

// The generated Tauri project has no release signing config. Do not silently
// use a developer's custom Gradle signing setup for the unsigned workflow.
function requireUnsigned(dir, env) {
  const signing = /\bsigningConfigs?\b|android\.injected\.signing\./i;
  const configured = ['app/build.gradle.kts', 'app/tauri.build.gradle.kts', 'build.gradle.kts', 'gradle.properties']
    .map(name => path.join(dir,name)).some(file => fs.existsSync(file) && signing.test(fs.readFileSync(file,'utf8')));
  if (configured || Object.keys(env).some(key => signing.test(key)) ||
      ['JAVA_TOOL_OPTIONS','GRADLE_OPTS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS'].some(key => signing.test(env[key] || ''))) {
    throw Error('Android signing configuration detected. Use a clean unsigned Gradle project and environment.');
  }
}

function checkReleaseEntries(entries, bundle) {
  const expected = (bundle ? 'base/' : '') + 'lib/arm64-v8a/libochat_lib.so';
  const libs = entries.filter(name => /^(?:base\/)?lib\/[^/]+\/libochat_lib\.so$/.test(name));
  if (libs.length !== 1 || libs[0] !== expected ||
      !entries.includes(bundle ? 'base/manifest/AndroidManifest.xml' : 'AndroidManifest.xml')) {
    throw Error('Missing or unexpected Android release manifest or native ABI');
  }
  if (entries.some(name => /^META-INF\/[^/]+\.(SF|RSA|DSA|EC)$/i.test(name))) {
    throw Error('Unexpected signature in Android release output');
  }
}

function checkRelease(env) {
  const jar = env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'jar.exe' : 'jar') : 'jar';
  const outputs = [
    'apk/arm64/release/app-arm64-release-unsigned.apk',
    'bundle/arm64Release/app-arm64-release.aab'
  ].map(name => path.join(project, 'app/build/outputs', name));
  for (const file of outputs) {
    const result = spawnSync(jar, ['tf', file], {env, encoding:'utf8', maxBuffer:8 * 1024 * 1024});
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error('Missing or unreadable Android release output ' + file);
    checkReleaseEntries(result.stdout.split(/\r?\n/), file.endsWith('.aab'));
  }
  console.log('Unsigned ARM64 outputs\n' + outputs.join('\n'));
}

async function main(...argv) {
  const plan = buildPlan(...argv);
  const env = environment(process.env);
  // The generated Gradle tasks must call the Tauri CLI, never this wrapper.
  env.npm_lifecycle_event = 'tauri';
  async function tauri(...args) {
    const cli = require.resolve('@tauri-apps/cli/tauri.js');
    const child = spawn(process.execPath, [cli, 'android', ...args], { cwd: root, env, stdio: ['inherit','inherit','pipe'] });
    let tail = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', text => {
      tail = (tail + text).slice(-8192);
      if (!tail.includes('Failed to create a symbolic link')) process.stderr.write(text);
    });
    const status = await new Promise((resolve,reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    if (status === 0) {
      // The CLI built the release variant. Reuse its native library and
      // assemble the test package without re-running Rust in debug mode.
      if (argv[0] === 'preview' && args[0] === 'build') runGradle(env, plan);
      return;
    }
    if (process.platform === 'win32' && args[0] === 'build' && linkDenied(tail, plan.abi)) {
      return packageOnWindows(env, plan);
    }
    if (tail.includes('Failed to create a symbolic link')) process.stderr.write(tail);
    throw Error('Tauri Android ' + args[0] + ' failed');
  }
  if (!fs.existsSync(path.join(project, 'app/build.gradle.kts'))) {
    await tauri('init', '--ci', '--skip-targets-install');
  }
  prepare(project);
  if (!plan) return;
  if (plan.profile === 'release') requireUnsigned(project, env);
  else env.CARGO_PROFILE_DEV_DEBUG ??= '0';
  await tauri(...plan.tauri);
  if (argv[0] === 'release') checkRelease(env);
}

module.exports = { configureManifest, prepare, environment, linkDenied, buildPlan, requireUnsigned, checkReleaseEntries };
if (require.main === module) {
  main(...process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
