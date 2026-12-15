<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/header-light.png">
    <img src="assets/header.png" alt="GitFlumped: GitHub Desktop on Android" width="880">
  </picture>
</p>

<p align="center">
  <a href="../../releases/latest"><b>Download the latest APK</b></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/home-light.png">
    <img src="docs/screenshots/home.png" alt="The Changes view on a tablet" width="720">
  </picture>
</p>

---

## What it is

GitFlumped is not a lookalike. It runs GitHub Desktop's own React interface inside a WebView. The
parts that need Electron or Node (files, processes, sockets, credentials, menus) are replaced by
small shims that talk to native Android code, and Git runs as a real `git` binary that is bundled
inside the APK and unpacked on first start. You never see or manage it.

## Features

- **Everything Desktop does** for day to day work: clone, commit, branches, history, diffs, pull requests, stash, worktrees and sign in to GitHub
- **Built-in editor** with tabs, a file tree, syntax colouring, Find, Go to line, a row of extra keys for code and a Commit button
- **Phone layout** that folds Desktop's panes into a screen that fits, with drag handles you can edit under View > Edit layout
- **Pinch to zoom** the whole interface, or use View > Zoom. The built-in editor stays at 100% and has its own A− and A+ for text size
- **Trash** for discarded changes and removed repositories. File > Trash lists them and puts them back, and they are deleted for good after 30 days
- **Open with** any editor app, with favourite apps pinned to the top
- **Terminal** inside the app, opened in the repository folder
- **Follows the Android theme** (light or dark) when Theme is set to System
- **Updates itself.** New releases are downloaded, checked against `SHA256SUMS-android.txt` and installed, with a notification when it is done
- **Keeps working in the background.** Long Git jobs run under a foreground service so Android doesn't stop them

## Built-in editor

Open any file or the whole repository with **Open in Editor** (right-click a file, or the Repository menu). The editor is full screen and built for touch.

- **Tabs and a file tree** for the repository, with a dot on files that have unsaved changes
- **Syntax colouring** for common languages (JavaScript, TypeScript, CSS, HTML, JSON, Markdown, Python, Java and more)
- **Find and Go to line**, plus Undo and Redo
- **Extra keys row** under the text with Ctrl, Shift, Tab, arrows, Home, End, Find, Save and the symbols code needs (`{ } [ ] ( ) < > ; : / \` and more), so you don't hunt through the keyboard
- **Wrap** lines on or off, and **A−** and **A+** to change the text size. Both are remembered
- **Commit…** button to jump straight to committing what you changed
- **Safe saving.** Windows line endings are kept as they are, files that aren't plain UTF-8 text are refused instead of damaged, and if a file changed on disk while you were editing, you choose between Cancel and Replace
- **Fits phones and tablets.** On a narrow screen the top bar trims itself and the file tree slides over the text

## Install

1. Open the [latest release](../../releases/latest) on your device.
2. Download `GitFlumped-<version>.apk` and open it. Allow installs from your browser if Android asks.
3. Sign in to GitHub from the Accounts tab, or just open a local folder.

Needs Android 8.0 (API 26) or newer. Git is built for arm64 devices.

## Screenshots

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/history-light.png">
    <img src="docs/screenshots/history.png" alt="History with a diff" width="720">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/editor-light.png">
    <img src="docs/screenshots/editor.png" alt="The built-in editor" width="720">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/trash-light.png">
    <img src="docs/screenshots/trash.png" alt="The in-app Trash" width="720">
  </picture>
</p>


## How a build works

Nothing from upstream is stored in this repo. The GitHub Action:

1. downloads `desktop/desktop` (the latest stable release, found at build time, with its submodules),
2. bundles its UI together with the shims in `shim/` (webpack),
3. fetches Termux's arm64 `git`, `openssh` and `dash` packages, rewrites their install path to this
   app's private folder and compiles Desktop's credential trampolines with the NDK,
4. builds and signs the APK with Gradle.

## Folders

- `android/` the Android project (Gradle files, manifest, Java in `app/src/main/java/app/flumpd`, resources)
- `shim/` the TypeScript shims, CSS, page and webpack config that replace Electron/Node for Desktop's UI; `shim/stubs/` holds replacements for single modules
- `scripts/` build helpers (Termux git userland, credential trampolines, asset prep)
- `.github/workflows/main.yml` the build

## Building

Builds run for a release tag (`vX.Y.Z`), a push to `test-android` / `test-all`, or Run workflow.
Secrets: `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS` and `KEY_PASSWORD`. Optional:
`DESKTOP_OAUTH_CLIENT_ID` and `DESKTOP_OAUTH_CLIENT_SECRET` for your own OAuth app.
Releases carry `GitFlumped-<version>.apk` and `SHA256SUMS-android.txt`; the app updates itself from them.

## Terminal

"Open in terminal" opens a terminal inside the app, in the repository folder, running the bundled
shell. The terminal screen is Termux's (Apache License 2.0, see `android/native/NOTICE-termux.txt`)
and the shell programs are Termux's packages (mostly GPL), built for arm64.

## Licence

See `LICENSE`. GitHub Desktop is MIT licensed and Termux's packages keep their own licences (see above).
GitFlumped is not affiliated with or endorsed by GitHub.
