# Vendored GLib 0.18.5

Ochat's Tauri GTK3 stack requires `glib` 0.18. A semver-compatible fixed 0.18
release was not available at review on 2026-10-29. The last registry release in
that branch is 0.18.5. GTK 0.18 depends on GLib ^0.18; forcing 0.20 is not a
compatible replacement.

## Provenance

- Package: `glib` 0.18.5, unmodified package name/version/API.
- Crate source: https://crates.io/crates/glib/0.18.5
- Crate archive SHA-256: `233daaf6e83ae6a12a52055f568f9d7cf4671dabb78ff9560ab6da230ce00ee5`.
- Upstream package commit: `42b9caf98e03ded086362d9653ca58fe94dc8658` (the included `.cargo_vcs_info.json`).
- Original `LICENSE` (MIT) and `COPYRIGHT` are retained inside `glib-0.18.5/`.
- `glib-0.18.5-upstream-sha256.json` records every upstream file hash.
- `glib-0.18.5-RUSTSEC-2024-0429.patch` records the security backport.
- `glib-0.18.5-rustc-syntax.patch` records the independent compiler syntax fixes.

## Security backport

Advisory: https://rustsec.org/advisories/RUSTSEC-2024-0429.html

Official upstream fix: https://github.com/gtk-rs/gtk-rs-core/pull/1343/files
(commit `b5a4071e439bef2b5eea76c3aa25e5ae84839e34`).

Only two lines in `src/variant_iter.rs` change: the C out-pointer is declared
mutable and passed as `&mut p` instead of `&p`. This avoids writing through a
shared Rust reference in `VariantStrIter::impl_get`; optimized builds could
otherwise retain a null pointer and pass it to `CStr::from_ptr`, causing undefined
behavior. No cryptographic or network behavior changes.

The root `[patch.crates-io]` selects this local 0.18.5 package. Newer GLib versions
used elsewhere in the graph remain registry packages. Verify Linux optimized
`VariantStrIter` forward/backward, `nth`, `nth_back`, and `last` behavior and check
the Linux application build. Keep test results in the security report; vendoring
alone does not imply those tests passed.

## Rust compiler syntax fixes

The Linux desktop build on 2026-12-13 (GitHub Actions job `151230167761`)
reported 34 warnings in 12 other GLib source files. The syntax patch applies
the exact compiler suggestions. It spells out 31 already inferred lifetimes
(`mismatched_lifetime_syntaxes`) and removes three redundant pairs of
parentheses around `dyn FnMut` types (`unused_parens`). It preserves the
existing lifetimes, runtime behavior and warning settings. The security
backport in `src/variant_iter.rs` remains byte-identical.

## Verification

Run `node scripts/security/verify-vendored-glib.cjs` from the repository root.
The verifier checks the complete file list and each final SHA-256 digest.
It then reverses the two pinned diffs in memory, matching context and
replacement text at the exact recorded line numbers. All 121 resulting
files must match the original upstream SHA-256 manifest. The verifier
normalizes checkout line endings only for the manifest and patch documents.
It always hashes the crate sources byte for byte.

## Maintenance and advisory reporting

There is no RustSec ignore entry and no invented version bump. A scanner matching
solely the preserved version number can still report RUSTSEC-2024-0429. Record
that result together with this exact reviewed backport; do not claim the public
0.18.5 release was fixed upstream. Remove the local patch when the GTK3/Tauri
stack can use an upstream version containing the fix, or when a compatible
maintained release becomes available. Re-audit the vendored code against new
advisories rather than treating it as permanently safe.

# Netwatch 0.19.3 on Android

The Android route fallback in `netwatch` starts an external `ip` process when
`/proc/net/route` is unavailable or has no default route. With Android 17 ARM64
translation this blocked both account creation and unlock while Iroh was
initializing. Ochat uses the default interface reported by `netdev` in the
same process. An offline device can continue with no default route.

The source comes from [netwatch 0.19.3](https://crates.io/crates/netwatch/0.19.3).
The archive SHA-256 is `39da9cad5f23aa43401f09497d3b280e51b5feba115d9ffbf38ca35d6ff95e96`.
The license files come from [the corresponding upstream commit](https://github.com/n0-computer/net-tools/tree/0030e57fc70981895bb86212ff0f059cc41c8a4e).
Compare `src`, `tests`, `build.rs`, the Cargo manifests and README with the
archive. The Android change in `src/interfaces/linux.rs` replaces the
Android fallback and compiles the old command output parser only in tests.
The desktop route implementations are unchanged.

Before removing the patch, test the signed ARM64 APK on an Android 17 x86_64
emulator with ARM translation. Create an account in airplane mode, restart,
unlock, then restore connectivity and check that a peer can connect.

## Netwatch on iOS

The normalized `Cargo.toml` selects netdev 0.48.1 on iOS only. Version 0.46.3
uses the macOS-only `libc::in6_ifreq` type when compiled for iOS. The new
version limits that code to macOS. Interface enumeration stays enabled, with
no gateway or Wi-Fi features. iOS lacks the macOS routing socket ABI, so
`build.rs` excludes iOS from the BSD backend. The iOS backend in `interfaces.rs`
reports no router or default route. The passive netmon actor receives changes
through Ochat's Network.framework monitor and Iroh's `network_change()`.
Other targets keep their versions. The archived `Cargo.toml.orig` remains
unchanged. Check both Apple ARM64 targets and exercise reconnects before
retiring this patch.
