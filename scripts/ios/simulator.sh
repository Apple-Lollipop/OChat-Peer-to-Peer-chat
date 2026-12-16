#!/usr/bin/env bash
# Use a new disposable simulator, never an existing account or paired device.
set -euo pipefail
component=${1:?expected probe or client}
cd "$(dirname "$0")/../.."
case "$component" in
  probe) bundle=app.ochat.probe ;;
  client) bundle=app.ochat.ios ;;
  *) exit 2 ;;
esac
runtime=$(xcrun simctl list runtimes -j | node -e '
  const list=JSON.parse(require("fs").readFileSync(0)).runtimes
    .filter(r=>r.isAvailable && /\.iOS-\d+-\d+(-\d+)?$/.test(r.identifier))
    .sort((a,b)=>b.version.localeCompare(a.version,"en",{numeric:true}));
  if(!list.length) throw Error("No iOS runtime installed");
  console.log(list[0].identifier);
')
echo "::notice::Testing $bundle with $runtime"
sim=$(xcrun simctl create "Ochat disposable $component" com.apple.CoreSimulator.SimDeviceType.iPhone-15-Pro "$runtime")
[[ "$sim" =~ ^[0-9A-Fa-f-]{36}$ ]]
cleanup() {
  xcrun simctl shutdown "$sim" || true
  xcrun simctl delete "$sim" || true
}
trap cleanup EXIT
echo "::notice::Starting iPhone 15 Pro"
xcrun simctl bootstatus "$sim" -b
install() {
  echo "::notice::Installing $1"
  xcrun simctl install "$sim" "$1"
  echo "::notice::Installed $bundle"
  data=$(xcrun simctl get_app_container "$sim" "$bundle" data)
  [[ -d "$data" ]]
}
launch() {
  echo "::notice::Launching $bundle"
  SIMCTL_CHILD_OCHAT_SIMULATOR_QA=1 SIMCTL_CHILD_OCHAT_TOR_PROBE="${OCHAT_TOR_PROBE:-0}" xcrun simctl launch "$sim" "$bundle"
}
if [[ "$component" == probe ]]; then
  for number in 1 2; do
    install "releases/iOS/OchatProbe-$number.app"
    launch
    for _ in {1..60}; do
      file="$(find "$data" -type f -name probe.json -print -quit)"
      if [[ -f "$file" ]] && node -e '
        const {counter,launches}=JSON.parse(require("fs").readFileSync(process.argv[1]));
        process.exit(launches===Number(process.argv[2]) && counter===(launches===1?0:37)?0:1);
      ' "$file" "$number"; then break; fi
      sleep 1
    done
    if [[ ! -f "$file" ]]; then echo "Missing probe counter after launch"; exit 1; fi
    xcrun simctl terminate "$sim" "$bundle"
    node - "$file" "$number" <<'NODE'
const fs = require("node:fs"), assert = require("node:assert/strict");
const [file, version] = process.argv.slice(2);
const counts = JSON.parse(fs.readFileSync(file));
assert.deepEqual(counts, { launches: Number(version), counter: version === "1" ? 0 : 37 });
// Seed a non-zero manual counter while the app is stopped. The WebView must
// read and preserve this value on launching the new build.
if (version === "1") fs.writeFileSync(file, JSON.stringify({...counts, counter:37}));
NODE
    echo "::notice::Probe build $number launched and persisted the expected counters."
  done
else
  install "releases/iOS/Ochat-${GITHUB_RUN_NUMBER:-1}.app"
  # Exercise the actual iOS denial path without capturing any host audio.
  xcrun simctl privacy "$sim" revoke microphone "$bundle"
  for stage in created restored; do
    launch
    # The first run includes an additional WebKit document reload and lock.
    attempts=165
    if [[ "$stage" == restored && "${OCHAT_TOR_PROBE:-0}" == 1 ]]; then attempts=320; fi
    for ((i=0;i<attempts;i++)); do
      if [[ -f "$data/tmp/ochat-smoke-failed" ]]; then break; fi
      if [[ -f "$data/tmp/ochat-smoke" ]] && grep -qx "$stage" "$data/tmp/ochat-smoke"; then break; fi
      sleep 1
    done
    if ! grep -qx "$stage" "$data/tmp/ochat-smoke"; then
      echo "Failed to verify $stage"
      if [[ -f "$data/tmp/ochat-smoke" ]]; then
        echo "Last simulator stage: $(head -c 100 "$data/tmp/ochat-smoke")"
      fi
      exit 1
    fi
    if [[ "$stage" == restored && "${OCHAT_TOR_PROBE:-0}" == 1 ]]; then
      result="$(cat "$data/tmp/ochat-tor-smoke")"
      case "${result% *}" in
        verified) echo "::notice::iOS Tor HTTPS verified" ;;
        unavailable) echo "::warning::iOS Tor HTTPS verification unavailable" ;;
        *) echo "iOS Tor verification failed"; exit 1 ;;
      esac
      case "${result#* }" in
        online) echo "::notice::iOS Tor relay online" ;;
        unavailable) echo "::warning::iOS Tor relay unavailable" ;;
        *) echo "Missing iOS Tor relay check"; exit 1 ;;
      esac
    fi
    echo "::notice::Ochat simulator verified: $stage"
    xcrun simctl terminate "$sim" "$bundle"
  done
fi
