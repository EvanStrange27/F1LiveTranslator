# Code lineage and third-party notices

[English overview](README.md) · [中文说明](README.zh-CN.md)

## Where the application code comes from

The first public commit is a snapshot of the existing **VideoLiveTrans / F1LiveTranslator** project. The source tree, package manifests and project notes identify an earlier prototype from the same project. The available history identifies no external application fork or imported third-party application source tree.

| Part | Relationship |
| --- | --- |
| Browser prototype | The early in-page caption overlay and local HTTP bridge are preserved in [browser/live-translation.js](browser/live-translation.js) and [server/translation-bridge.mjs](server/translation-bridge.mjs). The prototype and current desktop translator use the project's [OpenAI translation module](server/openai-translation.mjs). |
| Windows application | The current [browser adapter](extension/page-adapter.js) sends player events through the extension and a paired loopback WebSocket. The [desktop service](desktop/service.mjs) schedules translation and recording. The [archive](core/archive.mjs), subtitle timing, annotations and sync packet formats belong to this project. Legacy archive identifiers retain the earlier VideoLiveTrans name. |
| iPhone and iPad reader | SwiftUI and a local Swift package implement the reader. Its [bundled JavaScript](ios/ReaderCore/Resources/ReaderRuntime.js) adapts the desktop canonicalization and transcript-selection rules for JavaScriptCore. [Desktop-generated fixtures](tools/ios-fixtures.mjs) are exercised by the [Node tests](tests/ios-reader.test.mjs) and [native tests](ios/ReaderCore/Tests/ReaderCoreTests.swift). The reader shares a file format with the desktop app. |

## Distributed runtime components

| Upstream | How this project uses it | Terms and attribution |
| --- | --- | --- |
| [Electron](https://github.com/electron/electron) 45.3.2 | The desktop process, Chromium renderer, secure credential storage and native windows run on Electron. Its distribution includes Chromium, Node.js and their components. | [Electron MIT notice](licenses/Electron.txt). The Windows installation includes `LICENSE.electron.txt` and `LICENSES.chromium.html`. See also [Node.js component notices](https://github.com/nodejs/node/blob/main/LICENSE). |
| [React and React DOM](https://github.com/facebook/react) 19.3.1, Scheduler 0.28.0 | Vite bundles the React renderer and its Scheduler dependency into the desktop UI. | MIT. [React](licenses/React.txt) · [React DOM](licenses/React-DOM.txt) · [Scheduler](licenses/Scheduler.txt) |
| [ws](https://github.com/websockets/ws) 8.23.0 | Implements the WebSocket server for the local extension bridge. | [MIT notice](licenses/ws.txt) |
| [Koffi](https://github.com/Koromix/koffi) 3.3.8 | Calls Windows `user32.dll` to drag the non-activating subtitle window. Koffi supplies the native binding and includes Node-API support headers. | [Koffi MIT notice](licenses/Koffi.txt) · [node-addon-api](licenses/node-addon-api.md) · [node-api-headers](licenses/node-api-headers.txt) |
| [Vite](https://github.com/vitejs/vite) and [Rolldown](https://github.com/rolldown/rolldown) | The generated UI bundle includes a module-preload polyfill and module interop helpers. | MIT. [Vite core](licenses/Vite.md) · [Rolldown](licenses/Rolldown.txt) |
| [SQLite](https://sqlite.org/) | The desktop code uses Node's built-in `node:sqlite`. The reader links Apple's system `libsqlite3`. | [SQLite dedication to the public domain](https://sqlite.org/copyright.html) |

The Windows installer ships the notices in `resources/licenses/`. The iOS target uses Apple-provided SwiftUI, Foundation, CryptoKit and JavaScriptCore. [ReaderCore's package manifest](ios/ReaderCore/Package.swift) declares no external Swift package dependencies.

## Build and test tools

| Upstream | Role | Upstream license |
| --- | --- | --- |
| [Vite](https://github.com/vitejs/vite), [TypeScript](https://github.com/microsoft/TypeScript) | Bundle the renderer and check types | Vite MIT, TypeScript Apache-2.0 |
| [electron-builder](https://github.com/electron-userland/electron-builder), [NSIS](https://nsis.sourceforge.io/) | Produce the Windows x64 installer | electron-builder MIT, [NSIS component terms](https://nsis.sourceforge.io/License) |
| [Playwright](https://github.com/microsoft/playwright), [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) | Browser acceptance tooling and development type declarations | Playwright Apache-2.0, DefinitelyTyped MIT |

Direct package versions and transitive dependency metadata are pinned in [package-lock.json](package-lock.json). The public regression suite uses Node's built-in test runner.

## External services and data

- **F1 TV and Tiledmedia.** The extension reads the active player's caption track, timing and playback interfaces in a user's existing session. The player and SDK are supplied by the site. This repository distributes the adapter. [Player integration](docs/PLAYBACK.md)
- **Formula 1 race data.** The [roster builder](tools/build-driver-data.mjs) reads public results. The [driver catalog](core/data/drivers.json) keeps event-level source URLs alongside roster facts, Chinese names and aliases. Formula 1 data and marks belong to their respective owners. [Official results](https://www.formula1.com/en/results/2026/drivers)
- **Translation services.** The project implements HTTP clients for OpenAI Responses and configurable compatible APIs using `fetch`. Users provide credentials for their chosen provider. The repository distributes the clients and prompts. [Translation routing](server/translate.mjs)

## 中文摘要

早期项目名为 **VideoLiveTrans**。网页双语字幕原型与当前桌面程序共享本项目的翻译模块。桌面版发展出了独立扩展、浮窗、档案及同步协议。iOS 阅读器用 SwiftUI 编写，并将桌面的 JSON 规范化、字幕选择和阅读投影逻辑移植到 JavaScriptCore，两端使用同一组合成数据校验结果。现有项目记录未指向另一个开源应用作为母项目。

Electron、React、ws、Koffi 是桌面运行所用的第三方组件。构建和测试使用 Vite、TypeScript、electron-builder、NSIS 等工具。F1 TV/Tiledmedia 提供网页播放接口，Formula 1 公开赛事结果提供车手资料，模型服务通过 HTTP 接入。各组件的用途、上游链接和许可证见上表。[自有代码权利声明](LICENSE.md)
