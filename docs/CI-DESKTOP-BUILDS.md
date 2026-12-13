# Desktop builds and releases

The [Desktop builds workflow](../.github/workflows/build.yml) runs two test jobs alongside three packaging jobs. It runs on pull requests, manual dispatches and pushes of `v*` tags. Ordinary pushes to `main` do not start a build.

## What must pass

| Job | Required checks |
|---|---|
| Linux tests | Rust formatting, `npm test`, all workspace Rust tests with locked dependencies under Xvfb and the optimized GLib iterator regression |
| Windows desktop tests | Workspace compilation, desktop Rust tests and Edge scenarios for workspace settings, spelling, photos, screen sources and detached viewers |
| Windows x64 | NSIS installer and standalone EXE |
| Linux x64 | DEB package metadata, linked libraries, and a visible rendered window from both the unpacked DEB and AppImage in separate test profiles under Xvfb |
| macOS ARM64 | WebKit UI tests with simulated desktop commands, app and DMG, binary architecture, local signature, DMG verification, a 12-second launch from the mounted image with a test profile, and desktop Rust tests |

All five jobs must succeed before the release job runs. Each packaging job checks the project versions, optional release tag and vendored GLib patch. The macOS job reuses [macos.yml](../.github/workflows/macos.yml), which can also run on its own. It uses ad-hoc signing without notarization and produces Apple Silicon binaries only. Only the DMG is published for macOS.

The [local checks](DEVELOPMENT.md#local-checks) list the matching commands and the network-dependent tests excluded from automated runs. The Edge workspace scenario uses synthetic desktop commands. It cannot verify system permissions, physical devices or peer connectivity.

## Validate a release candidate without publishing

1. Synchronize `package.json`, `package-lock.json`, the workspace `Cargo.toml`, the two local packages in `Cargo.lock` and `src-tauri/tauri.conf.json`. Check with `node scripts/release/check-version.cjs`. Prepare the release notes in `scripts/release/notes.json`.
2. Run **Actions → Desktop builds → Run workflow** on the candidate commit with **release_tag left empty**. This creates Actions artifacts without creating a tag or publishing a release. Pull requests also skip publication.
3. Check all five jobs. Download `Ochat-windows-latest`, `Ochat-ubuntu-24.04` and `Ochat-macOS-arm64` from that run. Compare filenames, versions, sizes and SHA-256 digests with each artifact's `release.json` and `SHA256SUMS`. Check that the Mac artifact's `validation.json` records a successful verification.
4. Start the packages on their target platforms with test profiles. Connect two devices on different networks, interrupt and resume a transfer, play a voice message and check the conversation after reopening both accounts. Verify a backup and restore on a separate test profile.

To rehearse the release checks locally, use the synthetic fixtures. These tests use temporary files and a simulated GitHub service.

```sh
node --test tests/release-collect.test.cjs tests/release-publish.test.cjs
```

## Publish from main

For a release, run **Desktop builds** on `main` and enter the tag matching the candidate version, for example `v0.0.8`. A nonempty tag on `main` authorizes publication. This starts a new build, including the test jobs.

After all five jobs succeed, the release job verifies the five expected binaries against the version and manifest hashes, checks macOS validation and generates `SHA256SUMS.txt`. It creates a missing version tag at the built commit or verifies that the existing tag already points there. It never moves tags. The workflow token prevents this tag creation from launching a duplicate build.

Pushing a `v*` tag directly also starts a build and publishes on success. Use an empty manual dispatch for a rehearsal.

## Resume an interrupted publication

If publication failed after the version tag was created, run [Resume verified release publication](../.github/workflows/publish-release.yml) with the tag and the original **Desktop builds** run ID. If the tag was never created, re-run the failed release job in the original manual run.

The recovery script compares the original workflow, repository and commit with the checked-out tag. It accepts completed tag-push or manual runs and requires all three builds to have succeeded. It reads the version from the tagged source. Only versions 0.0.1 through 0.0.7 use the older three-build rule. For 0.0.8 and newer, each named test job must appear exactly once and succeed. Missing, skipped, cancelled or failed tests block recovery.

Recovery downloads the original artifacts and checks their manifests and digests again. The publisher keeps the GitHub draft ID, verifies existing uploads and sends only missing files. It checks all remote hashes and the tag before and after publication. A conflicting published asset stops the workflow.

## Caches and diagnostics

Builds on `main` refresh reusable caches. Release builds use thin LTO, a bounded number of compiler jobs and an optional sccache with fallback to local compilation. Windows packaging can retry transient tool downloads without recompiling. Platform build logs are retained as Actions artifacts for seven days. Test failures appear in the corresponding job logs.
