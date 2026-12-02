# F1LiveTranslator iOS / iPadOS

原生 SwiftUI 只读档案客户端，简体中文，最低 iOS / iPadOS 18。从 [English](../README.md) 或 [中文首页](../README.zh-CN.md) 可获取桌面端和当前正式版。

## 使用

1. 启动后选择「选择记录文件夹」，在系统文件选择器中打开电脑端正在使用的 `F1LiveTranslator` 目录。应选择包含 `records` 的项目目录，而不是其中的单个 JSON 文件。
2. 已保存的比赛按档案更新时间排列。进入比赛后可切换双语、中文或英文，查找正文，打开已有的时刻标记。
3. 首次阅读参考电脑视频进度；存在多个分支时选择一个起点，也可从首条开始。之后优先恢复本机段落位置。搜索和 Flag 跳转优先于恢复。
4. App 进入前台、前台每 60 秒及手动刷新时检查源目录。界面展示最近检查时间与读取问题；文件是否已从另一设备同步到达取决于系统文件服务。
5. 离线或目录授权失效时继续阅读已导入副本。更换目录需确认并重建本机档案。「仅清除本机数据」忘记目录并清除本机记录、设置和位置。

只读范围是 App 对所选目录的操作：仅枚举和读取 `records`、`annotations`、`subtitles` 数据包。混合字幕包中的预译项会参与整包校验，但不导入观看正文；只保留时间校正所需的源字幕。不枚举或读取 `secrets`，没有翻译请求、视频播放、云端编辑、收藏、分享或导出功能。

## 未签名 IPA

当前[未签名 IPA](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/F1LiveTranslator-Reader-unsigned.ipa) 适用于 iPhone 和 iPad 上的 iOS / iPadOS 18+。公开版 Bundle ID 为 `org.f1livetranslator.reader`。请使用自己的签名方式安装，或在 AltStore Classic 中添加[更新订阅源](https://github.com/EvanStrange27/F1LiveTranslator/releases/latest/download/source.json)。后续沿用相同签名身份及应用标识。

## 构建与验证

在装有 Xcode、iOS SDK、Python 3 和 Swift 工具链的 Mac 上构建。源码工程的部署目标为 iOS 18.0。原生依赖随系统提供。

在 Mac 仓库根目录运行：

```bash
# Node 24+：协议与桌面端回归
npm ci
npm test

# 重建固定输入和桌面端预期；协议实现改变时运行
node tools/generate-ios-fixtures.mjs

# 原生 JavaScriptCore / CryptoKit / SQLite 测试
cd ios/ReaderCore
swift test
cd ..

# iPhone 16 Pro 界面测试（目标模拟器须已安装）
bash scripts/validate.sh 'platform=iOS Simulator,name=iPhone 16 Pro'

# 其他已安装的模拟器可用 xcrun simctl list devices available 查询

# 不需要开发者账号的设备版 IPA
bash scripts/build-unsigned.sh
```

也可用 Xcode 打开 `F1LiveTranslator.xcodeproj`，选择共享 Scheme `F1LiveTranslator` 运行模拟器。`scripts/generate-project.py` 使用 Python 标准库重建已提交的工程；添加源文件后运行此脚本。图标源码为 `scripts/make-icon.swift`，生成的 PNG 已随工程提供。

`validate.sh` 先跑 ReaderCore XCTest，再跑 App UI 测试。UI 测试通过 Debug 启动参数使用独立测试数据库和合成源目录，不连接真实 iCloud。Release 不包含测试启动代码；IPA 打包器排除测试输入文件，并校验平台、架构、资源和签名状态。

## 实现边界

| 层 | 入口 | 职责 |
| --- | --- | --- |
| 源目录 | `ReaderCore/Sources/ReadOnlyFolderSource.swift` | 协议仅提供枚举与读取；白名单目录、协调读取、大小上限、取消操作、稳定文件收据 |
| 包校验 | `ReaderCore/Sources/ReaderRuntime.swift`、`Resources/ReaderRuntime.js` | 执行应用内可信规范化函数；原始 JSON 仅作函数参数；保留未知字段参与 SHA-256，随后校验类型 |
| 本机仓库 | `ReaderCore/Sources/SQLiteStore.swift`、`ArchiveRepository.swift` | 每包事务、重复幂等、冲突回滚、源时间升级、收据、bookmark、本机设置与位置 |
| 阅读投影 | `ReaderRuntime.js`、`Sources/Models.swift` | 与桌面端兼容的译文选择、自然分段、已观看英文关联、进度父链和标记删除；搜索及跳转 |
| 界面 | `F1LiveTranslator/` | 手机导航、iPad 分栏、阅读与恢复、目录选择、刷新与重置 |

共享协议遵循 [FORMAT.md](../docs/FORMAT.md)，没有改写桌面端同步格式。源包被电脑端整理删除后，本机已导入事件不会跟随删除。同 ID 不同内容拒绝整包，错误包不会阻塞其他包。

目录访问使用系统目录选择器、security-scoped URL、bookmark 和 `NSFileCoordinator`，见 [Apple 目录访问说明](https://developer.apple.com/documentation/uikit/providing-access-to-directories)。数据库、WAL/SHM、bookmark、设置和位置均位于私有 `Library/Application Support/F1LiveTranslatorReader` 目录，并在保存后设置排除备份标记。未启用 CloudKit、iCloud 容器或云端设置同步。该标记是对系统备份的指示，不能绝对保证数据不会出现在系统备份或恢复中，见 [Apple 备份说明](https://developer.apple.com/documentation/foundation/optimizing-your-app-s-data-for-icloud-backup)。

脚本会在 `ios/build/` 输出带版本号的 IPA、SHA-256 和 `artifact.json`。公开 Release 使用固定下载文件名，并在校验清单中记录该包的 SHA-256。
