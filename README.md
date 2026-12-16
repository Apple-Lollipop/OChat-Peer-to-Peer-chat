# Ochat

Encrypted peer-to-peer conversations, voice calls and shared spaces for desktop.

**[Download the latest release](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/releases/latest)** · [Build from source](#build-and-run) · [Backup and recovery](docs/DEVELOPMENT.md#backup-and-recovery)

**[Android ARM64 preview](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/releases/tag/android-v0.0.10)** for phones and tablets is still in development. Testing has been limited to emulators. Background notifications, calls and camera features may have bugs. Back up your account before trying it and use a separate account for simultaneous desktop and Android tests. See [Android test results and limitations](docs/ANDROID.md).

**[Experimental iPhone client](docs/IOS.md)** requires personal signing and weekly renewal with a free Apple account. Use a separate test account. Open Ochat to reconnect if iOS suspends it. Private messages and one-to-one voice calls have been tested on an iPhone. The preview also includes [optional Tor routing](docs/IOS.md#activer-tor-dans-ochat) for Ochat connections. External browsers keep their own network settings.

**[Mobile controls in this branch](docs/MOBILE.md)** cover background calls, local notifications, speakerphone, voice messages, RisiBank, files and video on Android and iOS. Full-display sharing on iPhone requires iOS 27 or later. Audio routing, recording and video still need checks on physical phones.

| Platform | Choose a file from the release assets |
|---|---|
| Windows x64 | `_x64-setup.exe` to install, or `_x64.exe` to run directly |
| [Linux x64](LINUX.md) | `_amd64.deb` for Debian or Ubuntu, or `_amd64.AppImage` |
| macOS on Apple Silicon | `_aarch64.dmg` with an ad-hoc signature, without Apple notarization |

Each release includes `SHA256SUMS.txt` for checking downloads. Ochat follows your system language for French or English. Change it in **Settings → Appearance → Language**. Some diagnostics and native prompts may still appear in English.

## Start a conversation

1. Choose **Create account** with a display name and a password of at least 12 characters. Save your private recovery key somewhere safe.
2. In **Friends**, copy your **Public ID** and share it privately with a friend. The contact ID includes connection details. Keep your recovery key private.
3. Have your friend paste the ID into **Add a friend** and click **Send request**. Keep both accounts unlocked. Choose **Accept** in your **Friends** list, then click their name to chat.

Messages wait on the sender's device until both people reconnect. Direct connections can reveal your IP address to the other person. See [connection and storage limits](docs/DEVELOPMENT.md#architecture).

**Settings → Storage** shows conversation images, saved favorites and available disk space. The default has no total image quota. You can apply an optional device-local limit in MiB. Lowering it preserves existing messages and images. New images that exceed the limit can be retried after raising or removing it. Ochat keeps the 8 MiB limit per inline image and warns when free space is low.

**Back up your account** in **Settings → Account → Export encrypted backup** or from **Storage**. Store the `.ochat-backup` file separately from your recovery key. You need both to move your account or restore lost data. Large backups use the encrypted v4 stream. Update the receiving device to a build with v4 support before migrating. [Check compatibility before moving devices](docs/DEVELOPMENT.md#backup-and-recovery).

## Conversations

- Add friends using contact IDs, manage incoming and sent requests, and start private conversations.
- Organize rooms into text and voice channels, with custom role names, role colors and permissions.
- See other online members under each connected group. Expand the list without opening the chat. Each occupied voice channel shows its participants before you join audio.
- Control invitations with expiration, usage limits and revocation.
- New room invitations and contact IDs start with `ochat:`. Review them in the conversation, join a group, send a friend request or ignore the invitation. Use **Copy for older versions** if your friend uses an earlier client.
- Change **Room name** to give a group a local name. **Local nickname** applies to direct conversations. These changes are visible only to you.
- Reply to messages, create threads, pin useful information, react, edit and delete your messages.
- Write with **bold text**, lists, code blocks and spoilers. Search messages and file names, including voice messages. Follow a search result or use **View message** in Transfers to return to the original channel.
- Long conversations load 100 entries at a time. Scroll in either direction or return to the latest messages. Each text channel and private conversation has a separate draft until you lock Ochat.
- Follow unread counts, typing indicators and optional read receipts. Configure notifications per room and channel.
- Queue messages locally while peers are offline and deliver them when both sides reconnect. Ochat saves the message and its delivery record together before sending.

![Room conversations, text channels and voice participants in dark mode](docs/screenshots/conversations.png)

## Voice, video and screen sharing

- Choose your audio devices and whether to start muted before joining voice. Incoming calls offer a muted answer.
- Select a window or display, check the private preview and confirm before sharing. The Windows and macOS gallery automatically shows local previews of visible sources when opened. You can hide them. The system picker is available where supported. Linux uses the desktop portal.
- For a 30 FPS screen share, start with 720p and leave compatibility mode off. With VP8, Ochat adapts the bitrate to delivery conditions. When one viewer falls behind, the sender can encode a second, lighter stream for that viewer. Each viewer receives one stream. JPEG compatibility mode is limited to 15 FPS.
- Click the viewer count to see who is watching. Use the floating bar or tray menu to stop sharing while Ochat is in the background. The bar can be visible in a full desktop share on systems without window exclusion.
- Microphone and output selection, noise reduction, echo cancellation, automatic gain and a local microphone test.
- Push-to-talk, custom keyboard shortcuts, mute, deafen and individual participant volume.
- Live speaking indicators, call duration and connection diagnostics.
- Webcam and screen/window sharing, quality and frame-rate controls, and resizable detached viewers.
- Choose whether to watch a shared stream. System-audio capture is available on supported platforms.
- Record voice messages of up to three minutes, listen before sending and play received messages directly in the conversation.

![Audio preferences and microphone controls](docs/screenshots/audio.png)

### Voice messages

Use the microphone button beside the message field. Choose **Stop recording** to listen, then **Send voice message** or **Discard**. The written draft remains unchanged. Changing text channels, locking Ochat or joining a call discards the recording. End an existing call before recording.

Recordings stay in memory until sent. Sending creates an encrypted file snapshot directly from memory. The recipient clicks **Play** to receive and listen in the conversation. The sender must be reachable for the initial transfer. Received recordings remain encrypted in local storage for later playback. **Save a copy** exports an unencrypted WAV.

## Friends and profiles

- Profile photos and animated GIFs, bios with emojis and expandable profile cards. Use **Settings → Profile → Publish bio** to share a change. Unpublished drafts are kept in memory until you discard them or lock the account.
- Available, Away, Do not disturb and Invisible status, with separate online and voice indicators.
- View peer identity, observed connection route and latency from the profile card.
- Pin and reorder conversations, add local nicknames, and organize chats with folders and colors.
- Open profiles when you choose; startup returns to Home without automatically opening a friend's details.

![Friends and private conversations in light mode](docs/screenshots/friends.png)

## Images, files and emojis

- Send files using the file picker or drag and drop, and paste screenshots from the clipboard.
- Accept or decline file offers, see each recipient's decision and resume interrupted downloads.
- Preview images and GIFs, see image thumbnails in replies, and save received images to Favorites.
- Open a shared photo and use the wheel, double-click or press **+** and **−** to zoom. Drag or use the arrow keys to pan. Press **1** for actual size or **0** to fit the window.
- Search emoji in English or French, explore variants, and save favorites with the star or Shift + click. The picker also includes recents, personal custom emoji and the shared room library. The GIF button sits beside the emoji button.
- Messages use Unicode. macOS uses the installed Apple emoji font. Windows and Linux use local Twemoji artwork and 19 additional Ochat designs.
- Search Risibank images and GIFs, send them directly and keep favorites close at hand.
- Crop profile and room illustrations, including support for animated room pictures.

## Personalization

- System, Light and Dark themes, custom accents, background colors, gradients and window transparency.
- Offline spell checking uses [bundled French and English dictionaries](vendor/dictionaries/README.md). Right-click an underlined word to choose a suggestion. The language follows the interface by default and can be set independently or turned off.
- A unified sidebar with an optional separate group bar, resizable panels, on-demand member details and a persistent voice dock.
- Press **Ctrl+K** to jump to a conversation. In the message list, use **↑** and **↓** to read, **Enter** for actions, **F2** for controls, and **Esc** to return.
- Check for a newer stable GitHub release after unlocking or manually in **Settings → Account → App updates**. A successful check shows the time. When a newer release is available, choose **Open GitHub** or **Stay on this version**. Downloads and installation remain manual.
- Optional Discord webhook announcements when opening Ochat, with encrypted credential storage and a manual test. Invisible status suppresses automatic announcements.
- Independent message, file, ringtone and voice-channel sounds, with volume controls.
- Optional notification previews and per-conversation notification preferences.
- Workspace preferences: resizable navigation/member panels, a focus mode, density presets, and an always-visible, collapsed or selection-based formatting toolbar.
- Ctrl+K searches contacts, rooms, channels and commands; recent conversations are prioritized during the current unlocked session. Threads, pins and search can use a nonmodal side panel.
- Friends offer cards or a compact list, online/favorites filters and local favorites. Recent private conversations rise to the top, including sent and received messages. Conversations can be archived and restored without deleting their history or credentials.
- Quick microphone/output menus provide device selection, levels and an explicit local test. Optional route/RTT details appear in the voice dock.
- The transfer center combines live per-recipient progress, speed estimates, resume/cancel actions and local transfer history. Completed downloads can be revealed in their folder. Download paths and transfer-center metadata are excluded from portable backups.
- Searchable settings, section resets, unsaved-change indication, date/clock formats and a configurable first weekday in the local history calendar. The language preference is included in encrypted backups.
- Temporary room/channel notification pauses, a global pause, and quiet hours evaluated in the operating system's local timezone, including overnight schedules.
- Closing the main window quits Ochat, including any floating controls or detached viewers. Minimize the window to keep calls and transfers running.

## Privacy and account control

- End-to-end encrypted peer communications, with direct connections when available and encrypted relay transport when needed.
- Optional Tor routing, relay-only connections and a privacy dashboard showing active connection information.
- A password-protected local account, encrypted history and settings, and an explicit Lock action.
- Forgot-password recovery with the private recovery key, or an explicitly confirmed local-account reset.
- Encrypted backups and a private recovery key for manual migration to another device.
- Explicit contact blocking, invitation controls and identity verification tools.
- Link previews load on request by default. Automatic previews require explicit opt-in; websites can see your outgoing IP unless routed through Tor.

*Screenshots show the application with demonstration profiles and conversations.*

## Build and run

Install Git, stable Rust, Node.js **24.22.1** (see `.node-version`) and the [platform prerequisites](docs/DEVELOPMENT.md#platform-prerequisites). Run these commands from a terminal on the platform you want to build for.

```sh
git clone https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat.git ochat
cd ochat
npm ci
```

### Windows (PowerShell)

Launch in development mode:

```powershell
npm run dev
```

Build and run the Windows executable:

```powershell
npm run tauri -- build --no-bundle -- --locked
.\target\release\ochat.exe
```

### Linux (Ubuntu / Debian)

Launch in development mode:

```sh
npm run dev
```

Build the DEB and AppImage, then run the AppImage:

```sh
npm run tauri -- build --config src-tauri/tauri.linux.conf.json --bundles deb,appimage -- --locked
version=$(node -p 'require("./package.json").version')
image="target/release/bundle/appimage/Ochat_${version}_amd64.AppImage"
chmod +x "$image"
APPIMAGE_EXTRACT_AND_RUN=1 "$image"
```

The DEB is in `target/release/bundle/deb/`. These artifact names assume an x86-64 Linux build.

### macOS (Terminal)

Launch in development mode:

```sh
npm run dev
```

Build an app and DMG for the current Mac, then open the app:

```sh
APPLE_SIGNING_IDENTITY=- npm run tauri -- build --bundles app,dmg -- --locked
open target/release/bundle/macos/Ochat.app
```

This builds for the host architecture (Apple Silicon or Intel) with a local ad-hoc signature, without notarization. The DMG is in `target/release/bundle/dmg/`. See the [development guide](docs/DEVELOPMENT.md) for explicit targets, checks and platform setup.

The output paths above assume `CARGO_TARGET_DIR` is not overridden. Close an already running Ochat instance before launching another build with the same profile.
