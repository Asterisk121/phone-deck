# Phone Deck handoff · 20 December 2026

Start in `Desktop\PhoneBox\phonebox-safe`. It is the Git repository. The parent folder contains the owner's Claude instructions, the versioned archive and an empty `wakey_dl` folder. All changes were local. No push, tag, publication or installation was performed.

## Start here

1. Check `git status -sb` and `git log -6 --oneline` for later edits. The last release tag at handoff was `v1.0.0-beta.21`.
2. Run `node scripts/verify-release.mjs` from the repository root to learn the current signing status. The verifier compares the installer and APK against the signed list for the version in source. A pending file alone has no release authority.
3. See [setup](SETUP.md) for the Android flow and [local checks](../README.md#local-checks) for the exact build commands.

## Release boundary

The pre-existing beta.22 installer and APK in `release/` predate the refactoring below. Commit `98e9d5f` captures the eight local source edits present when this work began. The existing binaries were retained. Their metadata identifies beta.22. They have not been rebuilt from the later commits or proven reproducible. The APK passed Android signature verification with the same certificate as beta.21.

At the last check, the beta.22 checksum list was pending the owner's update key password. The previous signed list covers beta.21. Run the verifier first in case signing has since completed. If still pending, the owner can finish the hidden `Keystore password:` prompt on the PC. If that window closed, run the following from the repo root in an interactive PowerShell window. Only start one signer at a time.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\sign-release.ps1
node scripts/verify-release.mjs
```

Keep the existing private keys outside the project. The password belongs only at the local keystore prompt. Do not publish a pending list or combine binaries with another version's signature. For a build containing the newer source changes, use a fresh version and Android version code, then follow the [release steps](../README.md#releasing). The application update signature is separate from Windows Authenticode.

## What changed

| Local commit | Work |
| --- | --- |
| `98e9d5f` | Original Wi-Fi QR grouping and saved Wi-Fi connection changes for beta.22 |
| `9f1ebe2` | Extracted HTTP helpers, static panel files and PC settings routes from the Node server |
| `76d48a2` | Split React settings into feature modules, shared controls, API and settings model. Added rendering and logic tests |
| `beb8c09` | Saved Wi-Fi address and pin together, added Android unit tests and connected both new suites to CI |
| `c82db82` | Added release verification, revised setup and README and tracked missing screenshots |

The archive at `..\old-releases\README.md` indexes 20 historical versions. Beta.13 was absent. Beta.5 had only an APK. Four distinct alternate installer builds are marked `-local-<hash>`. Fourteen matching binaries were removed after hash comparison. No distinct build was discarded.

## Verification at handoff

- 374 agent tests, 8 panel tests and 5 Android unit tests passed. TypeScript and the Vite production build passed. Gradle assembled the debug APK with JDK 21 and Android SDK 36.
- All 21 APK sidecar hashes matched. Nine archived checksum lists matched their files and all seven archived signatures present verified. The new verifier accepted a beta.21 test copy and rejected a mismatched copy.
- Still to exercise on hardware — real USB and Wi-Fi reconnects, revocation, camera, microphone, display streaming, a Windows installer run and an installed-copy update.
