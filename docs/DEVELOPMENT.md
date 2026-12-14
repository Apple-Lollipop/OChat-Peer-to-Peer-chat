# Development

## Versioning and account compatibility

Read the current version from [package.json](../package.json). Release numbering restarted at 0.0.1 without resetting accounts. The transport remains `ochat/5`. New desktop invitations and contact IDs use `ochat:`. The type and format version are encoded inside the envelope. Legacy inputs remain valid and the compatibility copy preserves the original payload. A suggested text channel is a display hint subject to the recipient's access. Opening a preview never grants access. See [backup compatibility](#backup-and-recovery) before moving a large profile.

Version metadata lives in `package.json`, `package-lock.json`, the workspace `Cargo.toml` and `Cargo.lock`, and `src-tauri/tauri.conf.json`. Run `node scripts/release/check-version.cjs` to verify these agree. See [desktop builds and releases](CI-DESKTOP-BUILDS.md) for the release checks.

## Platform prerequisites

Install Git, [Rust through rustup](https://rustup.rs/) and Node.js **24.22.1**, matching `.node-version`. The commands in the README assume these tools are on `PATH`. Use `node --version`, `cargo --version` and `cmake --version` to check your terminal.

### Windows

Install Visual Studio Build Tools with **Desktop development with C++**, an appropriate Windows SDK and CMake tools. Use the Rust **MSVC** toolchain and install the WebView2 runtime if it is absent. A Developer PowerShell for Visual Studio is useful when the native tools are not in your usual terminal's PATH. The workspace UI test also needs Microsoft Edge installed for Playwright.

No Windows installer is required to run the EXE build. The release executable is `target/release/ochat.exe` unless the Cargo target directory is overridden.

### Linux: Ubuntu / Debian

Install the native build and media dependencies:

```sh
sudo apt-get update
sudo apt-get install -y \
  build-essential cmake pkg-config curl wget file patchelf \
  libwebkit2gtk-4.1-dev libxdo-dev libssl-dev \
  libayatana-appindicator3-dev librsvg2-dev libasound2-dev \
  libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev \
  gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
  gstreamer1.0-pipewire xdg-desktop-portal
```

Run Ochat as your normal user in a graphical desktop session. Screen sharing also needs the portal backend appropriate for that desktop. `APPIMAGE_EXTRACT_AND_RUN=1` lets the documented AppImage launch command work without relying on FUSE mounting.

The repository's `scripts/linux/bootstrap.sh` configures a dedicated build environment under `/opt`; it is not intended as a general workstation setup script.

### macOS

Install the Xcode Command Line Tools, then CMake (the example assumes Homebrew is already installed):

```sh
xcode-select --install
brew install cmake
```

Finish the Command Line Tools installation before building. Install Rust and the pinned Node version, then use `npm ci` and `npm run dev` from the repository root.

For a release with an explicit target, select the one matching the Mac that will run it:

```sh
# Apple Silicon
rustup target add aarch64-apple-darwin
APPLE_SIGNING_IDENTITY=- npm run tauri -- build --target aarch64-apple-darwin --bundles app,dmg -- --locked
open target/aarch64-apple-darwin/release/bundle/macos/Ochat.app
```

```sh
# Intel
rustup target add x86_64-apple-darwin
APPLE_SIGNING_IDENTITY=- npm run tauri -- build --target x86_64-apple-darwin --bundles app,dmg -- --locked
open target/x86_64-apple-darwin/release/bundle/macos/Ochat.app
```

These commands need a macOS build host. The explicit target builds are separate binaries, not a universal app. Ad-hoc signing is for local testing; distribution with a trusted developer identity and notarization requires the corresponding Apple credentials.

Platform setup references: [official Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Ochat's additional audio/media dependencies are listed in `scripts/linux/bootstrap.sh` and its native build configuration.

## Run without packaging

After installing dependencies and running `npm ci`, `npm run dev` launches the Tauri development app on all three desktop platforms. To compile and run the Rust desktop entry point directly instead:

```sh
cargo run -p ochat --locked
```

There is no separate web server to start. Development runs use the normal local application profile; close another running instance using that identity first.

## Local checks

Use the Node version in `.node-version`, stable Rust and the platform's native build tools.

```sh
npm ci
node scripts/release/check-version.cjs
node scripts/security/verify-vendored-glib.cjs
npm test
cargo fmt --all -- --check
cargo check --workspace --locked
cargo test -p ochat-core --locked --no-fail-fast
```

Run the two Windows checks on a Windows machine with Edge.

```powershell
cargo test -p ochat --locked
npm run test:workspace
```

The browser test uses synthetic data and mocked desktop commands at four window widths. Account and network tests use temporary profiles. Tests marked ignored cover external websites, Risibank, public relays and live Tor diagnostics. The Tor probe launches its own child test. Run only the parent probe when explicitly testing a live network.

### Emoji data and rendering

The offline index is generated by `node scripts/generate-emoji-catalog.cjs <input-directory>`. The script lists the Unicode and CLDR input files. Keep the Unicode license with the index. The original SVG artwork under `ui/vendor/unicode/svg` fills gaps in the Twemoji set. Rebuild its input font with `python scripts/fonts/emoji-supplement.py` using the pinned Python dependencies in that file. Run `node scripts/qa/emoji-supplement.cjs` to check local asset coverage, sequence shaping and color rendering in Edge.

### Measuring large histories

Run the optional encrypted storage benchmark with temporary profiles. It compares a full room load and a 100-entry page under the same conditions. The separate browser comparison requires Edge and a local checkout containing tag `v0.0.7`.

```sh
cargo test -p ochat-core --locked --lib encrypted_history_benchmark -- --ignored --nocapture
npm run test:history
```

The browser report is written to `releases/reports/history-pages.json`. The two measurements cover different parts of the application. Neither represents the complete time from entering a password to reading a conversation. See the [local validation report in French](VALIDATION-0.0.8.fr.md) for the conditions and results.

## Packaging

Windows uses the MSVC tools, CMake and WebView2. Build the executable without an installer:

```sh
npm run tauri -- build --no-bundle -- --locked
```

Linux native dependencies and the isolated build workflow are defined in `scripts/linux/bootstrap.sh` and `scripts/linux/build.sh`. On a prepared Linux system, package with:

```sh
npm run tauri -- build --config src-tauri/tauri.linux.conf.json --bundles deb,appimage -- --locked
```

`scripts/linux/smoke-appimage.sh` checks rendering under X11/Xvfb with an isolated account and fresh data directories. This does not validate physical audio/video devices or Wayland screen capture.

On a Mac, `bash scripts/macos/build.sh` builds the same Apple Silicon target as `.github/workflows/macos.yml` and stages the DMG in `releases/macOS/`. It uses ad-hoc signing by default and skips notarization. To build for Intel locally, use the explicit target above.

## Architecture

- `crates/ochat-core`: authenticated peer connections, encrypted storage, room policies, messaging, transfers and media.
- `src-tauri`: desktop commands, native dialogs, platform capture and window integration.
- `ui`: bundled HTML, CSS and JavaScript; no development web server is required by the packaged app.
- `scripts/qa`: synthetic UI fixtures and browser checks. `readme-screenshots.cjs` regenerates the public demonstration captures.

Voice uses Opus mono at 48 kHz with 20 ms network packets. CPAL, Sonora and the noise-processing worker provide native capture, playback and processing. Media is scoped to the call/channel session.

Direct connections expose the connected endpoints' IP addresses to each other. Encrypted relays can carry traffic when a direct path is unavailable; optional Tor uses a distinct route. Neither end-to-end encryption nor Tor protects a compromised endpoint or prevents recipients from recording content.

## Backup and recovery

Choose **Settings → Account → Export encrypted backup** and keep the `.ochat-backup` archive separate from the private recovery key. To move devices, close Ochat on the previous device, choose **Import encrypted backup** on the new device, supply both items and set a new local password. Keep the original account until you have verified the restored data. Leave enough disk space for the archive, the staging profile and any existing profile during replacement.

| Archive format | Ochat 0.0.7 | Ochat 0.0.8 | Current build |
|---|---|---|---|
| v1 | Import | Import | Import |
| v2 | Import and export | Import and export up to 100,000 records | Import. Export up to 100,000 records, 16 MiB and 100 saved images |
| v3 | Unsupported | Import and export above 100,000 records | Import. Export above 100,000 records, up to 16 MiB and 100 saved images |
| v4 | Unsupported | Unsupported | Import. Streaming export above 16 MiB or 100 saved images |

Ochat chooses the format automatically using portable records. They include settings, history, delivery data, saved images and locally stored images referenced by chat history. One message can occupy several records. Device-specific image quotas, file transfer checkpoints, downloaded attachments and transfer-center history stay local. Keep separate copies of any attachments you need.

The export thresholds apply to serialized data and images saved as favorites. Earlier clients reject libraries with more than 100 favorites, even if the images are small. Imports of existing v1–v3 archives retain the historical 256 MiB file limit. A v4 archive has no fixed total size limit. Each serialized record is limited to 32 MiB to bound memory use when reading an untrusted archive. Before moving a v4 backup, check that the receiving build supports v4.

Use an encrypted backup to move between versions. Current builds store new and restored favorites in separate encrypted image rows, keeping history scans small. Existing favorites remain readable in their original location. Older builds cannot read the new storage layout directly. A portable backup includes the full image for both layouts.

Before migrating a legacy profile containing rooms, Ochat creates a safety copy in the account directory using the same format selection. If an individual record exceeds the v4 limit, Ochat stores the encrypted database and profile header in a `pre-0.10-<uuid>.local` directory. Keep this directory intact. The **Import encrypted backup** dialog accepts only portable archives.

For maintainers, v3 retains the v2 JSON envelope and record layout with a separate HKDF context (`ochat/v3/backup`). The [v4 codec](../crates/ochat-core/src/vault_backup.rs) derives a fresh key using a random salt and `ochat/v4/backup`. It authenticates the header, order and length of XChaCha20-Poly1305 blocks of up to 256 KiB. An authenticated empty block must immediately precede EOF. Import verifies the stream and validates the records inside an encrypted staging profile before the journaled directory swap. A missing end marker, reordered blocks, trailing bytes or a failed staging write prevent replacement.

Offline messages remain queued on the sending device until the recipients reconnect. SQLite commits the history row and its delivery record together. Each room still has a limit of 1,000 pending messages. A group member who stays offline can keep deliveries pending. There is no central offline mailbox.

Copies exported to a chosen destination are ordinary files outside the encrypted account store. Saving a copy requires a new file name. Android keeps accepted attachments encrypted in the app until exported and retains that encrypted copy after export. Local paths on desktop are scoped to the room, file and sender. For pre-0.0.8 downloads, a path is reused only when exactly one corresponding transfer record identifies the sender.

## Local artifacts

`releases/`, `local-data/`, build caches, profiles and backup files are excluded from Git. Preserve existing profiles and releases when preparing a new build. Use release manifests and SHA-256 files to identify local binaries; a source push does not publish binary assets to a GitHub Release.

### Forgotten local password

The unlock screen offers **Forgot password? → Use my recovery key**. With the existing local profile present, the key can authenticate an encrypted account record and set a new local password without changing identity or re-encrypting history. This does not recreate missing data: use **Import encrypted backup** with the archive and its recovery key when moving devices or restoring lost files.

**Start over** instead deletes the locked profile's local data after a fresh native confirmation, an acknowledgement and the exact phrase `DELETE MY ACCOUNT`. Another running instance, a changed account header or a linked account directory prevents reset. The reset does not remove exports/downloads outside the profile directory or other participants' copies. It is file deletion, not a guarantee of forensic erasure from storage snapshots or SSDs.
