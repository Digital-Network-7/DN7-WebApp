<p align="center">
  <a href="https://github.com/Digital-Network-7/.github/blob/main/profile/README.zh-CN.md"><img src="https://raw.githubusercontent.com/Digital-Network-7/.github/main/profile/assets/DN7.svg" alt="DN7" width="72" height="72"></a>
</p>
<h1 align="center">DN7 Web App · 网页客户端</h1>
<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

在浏览器中管理 Linux 主机。当前版本对接 [DN7 Server](https://github.com/Digital-Network-7/DN7-Server)，支持注册、登录、退出和持久化的设备与身份管理。桌面和窄屏界面沿用 [C2 工作台设计](https://github.com/Digital-Network-7/DN7-Design/tree/main/designs/DN7-WebApp/02-agent-workspace)。可在登录页或侧栏切换简体中文和英文。

## 打开工作台

请使用 Node.js 24.17 或更新的 24.x 版本和 npm。先按 DN7 Server 的说明配置存储与账户，在 `127.0.0.1:18700` 启动服务，允许来源 `http://localhost:5173`。再到本仓库根目录运行以下命令。

```sh
npm ci --ignore-scripts
npm run dev
```

在新版浏览器中打开 [localhost:5173](http://localhost:5173)。请保持域名和端口不变。本地 Vite 会检查 Host 请求头，仅将 `/api/` 转发给 DN7 Server。需要本地 HTTPS 时，用 `DN7_WEB_TLS_CERT` 和 `DN7_WEB_TLS_KEY` 两个变量分别指定受信任的 localhost 证书和私钥的 PEM 文件路径。两份文件均放在仓库外，并将 Server 的允许来源调整为 `https://localhost:5173`。

1. 注册账户。密码长度按 UTF-8 计算，范围为 12–128 字节。
2. 在**身份**中新建 SSH 身份，填写用户名，选择认证方式。
3. 在**设备**中添加主机地址、关联身份、分组和标签。通过 ⌘K 或 Ctrl+K 搜索。IPv6 地址不加方括号。
4. 点击设备中的身份名称查看关联设备。删除身份前请先解除全部关联。

身份记录只保存描述信息。请勿在任何描述字段中粘贴实际 SSH 密码或私钥。交互式 SSH、SFTP、Agent 配对与监控仍需后续接入。

## 会话和数据

网页使用同源 HttpOnly 会话 Cookie，CSRF 令牌仅存于内存。本地存储只保存语言偏好。退出登录会通知其他标签页，通知中不含凭据。列表按游标分页。更新与删除通过 `If-Match` 携带版本。发生并发冲突时，编辑器会保留草稿，直到用户主动刷新或关闭。写入失败后不会自动重试。

生产构建产物位于 `dist/`，需要 HTTPS 和同源的 `/api/v1/` 路由。开发、预览服务仅用于本机联调。正式环境需要独立网关和服务端权限校验。

## 验证

```sh
npm run check
npm test
npm run build
npx playwright install chromium
npm run e2e
```

单元测试覆盖接口边界和输入校验。浏览器测试使用独立的测试响应来复验错误、窄屏布局与键盘交互。运行真实联调时，先构建 DN7 Server 并保持两个本机端口空闲。

```sh
DN7_LIVE_SERVER=/path/to/dn7-server npm run e2e:live
```

联调套件在新建的私有目录中启动独立服务，创建测试账户，检查无障碍、资产编辑、双标签并发冲突和退出登录，进程结束时清理测试数据库。设置 `DN7_BROWSER=chrome` 可使用本机已安装的 Google Chrome，在独立上下文中运行。标准 CI 执行无需独立 Server 的测试。

## 相关项目

[DN7 Mini App](https://github.com/Digital-Network-7/DN7-MiniApp/blob/main/README.zh-CN.md) · [DN7 Server](https://github.com/Digital-Network-7/DN7-Server/blob/main/README.zh-CN.md) · [DN7 Relay](https://github.com/Digital-Network-7/DN7-Relay/blob/main/README.zh-CN.md)

[查看全部项目](https://github.com/Digital-Network-7/.github/blob/main/profile/README.zh-CN.md) · [提交问题或建议](https://github.com/Digital-Network-7/DN7-WebApp/issues)
