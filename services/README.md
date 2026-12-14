# 议事桌自托管协作

在 Windows 或 Linux 主机安装 Node.js 24 或更新版本。压缩包保留 `core` 和 `services` 的相对目录，服务无须安装 npm 依赖。

使用 PowerShell 初始化当前服务进程的配置，后续重启复用同一令牌和数据库密钥。

```powershell
$env:COUNCIL_SYNC_OWNER_TOKEN = node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
$env:COUNCIL_SYNC_STORAGE_KEY = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
$env:COUNCIL_SYNC_DATA = 'council-server-data'
node services/collaboration.mjs
```

服务默认只监听 `http://127.0.0.1:18110`。桌面应用在设置中保存这个地址和所有者令牌后，可以加入指定房间、签发邀请和共享会议。对其他设备提供服务时，设置 `COUNCIL_SYNC_HOST`、`COUNCIL_SYNC_PORT`、`COUNCIL_SYNC_TLS_KEY`、`COUNCIL_SYNC_TLS_CERT`。桌面端应使用原证书对应的 HTTPS 地址。

数据目录中的 `collaboration.sqlite` 使用应用层加密。保留数据目录和存储密钥即可迁移服务。协作成员收到公开事件和用户显式共享的材料。模型请求仍由主持设备向它自己的本机推理服务发送。
