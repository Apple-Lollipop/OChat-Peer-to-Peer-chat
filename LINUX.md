# Ochat on Linux x86-64

Download the `.deb` or `.AppImage` and `SHA256SUMS.txt` from the [same GitHub release](https://github.com/Apple-Lollipop/OChat-Peer-to-Peer-chat/releases/latest). These are the Linux x64 packages. The release page also lists Windows and macOS binaries.

## Check the download

Use a fresh folder containing the package you selected and its checksum list. Open a terminal there and run the following command.

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
```

Check that the exact file you downloaded appears with `OK` before you run it. The command skips packages you did not download.

## Install on Debian or Ubuntu

Run this from the same directory if you chose the DEB. APT resolves package dependencies for your distribution.

```sh
sudo apt install ./Ochat_*_amd64.deb
```

Start Ochat from your application menu or run `ochat` as your regular user.

## Run the AppImage

If you chose the AppImage, make it executable and launch it in a graphical desktop session.

```sh
chmod +x ./Ochat_*_amd64.AppImage
./Ochat_*_amd64.AppImage
```

If FUSE mounting is unavailable, the AppImage can extract itself for this launch.

```sh
APPIMAGE_EXTRACT_AND_RUN=1 ./Ochat_*_amd64.AppImage
```

Screen sharing depends on PipeWire, GStreamer and your desktop's XDG portal backend. See the [Linux prerequisites](docs/DEVELOPMENT.md#linux-ubuntu--debian) for the packages used to build and test Ochat.

## First use and moving accounts

Follow [Start a conversation](README.md#start-a-conversation) on a new account. To migrate an existing account, export an encrypted backup on the previous device and keep your recovery key separate. Close Ochat there before importing the backup on Linux. [Check backup compatibility](docs/DEVELOPMENT.md#backup-and-recovery) first. Ochat 0.0.7 cannot open v3 archives from large accounts.

## Build and verification

Follow the [source build instructions](README.md#linux-ubuntu--debian) to produce the DEB and AppImage locally. [Desktop builds](docs/CI-DESKTOP-BUILDS.md) packages Linux releases on Ubuntu 24.04.

The scripts in `scripts/linux/` use a dedicated build environment under `/opt`. In that environment, `verify.sh` installs the DEB, checks its metadata and dynamic dependencies, and opens both packages on a virtual X11 display. `smoke-appimage.sh` checks the AppImage with an isolated account. These checks are manual. Test physical audio and camera devices, Wayland screen sharing and peer connections separately.



