#!/usr/bin/env bash
# Build on an ephemeral macOS runner. Never import an Apple identity here.
set -euo pipefail
component=${1:?expected probe or client}
target=${2:?expected aarch64 or aarch64-sim}
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
staging="$root/releases/iOS"
case "$target" in
  aarch64) platform=IOS ;;
  aarch64-sim) platform=IOSSIMULATOR ;;
  *) exit 2 ;;
esac
case "$component" in
  probe)
    cd scripts/ios/probe
    node prepare.cjs
    bundle=app.ochat.probe
    name=OchatProbe
    builds=(1 2)
    ;;
  client)
    node scripts/release/check-version.cjs
    bundle=app.ochat.ios
    name=Ochat
    builds=("${GITHUB_RUN_NUMBER:-1}")
    sdk=$(xcrun --sdk iphoneos --show-sdk-version)
    if [[ $target == aarch64 ]] && (( ${sdk%%.*} >= 27 )); then
      # Tauri links the static library in Xcode. A weak framework keeps the
      # same binary usable on iOS 17–26 with app-only ReplayKit capture.
      settings="$(mktemp -d)/ScreenCaptureKit.xcconfig"
      printf '%s\n' 'OTHER_LDFLAGS = $(inherited) -weak_framework ScreenCaptureKit' > "$settings"
      export XCODE_XCCONFIG_FILE="$settings"
    fi
    ;;
  *) exit 2 ;;
esac
version="$(node -p 'require("./src-tauri/tauri.conf.json").version')"
mkdir -p "$staging"
# Xcode invokes a generated npm run tauri script from gen/apple. Calling the
# binary directly during init would produce a broken "node tauri" invocation.
npm run tauri -- ios init --ci
if [[ $component == client && $target == aarch64 ]] && (( ${sdk%%.*} >= 27 )); then
  # Persist the weak framework in the app target as well. Some Tauri and
  # CocoaPods subprocesses do not retain the xcconfig environment override.
  ruby -rxcodeproj -e '
    project = Xcodeproj::Project.open(Dir["src-tauri/gen/apple/*.xcodeproj"].fetch(0))
    target = project.targets.find { |t| t.product_type == "com.apple.product-type.application" }
    abort "Missing iOS application target" unless target
    target.build_configurations.each do |config|
      settings = config.build_settings
      flags = Array(settings["OTHER_LDFLAGS"] || "$(inherited)")
      settings["OTHER_LDFLAGS"] = flags + ["-weak_framework", "ScreenCaptureKit"]
    end
    project.save
  ' || echo "::warning::Using xcconfig fallback for ScreenCaptureKit"
fi
icons=$(find src-tauri/gen/apple -name AppIcon.appiconset -type d -print -quit)
test -d "$icons"
cp src-tauri/icons/ios/AppIcon-*.png "$icons/"
read_plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$plist"; }

for number in "${builds[@]}"; do
  npm run tauri -- ios build --ci --target "$target" --build-number "$number" --no-sign -- --locked
  # The simulator and the phone use the same CPU architecture but different SDKs.
  if [[ $target == aarch64 ]]; then
    ipa=$(find src-tauri/gen/apple -type f -name '*.ipa' -print)
    test -f "$ipa" || { echo "Expected exactly one IPA, found '$ipa'"; exit 1; }
    scratch="$(mktemp -d)"
    ditto -x -k "$ipa" "$scratch"
    apps=("$scratch"/Payload/*.app)
    [[ ${#apps[@]} == 1 ]]
    app=${apps[0]}
  else
    app=$(find src-tauri/gen/apple -type d -name '*.app' -path '*/build/*' ! -path '*.xcarchive/*' ! -path '*/Intermediates*/*' -print | head -n 1)
    test -d "$app" || { find src-tauri/gen/apple -name '*.app'; exit 1; }
  fi
  plist="$app/Info.plist"
  plutil -lint "$plist"
  echo "Checking $(read_plist CFBundleIdentifier) $(read_plist CFBundleShortVersionString) build $(read_plist CFBundleVersion)"
  [[ $(read_plist CFBundleIdentifier) == "$bundle" ]]
  [[ $(read_plist CFBundleShortVersionString) == "$version" ]]
  [[ $(read_plist CFBundleVersion) == *."$number" ]]
  [[ ! -e "$app/embedded.mobileprovision" ]]
  executable="$app/$(read_plist CFBundleExecutable)"
  lipo "$executable" -verify_arch arm64
  xcrun vtool -show-build "$executable" | tee "$staging/$name-$number-platform.txt"
  grep -Eq "platform[[:space:]]+$platform[[:space:]]*$" "$staging/$name-$number-platform.txt"
  if [[ $component == client ]]; then
    test -n "$(read_plist NSLocalNetworkUsageDescription)"
    test -n "$(read_plist NSMicrophoneUsageDescription)"
    test -n "$(read_plist NSCameraUsageDescription)"
    test -n "$(read_plist NSScreenCaptureUsageDescription)"
    modes="$(read_plist UIBackgroundModes)"
    grep -Eq '^[[:space:]]*audio[[:space:]]*$' <<<"$modes" || { echo "Missing audio mode"; exit 1; }
    grep -Eq '^[[:space:]]*screen-capture[[:space:]]*$' <<<"$modes" || { echo "Missing screen-capture mode"; exit 1; }
    echo "::notice::iOS audio and screen-capture modes verified"
    if [[ $target == aarch64 ]] && (( ${sdk%%.*} >= 27 )); then
      xcrun otool -l "$executable" | awk '
        $1 == "cmd" { weak = ($2 == "LC_LOAD_WEAK_DYLIB") }
        weak && $1 == "name" && /ScreenCaptureKit.framework/ { linked = 1 }
        END { if (!linked) { print "Missing weak ScreenCaptureKit load command"; exit 1 } }
      '
      echo "::notice::iOS audio and full-display background modes, weak ScreenCaptureKit link verified"
    fi
  fi
  if [[ $target == aarch64 ]]; then
    file="$name-$version-$number-unsigned.ipa"
    cp "$ipa" "$staging/$file"
    (cd "$staging" && shasum -a 256 "$file" >> SHA256SUMS.txt)
  else
    # Simulator installations use a local ad-hoc signature, never an Apple ID.
    destination="$staging/$name-$number.app"
    ditto "$app" "$destination"
    codesign --force --deep --sign - "$destination"
    codesign --verify --deep --strict "$destination"
  fi
done
if [[ $target == aarch64 ]]; then
  (cd "$staging" && shasum -a 256 -c SHA256SUMS.txt)
fi
