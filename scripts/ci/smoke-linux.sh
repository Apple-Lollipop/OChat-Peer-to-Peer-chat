#!/usr/bin/env bash
# Run in a fresh Xvfb session on the Linux runner, without installing the DEB.
set -euo pipefail
version=$(node -p "require('./package.json').version")
deb="$PWD/releases/Linux/Ochat_${version}_amd64.deb"
image="$PWD/releases/Linux/Ochat_${version}_amd64.AppImage"
[[ $(dpkg-deb -f "$deb" Version) == "$version" ]]
[[ $(dpkg-deb -f "$deb" Architecture) == amd64 ]]
out="$PWD/smoke-results"
mkdir -p "$out"
work=$(mktemp -d)
dpkg-deb -x "$deb" "$work/deb"
ldd "$work/deb/usr/bin/ochat" | tee "$out/ldd.txt"
if grep -q 'not found' "$out/ldd.txt"; then exit 1; fi
chmod +x "$image"
export GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 APPIMAGE_EXTRACT_AND_RUN=1
for kind in deb appimage; do
  binary=$image
  if [[ $kind == deb ]]; then binary="$work/deb/usr/bin/ochat"; fi
  export OCHAT_PROFILE_DIR="$work/$kind/profile" XDG_DATA_HOME="$work/$kind/data"
  export XDG_CONFIG_HOME="$work/$kind/config" XDG_CACHE_HOME="$work/$kind/cache"
  mkdir -p "$OCHAT_PROFILE_DIR" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
  timeout 90s "$binary" > "$out/$kind.log" 2>&1 &
  pid=$!
  trap 'kill -TERM "$pid" 2>/dev/null || true' EXIT
  rendered=false
  for attempt in {1..70}; do
    sleep 1
    if ! kill -0 "$pid" 2>/dev/null; then cat "$out/$kind.log"; exit 1; fi
    if xdotool search --onlyvisible --name '^Ochat$' >/dev/null 2>&1; then
      import -window root "$out/$kind.png"
      if [[ $(identify -format %k "$out/$kind.png") -gt 32 ]]; then rendered=true; break; fi
    fi
  done
  if [[ $rendered != true ]]; then cat "$out/$kind.log"; exit 1; fi
  kill -TERM "$pid"
  result=0
  wait "$pid" || result=$?
  trap - EXIT
  [[ $result == 143 || $result == 0 ]]
  echo "Ochat $version rendered from $kind"
done
