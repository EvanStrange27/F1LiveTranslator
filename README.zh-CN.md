# F1LiveTranslator

[English](README.md) · **简体中文**

在 Windows 上看 F1 TV 时，把播放器的英文字幕和中文译文一起显示在置顶浮窗中。你可以给比赛时刻打标记，赛后搜索看过的解说，也可以在 iPhone 或 iPad 上离线重读档案。桌面端和阅读器的界面均为简体中文。

| 下载 | 使用条件 | 获取最新版 |
| --- | --- | --- |
| Windows 桌面端和浏览器扩展 | Windows x64、Edge 或 Chrome 116+、可播放且有英文字幕的 F1 TV 账号，以及翻译服务的 API Key | [Windows 安装包](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/F1LiveTranslator-Setup.exe) |
| iPhone / iPad 只读档案客户端 | iOS 或 iPadOS 18+、桌面端生成的档案，以及可用的签名或侧载工具 | [未签名 IPA](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/F1LiveTranslator-Reader-unsigned.ipa) · [AltStore Classic 订阅源](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/source.json) |

**收藏[最新发布页](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest)即可持续获取更新。** 上表链接会随正式版切换。每次发布都附有版本说明和 [SHA-256 校验清单](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/SHA256SUMS.txt)。

## 第一次在 Windows 上看比赛

1. 安装后打开 **F1LiveTranslator**。在「设置」输入 OpenAI Key，或用「切换模型服务」填写兼容接口的地址、模型和 Key。
2. 在设置页点击「复制路径」。打开 `edge://extensions` 或 `chrome://extensions`，开启「开发人员模式」，选择「加载解压缩的扩展」，选中刚复制的目录。
3. 在 F1 TV 播放有英文字幕的比赛，回到桌面端选中播放器，点击「开始记录」。从这一步起，应用才会为观看内容请求翻译。
4. 点击「弹出字幕窗口」。浮窗锁定后可穿透鼠标，按 **Ctrl+Alt+U** 可解锁。记录期间，在播放器或桌面端按 **F** 即可标记当前比赛时间。

支持 WebVTT 的回放通常会预译后续约 30 秒，直播或无法预读的轨道则随字幕出现即时翻译。暂停会保留画面上的字幕。记录支持中英文搜索，可导出 TXT、JSON、中文 SRT 或双语 SRT。

## 在 iPhone 或 iPad 上阅读

在桌面端设置共享目录，例如 iCloud Drive 中的一个文件夹。等文件同步到移动设备，打开阅读器，点击「选择记录文件夹」，选中包含 `records/` 的上级目录。阅读器会导入看过的字幕与时刻标记，可以离线搜索，并单独记住这台设备的阅读位置。实时翻译由桌面端完成，视频继续在浏览器中播放。[阅读器使用与构建](ios/README.md)

## 如何更新

- **Windows**：打开「设置 → 软件更新 → 在 GitHub 查看最新版本」。从托盘退出旧版，运行新的安装包，再到浏览器扩展管理页重新加载扩展。安装器沿用项目原有升级标识，应用会识别已有档案。
- **iOS**：将[订阅源地址](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/source.json)加入 AltStore Classic 的 Sources，也可以每次下载 IPA 后自行签名。要覆盖安装，请沿用相同的签名身份与 Bundle ID。首个公开版使用 `org.f1livetranslator.reader`。如果旧私有版与公开版在设备上并列安装，重新选择共享目录即可导入档案，两次安装各自保存本机阅读位置。
- **源码用户**：在 `main` 分支运行 `git pull --ff-only`、`npm ci` 后重新构建。需要复现某一版时可签出对应标签。[历史版本](https://github.com/EvanStrange27/F1LiveTranslator/releases)

## 数据会去哪里

扩展通过本机回环地址与桌面端配对。开始记录或手动测试连接后，所选翻译服务会收到字幕和必要的上下文。桌面端使用系统安全存储保存 Key。OpenAI Key 跨设备同步需单独启用并设置口令。同步目录中的档案和预读包是**可读的 JSON**，能访问该目录的人也能看到观看记录。iOS 阅读器仅读取档案、标记与字幕时间数据，使用时无需翻译 Key。[档案格式](docs/FORMAT.md) · [密钥库格式](docs/VAULT.md)

## 代码沿革与上游项目

项目从自有的 **VideoLiveTrans** 网页字幕原型发展而来。桌面版通过 Electron 创建窗口，用 React 渲染界面，用 ws 与扩展通信，用 Koffi 调用 Windows 窗口接口。iOS 的 SwiftUI 客户端通过 JavaScriptCore 复用桌面端的档案规则，两端用同一组合成样本校验结果。F1 TV 提供当前播放器接口，Formula 1 官方赛果提供车手资料，翻译服务通过 HTTP 接入。逐项来源、继承关系与许可证见[代码沿革与第三方声明](THIRD_PARTY_NOTICES.md)。

## 从源码构建

桌面工具使用 Node.js 24+，Windows x64 安装包在 Windows 上构建。浏览器扩展随安装包交付。

```sh
npm ci
npm test
npm run dev
```

`npm run build` 检查类型并编译界面，`npm run pack` 在 `release/` 生成安装包。在装有 Xcode 和 iOS SDK 的 Mac 上，从仓库根目录运行 `bash ios/scripts/build-unsigned.sh` 可构建未签名 IPA。[iOS 构建细节](ios/README.md) · [发版流程](docs/RELEASING.md)

本项目由独立开发者维护，自有代码和文档保留权利。第三方组件沿用各自许可证。[项目权利声明](LICENSE.md) · [第三方声明](THIRD_PARTY_NOTICES.md)
