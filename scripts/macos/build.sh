#!/usr/bin/env bash
set -euo pipefail
if [[ $(uname -s) != Darwin ]]; then
  echo 'A macOS host with Xcode command line tools is required to build the DMG.' >&2
  exit 1
fi
cd "$(dirname "$0")/../.."
command -v cmake >/dev/null || { echo 'Install CMake to compile bundled libopus.' >&2; exit 1; }
export CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-2}
export MACOSX_DEPLOYMENT_TARGET=${MACOSX_DEPLOYMENT_TARGET:-11.0}
export LZMA_API_STATIC=1
target=aarch64-apple-darwin
sdk=$(xcrun --sdk macosx --show-sdk-path)
if [[ ! -d "$sdk/System/Library/Frameworks/ScreenCaptureKit.framework" ]]; then
  echo 'Install Xcode command line tools with a macOS 12.3 or later SDK for ScreenCaptureKit.' >&2
  exit 1
fi
plutil -lint src-tauri/Info.plist src-tauri/Info.macos.plist src-tauri/Entitlements.plist
rustup target add "$target"
npm ci
npm test
cargo fmt --all -- --check
APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}" npm run tauri -- build --target "$target" --bundles app,dmg -- --locked
bundle="${CARGO_TARGET_DIR:-target}/$target/release/bundle"
app="$bundle/macos/Ochat.app"
version=$(node -p "require('./package.json').version")
image="$bundle/dmg/Ochat_${version}_aarch64.dmg"
lipo "$app/Contents/MacOS/ochat" -verify_arch arm64
codesign --verify --deep --strict --verbose=2 "$app"
for key in NSCameraUsageDescription NSMicrophoneUsageDescription NSLocalNetworkUsageDescription; do
  /usr/libexec/PlistBuddy -c "Print :$key" "$app/Contents/Info.plist" >/dev/null
done
hdiutil verify "$image"
node scripts/release/collect.cjs macos "$bundle/dmg"
