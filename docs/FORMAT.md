# F1LiveTranslator 档案协议 v1

供 Windows 与未来 iOS 客户端共享。文本为 UTF-8，媒体时间使用整数毫秒；本机 SQLite 不参与文件同步。

## 发布目录

```text
F1LiveTranslator/  # 升级配置继续使用原 VideoLiveTrans 目录
  records/<发布设备 UUID>/<数据包 UUID>.json
  subtitles/<发布设备 UUID>/<缓存包 UUID>.json
  annotations/<发布设备 UUID>/<标记资料包 UUID>.json
  secrets/<密钥库 UUID>/wrap.json
  secrets/<密钥库 UUID>/revisions/<版本 UUID>.json
```

数据包发布后不修改。临时文件以 `.tmp` 结尾，读取端忽略。写入者在目标目录完成临时文件写入、flush、关闭，再 rename，不能用跨卷移动冒充原子发布。失败保留本机 outbox。0.5 的历史整理会发布内容等价的新包，再移除原小包，事件身份和 v1 协议不变；读取端不能把文件被删除解释为记录被删除。

数据包包含 `format:"videolivetrans-archive", version:1, id, events, sha256`。校验值是去除 `sha256` 属性后规范化 JSON 的 SHA-256 十六进制摘要。

规范化规则：对象属性按 UTF-16 字典序排列；保留数组顺序；无空格；使用 JSON 字符串转义，不额外转义中文或 `/`；数值采用 ECMAScript JSON 表示。持久化媒体时间、token 数及微美元费用使用整数。实现见 `core/files.mjs` 的 `canonical`。未知主版本、校验失败或未下载完整的文件不导入。

## 事件

事件信封包含 `version:1, id, type, mediaId, deviceId, createdAt, data`，时间为 UTC ISO 8601。`mediaId` 为 F1 TV 内容 ID，不依赖可编辑标题。

| type | data 的关键字段 |
|---|---|
| media | title, url, kind；URL 仅保留内容路径和 action=play |
| recording | id, startedAt |
| cue | id, recordingId, trackId, en, startMs, timebase, epoch, previous |
| cueEnd | cueId, endMs, revision, reason |
| translation | cueId, text, model, status, promptVersion, usage, costMicrousd, firstTokenMs, completeMs, cached；失败可带 error |
| progress | positionMs, recordingId, timebase, parents |
| rename | title |

`timebase` 为 `f1tv-content-ms`，取自 SDK 内容时钟。0.3 使用 `TimingListenerConfig.interval=20`，不将 HTML video.currentTime 当作同一时间基准。cue 事件保留观测值；导出可用已验证的源时间替换，并保留 observedStartMs、observedEndMs、timingSource、sourceCueId。字幕替换、清除、暂停、跳转或结束时关闭观测区间；跳转增加 epoch，不能跨跳转拼接时长。

## 独立预读缓存 v1

`subtitles/` 数据包为 `format:"f1livetranslator-subtitles", version:1, id, records, sha256`，与观看档案独立版本化，校验和原子发布规则相同。每包最多 500 条；非法记录导致整包回滚。旧客户端可忽略此目录，原观看档案协议和安装身份不变。

- `kind:"source"`：id、mediaId、trackId、startMs、endMs、en、verified。id 为场次、轨道、源时间和英文的规范 JSON 摘要；verified 表示与当前播放器字幕核对成功，只能从 false 升为 true。
- `kind:"translation"`：key、result。旧 key 使用 `{input:{text,previous},model,prompt}`；0.4 使用有界句组 `input:{cues,previous,profile,drivers,complete}`，每条 cue 含 id、en、startMs、endMs，previous 是前两个完整句子。profile 含 season、eventId、catalogRevision；完整输入、模型及提示词版本共同参与摘要。result 含整句 text、按原 ID 排列的 `segments:[{cueId,text,runs}]`、profile，以及实际模型、serviceTier、usage、estimatedUsd、firstTokenMs、completeMs。同一 key 已存在完整结果时复用；旧 key 和结果仍可读，不自动整库重译。
- 缓存不产生 recording、cue、progress 事件。未播放字幕不进入观看记录或导出；已观看 cue 按场次、轨道、英文及邻近时间匹配源字幕。
- 浏览器内解析临时签名字幕地址；JSON 缓存和桌面服务只收到文本、轨道及整数毫秒，永不保存该地址或 F1 TV 登录凭据。

## 0.4 车手语义与显示状态

原观看档案的 translation 事件增加可选 `runs`、`profile`，不增加旧版不认识的事件类型。`runs` 是 `{text,driver?}` 数组，所有 text 相连必须等于纯中文 text。driver 保存当时解析的稳定 id、nameZh、shortZh、number、teamId、teamName、color、season、eventId、catalogRevision；号码和颜色从本地官方出场资料解析，不接受模型指定的样式。错误或不完整片段降级为普通文字。

JSON 导出保留语义片段，TXT／SRT 追加可读的 `(号码)`，无 HTML、CSS 或 Markdown。旧译文没有 runs 时直接显示原文本。单次句组请求费用仅在首个归档片段计费，其他分段复用，不按字幕数重复计算。

即时界面消息含独立的 `displayedEn` 和 `displayedZh`，两者各保留 cueId、startMs、generation；消息共享单调递增 captionRevision。`current` 表示真实有效期内的字幕，过期后可为空；显示保留不延长 cueEnd，不改变补译条件。新版本快照保护旧版本界面消息，跳转、换场、换轨、停止和断开连接清空显示。

## 0.5 中文自然分段

预译输入增加 `layout:"natural"`，缓存 key 使用新的提示词版本；旧档案和有效缓存保留，不自动整库重译。每次仍为有界句组，模型输出 `blocks:[{sourceCueIds,anchorCueId,criticalCueIds,parts}]`。来源必须为输入中连续、顺序正确的字幕 ID，覆盖全部输入；相邻片段可复用同一英文 ID，支持长英文内拆分短语。

每段中文最多 42 个字符；提示要求尽量在 7 秒以内的来源范围内完成一个短语，避免整段延后。正常短句可更短，不填充无意义文字。

本地计算 `startMs`、`endMs`，模型不生成时间。起点不早于锚点、最后来源起点减 1200ms，以及所有关键来源起点；关键来源由模型声明和本地赛事关键词共同确定。相同起点的多个片段按中文长度加权分配到来源结束／下一起点。不存在词级语音对齐，不声称关键字可精确到语音发声时刻。

缓存结果保存 `layout:"natural"`、`timingVersion:"natural-zh-v2"`、`unitId`、`text`、`blocks`，每个 block 包含稳定 `id`、unitId、index、text、startMs、endMs、sourceStartMs、sourceEndMs、sourceCueIds、anchorCueId、criticalCueIds、timingVersion、runs。主界面与浮窗的 `displayedZh.cueId` 此时是中文 block ID，不能再假设它等于英文 ID。前台以内容时钟切换；英文按原轨道独立推进。

原 `translation` 事件增加可选 `natural:true`、`naturalUnitId`、`naturalBlocks`。一个已观看英文 cue 可以先得到 `text:"", naturalBlocks:[]` 的就绪标记，表示对应句组已经翻译、但尚无中文片段达到观看时间；它不是待翻译或失败。实际观看到中文片段后追加包含它的翻译修订，旧事件不覆写；补译只覆盖已记录的观看边界。未来片段留在缓存，不创建观看原文或进度。

档案阅读视图按 block ID 汇总，关联已观察的英文来源。JSON `cues` 为阅读视图，`sourceCues` 单独保留原始英文及观测／验证后的源时间；中文和双语 SRT 使用中文片段时间，不能按相同英文误合并两个中文 block。TXT／SRT 仅输出文字及号码，JSON 保留语义片段。

## 独立标记资料 v1

`annotations/` 包为 `format:"f1livetranslator-annotations", version:1, id, events, sha256`；规范化、校验及原子发布同上。旧客户端忽略此目录，不改变原 archive v1 记录类型。

事件信封为 `version:1, id, kind, mediaId, deviceId, createdAt, data`：

| kind | data |
|---|---|
| flag | positionMs、timebase、recordingId、en、zh、enCueId、zhCueId、epoch |
| deleteFlag | flagId |
| profile | season（整数或 null）、eventId（场次稳定 ID 或 null） |

positionMs 由浏览器 SDK 内容时钟在按键／点击时采集，不使用字幕起点；en/zh 为当时可得的显示快照，字幕引用可以为空。重复事件幂等，同 ID 不同内容拒绝。删除以独立 tombstone 持久化，即使先于原标记到达也生效。并发 profile 按 createdAt、id 排序选最后一个；`season:null,eventId:null` 恢复标题自动识别。标记与设置都不产生观看进度。

车手主资料存于 `core/data/drivers.json`，含独立 revision、verifiedAt、稳定车手 ID、赛季事件列表及每场出场条目与来源。扩展赛季无需修改档案协议。同步的是用户的赛季／场次选择及译文语义快照，不要求另一端在读取旧译文时重新调用模型。

## 合并与续播

- 事件 ID 幂等去重；同 ID 不同内容视为冲突，整包回滚。
- 允许翻译、结束时间、重命名先于原文或场次到达。
- 重复观看保留来源。SRT 派生视图合并同轨道、同英文且时间重叠的片段；不同时间的重复文字不能全局去重。
- `progress.parents` 引用本次承接的进度事件。没有被引用的事件为分支头；单一分支自动续播，多分支让用户选择，禁止按文件时间或“最大播放位置”覆盖。
- 主动后退后的较小位置是有效进度。进度独立于字幕采样。
- 原文先完成本机事务，再翻译；迟到、失败和乱序 API 结果不删除原文。

## 导出与 iOS

TXT、SRT、JSON 是派生阅读文件。SRT 排除未闭合区间，待译部分明确标注；记录存在不代表整场字幕已完整获取。

未来 iOS 使用目录选择器授权同一目录并保存 security-scoped bookmark，协调文件读取与下载。Windows 每 15 秒检查变化，由文件监听触发增量扫描，并至少每分钟完整核对目录；用户手动检查和续播前强制核对。导入收据 `(path,size,mtime)` 保存在本机 SQLite，重启不重读未变化包。失败文件不记成功收据，也不会阻止同目录其余完整包导入。

普通发布约每分钟，或待发布内容达到约 256 KiB；暂停、停止、退出、明确操作标记时立即发布。目标包约 256 KiB（单条不可拆分记录允许更大），字幕与标记包仍最多 500 条。相同设备、场次、观看记录和毫秒位置的相邻进度不重复保存；新观看、不同分支或真实位置变化仍产生进度。

每六小时在暂停／空闲且无翻译请求时尝试整理本设备小包，只处理至少两分钟前、少于 64 KiB、同目录累计至少 64 个的小文件。先在同步目录外保存逐字节备份，检查原／新包校验和及内容集合，再删除原小包；删除前再确认原文件未变且真实路径仍在同步根目录内。事件、父链、删除记录全部保留，空姓名的已知无效缓存可剔除；不动其他设备目录或密钥库。中途中断最多产生可幂等导入的重复包，不依赖另一端确认接收才保持内容完整。

不承诺 iCloud 到达时限或 iOS 关闭 App 时持续运行。

原型 reports 中缺少场次、时间轴和事件身份的日志，不自动混入正式档案。


## 0.6 服务配置与字幕样式（本机）

`providers.local.json` 外层为 `{version:1,wrapped:base64}`，内容使用系统安全存储加密，内部是 selected 服务 ID 和 profiles。每组含稳定 UUID、接口地址、模型、独立 Key、协议、输出模式、RPM/并发和高级参数。本版不放入 iCloud；原 OpenAI portable vault 不变。未知费用保存 `costMicrousd:null,costKnown:false`，绝不把未知当作免费；已缓存译文复用成本为零。

原 SQLite setting `model` 继续表示 OpenAI 模型；增加 `reasoningEffort`。自定义服务激活状态与配置同库存储。`overlayStyle.fontSize` 继续代表中文，新增 `englishFontSize`，`opacity` 不变。标准 OpenAI 缓存键保持原规则，非默认推理及自定义服务增加配置维度，服务档位不改变译文语义缓存键。
