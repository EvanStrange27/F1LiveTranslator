# 跨平台密钥库 v1

API Key 与比赛文本分开保存。iCloud 只收到加密凭据及被同步口令包裹的主密钥。Windows 本机副本由 Electron safeStorage / DPAPI 保护，放在同步目录之外。当前 iOS 阅读器仅读取比赛档案，密钥库由桌面端管理。

## 固定参数

- 口令：NFC 规范化后 UTF-8，不 trim、不改变大小写。
- KDF：PBKDF2-HMAC-SHA256，600,000 次，随机 32 字节 salt，输出 32 字节 KEK。
- 主密钥：独立安全随机 32 字节。
- AEAD：AES-256-GCM，每次新随机 12 字节 nonce，16 字节认证标签。
- 二进制：标准带 padding 的 Base64。
- wrap.json 加密原始主密钥字节；凭据版本加密 UTF-8 JSON。

外层为 `{protected, nonce, ciphertext, tag}`。`protected` 是元数据 JSON 原始 UTF-8 字节的 Base64；解码后的原始字节直接作为 GCM AAD，不得重新序列化后验证。

公共元数据：`format:"videolivetrans-vault", version:1, aead:"AES-256-GCM", vaultId, masterKeyId, kind`。

`key-wrap` 另含 `kdf:{name:"PBKDF2", hash:"SHA-256", iterations:600000, derivedKeyBytes:32, encoding:"UTF-8", normalization:"NFC", salt}`。

`credential-revision` 另含 `revisionId, parents`。加密内容为 `{provider:"openai", key, updatedAt, deviceId}`。末四位不写明文元数据，解锁后才计算界面掩码。

## 校验与合并

先验证版本、算法、Base64、长度和固定 KDF 参数；GCM 认证完成之前不使用任何明文。未知版本不降级。

凭据版本不可变，parents 指向编辑时已知分支头。离线并发修改保留双方并暂停新的 API 请求，由用户选择或填写新值；解决冲突产生同时引用两支的新版本，不按时间覆盖。

忘记此设备只清除本机解锁副本。首版不提供原地修改口令和历史版本清理。全部设备均无法解锁时需要重新填写 API Key；比赛记录不受影响。

## Swift 对照

PBKDF2 使用 `CCKeyDerivationPBKDF` 和 `kCCPRFHmacAlgSHA256`。AES-GCM 使用 `AES.GCM.SealedBox(nonce:ciphertext:tag:)`；CryptoKit 的 combined 是 nonce、ciphertext、tag 的拼接，不可整体当作 ciphertext。

`tests/vault.test.mjs` 验证 Unicode 规范化、错误口令、篡改、KDF 参数拒绝、跨设备解锁和冲突。`tools/vault-vector.mjs` 生成只含虚构凭据的互操作测试向量，供 Swift 客户端对照；不得用于真实密钥库。
