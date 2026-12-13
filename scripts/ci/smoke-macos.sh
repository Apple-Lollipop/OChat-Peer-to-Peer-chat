#!/usr/bin/env bash
# Check the actual application distributed inside the DMG without editing it.
set -euo pipefail
[[ $# == 1 && -f $1 ]]
work=$(mktemp -d)
mount="$work/volume"
mkdir -p "$mount" "$work/profile" smoke-results
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$1"
pid=
cleanup() {
  if [[ -n $pid ]]; then
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" || true
  fi
  hdiutil detach "$mount"
}
trap cleanup EXIT
app="$mount/Ochat.app"
codesign --verify --deep --strict --verbose=2 "$app"
binary="$app/Contents/MacOS/ochat"
lipo "$binary" -verify_arch arm64
otool -L "$binary" > smoke-results/macos-libraries.txt
if grep -Eq '^[[:space:]]+(/opt/homebrew/|/usr/local/|/Users/)' smoke-results/macos-libraries.txt; then
  cat smoke-results/macos-libraries.txt
  echo 'Application depends on a build-host library' >&2
  exit 1
fi
version=$(node -p "require('./package.json').version")
plist="$app/Contents/Info.plist"
[[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist") == "$version" ]]
for key in NSCameraUsageDescription NSMicrophoneUsageDescription; do
  [[ -n $(/usr/libexec/PlistBuddy -c "Print :$key" "$plist") ]]
done
OCHAT_PROFILE_DIR="$work/profile" "$binary" > smoke-results/macos.log 2>&1 &
pid=$!
for attempt in {1..12}; do
  sleep 1
  if ! kill -0 "$pid" 2>/dev/null; then cat smoke-results/macos.log; exit 1; fi
done
if grep -q 'panicked at' smoke-results/macos.log; then cat smoke-results/macos.log; exit 1; fi
echo "Ochat $version stayed running for 12 seconds from its mounted DMG"
