# F1LiveTranslator

**English** · [简体中文](README.zh-CN.md)

Watch F1 TV with English and Simplified Chinese captions side by side. The Windows app reads the English caption track from your browser, translates it with your chosen provider, and displays the result in a floating window. A companion reader lets you revisit the passages you watched on iPhone or iPad. Both apps currently have a Simplified Chinese interface.

| Get the app | Requirements | Download |
| --- | --- | --- |
| Windows desktop + browser extension | Windows x64, Edge or Chrome 116+, an F1 TV session with English captions, and a translation API key | [Windows installer](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/F1LiveTranslator-Setup.exe) |
| iPhone / iPad archive reader | iOS or iPadOS 18+, a desktop archive, and a signing or sideloading method | [Unsigned IPA](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/F1LiveTranslator-Reader-unsigned.ipa) · [AltStore Classic source](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/source.json) |

**Bookmark the [latest release](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest).** The download links above always point to the current public release. Each release includes notes and [SHA-256 checksums](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/SHA256SUMS.txt).

## First race on Windows

1. Install and open **F1LiveTranslator**. In **设置** (Settings), enter an OpenAI key or choose **切换模型服务** to configure a compatible endpoint, model and key.
2. In Settings, use **复制路径** to copy the browser extension folder. Open `edge://extensions` or `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select that folder.
3. Play an F1 TV session with English captions. In the app, select the player and click **开始记录** (Start recording). Translation requests begin when you start recording.
4. Open the subtitle window. It can sit over the player without taking keyboard focus. Press **Ctrl+Alt+U** to unlock it after enabling click-through. During recording, press **F** in the player or app to bookmark the current race time.

On supported WebVTT replays, the app translates roughly 30 seconds ahead. Live sessions and unsupported replay tracks use captions as they appear. Pausing keeps the current caption on screen. You can search the watched transcript and export it as text, JSON, Chinese SRT or bilingual SRT.

## Read the archive on iOS

Choose a shared folder such as iCloud Drive in desktop Settings. After its files reach your device, open the reader, tap **选择记录文件夹**, and choose the folder containing `records/`. The reader imports watched passages and flags, supports offline search, and saves its reading position on the device. The desktop app handles live translation and video playback stays in the browser. [Reader setup and source build](ios/README.md)

## Updates

- **Windows.** Open **设置 → 软件更新 → 在 GitHub 查看最新版本**, or use the latest-release link above. Exit the running app from the tray, run the new installer, and reload the unpacked extension in your browser. The installer reuses the project's Windows upgrade identifier and the app detects an existing archive.
- **iOS.** Add the [source URL](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/source.json) to **AltStore Classic → Sources**, or download and sign the IPA for each update. Use the same signing identity and bundle identifier for subsequent installations. The first public reader uses `org.f1livetranslator.reader`. If your earlier private build installs separately, select the shared archive again. Reading positions are local to each installation.
- **Source checkout.** On `main`, run `git pull --ff-only`, then `npm ci` and rebuild. To reproduce a particular release, check out its tag. [Release history](https://github.com/EvanStrange27/F1LiveTranslator/releases)

## Where your data goes

The extension pairs with the desktop app over loopback. Your selected translation provider receives caption text and nearby context when recording or testing the connection. The desktop app keeps provider keys in OS-protected storage. OpenAI key sync is opt-in and uses a separate passphrase. The archive and subtitle packets in a shared folder are **readable JSON**. Share that folder only with people who should be able to read your viewing history. The iOS reader imports records, annotations and subtitle timing from that folder and uses no translation key. [Archive format](docs/FORMAT.md) · [Key vault format](docs/VAULT.md)

## Code lineage and credits

F1LiveTranslator grew out of this project's **VideoLiveTrans** browser prototype. The Windows app uses Electron, React, ws and Koffi. Its archive format and subtitle selection rules are shared with the SwiftUI reader through an in-project JavaScriptCore implementation and cross-platform fixtures. F1 TV supplies the active player, Formula 1 results supply roster facts, and translation providers are called over HTTP. The provenance notes trace each relationship and link the upstream projects and licenses. [Code lineage and third-party notices](THIRD_PARTY_NOTICES.md)

## Build

Use Node.js 24+ for the desktop tools and Windows x64 to produce the installer. The bundled extension travels with the Windows app.

```sh
npm ci
npm test
npm run dev
```

`npm run build` type-checks and bundles the UI. `npm run pack` writes the installer to `release/`. For the reader, run `bash ios/scripts/build-unsigned.sh` from the repository root on a Mac with Xcode and the iOS SDK. [Reader build details](ios/README.md) · [Publishing a release](docs/RELEASING.md)

F1LiveTranslator is an independent project. The authors reserve rights to the original code and documentation. Third-party components retain their own licenses. [Project rights](LICENSE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
