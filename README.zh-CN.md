<p align="center">
  <a href="https://github.com/Digital-Network-7/.github/blob/main/profile/README.zh-CN.md"><img src="https://raw.githubusercontent.com/Digital-Network-7/.github/main/profile/assets/DN7.svg" alt="DN7" width="72" height="72"></a>
</p>
<h1 align="center">DN7 Web App · 网页客户端</h1>
<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

在浏览器中管理 Linux 主机。当前版本对接 [DN7 Server](https://github.com/Digital-Network-7/DN7-Server)，支持注册、登录、退出和持久化的设备与身份管理。桌面和窄屏界面沿用 [C2 工作台设计](https://github.com/Digital-Network-7/DN7-Design/tree/main/designs/DN7-WebApp/02-agent-workspace)。可在登录页或侧栏切换简体中文和英文。

使用[本机验证注册](https://github.com/Digital-Network-7/DN7-Server/blob/main/docs/enrollment.zh-CN.md)时，先填写 `@dn7.cn` 前的用户名，验证辅助邮箱后再设置密码。进入**账户 → 管理用户名**可核对年度次数、保护期和需要立即释放的旧地址。小程序自动分配名称的用户可跳过首次提示。公网保持关闭注册。

在同一私有模式下，进入**账户 → 小程序绑定**，验证密码后在自己的小程序输入绑定码。核对完整账号并同意后，回原网页填写小程序确认码和验证器动态码或辅助邮箱验证码。两端共用最长两分钟的期限。绑定成功后全部设备退出，重新登录仍是原账号。公网构建不显示绑定入口。

在已启用收件箱保护的私有环境中，原辅助邮箱无法使用时，进入**账户 → 更换辅助邮箱**。输入新外部邮箱、当前密码和验证器动态码，再提交新邮箱验证码与一枚未使用的恢复码。投递服务确认接收原邮箱的警告后等待 72 小时，刷新申请并在随后 24 小时内再次验证。可随时取消申请，已消耗的恢复码不退还。最终确认后换绑并退出全部设备。若未收到操作结果，请先核对状态和安全通知。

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

身份记录只保存描述信息。请勿在任何描述字段中粘贴实际 SSH 密码或私钥。SSH 和文件任务分别授权，仅配对 Agent 不会授予这两项权限。

## 账户与个人方案

点击头像查看当前方案、权益有效期、带宽和调度。月费和年费以当前登录的服务端提供的人民币价格为准。个人方案对比只读，不提供支付或管理操作。

当前权益和方案对比按方案显示带宽和调度标签。下表括号内的数值与顺序仅供查阅，界面只显示标签。此调整仅影响显示，实际带宽、调度顺序、流量额度和用量统计均保持不变。

| 方案  | 带宽            | 调度             |
| ----- | --------------- | ---------------- |
| Free  | 高速（10 Mbps） | 常规（第三顺序） |
| Pro   | 极速（30 Mbps） | 优先（第二顺序） |
| Ultra | 极速（30 Mbps） | 优先（第一顺序） |

面板从 `GET /api/v1/account/membership` 读取数据，复核登录会话后才显示。打开面板期间，在权益到期、UTC 月份切换、页面重新可见时自动刷新，前台每分钟复核一次。工作台的方案标记显示上次核对的结果。接口不可用时仍能退出登录。

流量按 UTC 自然月统计，与权益有效期分开显示。未启用计量或本月还没有任务记录时，用量保持空白。服务端暂时无法确认统计月份时，月份和用量都显示为不可用。

账户页分别显示已确认的上传、下载和高速流量。节点预留可能包含已结束任务中尚待核实的部分，单独列出，不计入已用量。展开明细可查看二进制单位背后的精确字节数。

展开**历史用量**后，工作台才会请求 `GET /api/v1/account/usage?limit=6`，默认查看包括本月在内的最近六个 UTC 自然月，可切换为十二个月。横条对比各月已确认上传和下载的总量。暂无记录的月份与已确认零用量分开显示。选择月份可查看精确字节数。冻结部分已包含在预留量中，不另加到已用量。

停用计量后仍可查看已有记录。历史接口不可用时仍可查看当前方案或退出。工作台在显示历史响应前再次核对登录会话，页面切到后台时关闭并清除历史视图。

当前方案的高速流量上限为正且用量已确认时，面板显示进度。降级后若本月已用量超过新上限，仍显示完整用量并标明已超额。配置了超额限速时，方案对比只标明“限速”，不显示具体速率。未配置的高速流量上限和超额限速不作推断。

## 私有网络

在本机工作台点击私网图标打开[私网配置](https://github.com/Digital-Network-7/DN7-Server/blob/main/docs/networks.zh-CN.md)。创建时选定分区，之后不可更改。Free 可用 1 个中国大陆私网，Pro 和 Ultra 可用 2 个和 5 个私网，两个分区共用额度。每网设备数不限。

到期提醒会列出受影响的配置。通过**调整保留顺序**预览保存后立即生效的变更及会员到期后的影响。Server 先核验分区，再应用指定次序。冻结配置保留且不占用名额。其他标签页修改过清单或写入结果无法确认时，请刷新核对后再决定是否重试。托管接口未开放私网编辑。设备接入和流量转发仍然关闭。

打开**设备申请**，选择已确认待命的设备，核对名称和 Agent 标识后提交。Server 校验分区。刷新可查看 Relay 是否已确认通知。回执只表示节点已处理通知。即使设备离线或私网冻结，也可撤回已有申请。

## 个人收件箱

在本机启用 [Server 收件箱](https://github.com/Digital-Network-7/DN7-Server/blob/main/docs/mail.zh-CN.md)后，使用已验证的 DN7 地址登录，从侧栏或账户页进入**个人收件箱**。将密钥录入动态验证器，验证新动态码，离线保存 10 枚恢复码，并在十分钟内输入独立确认串。换组会立即作废旧码并锁定所有收件箱会话。

每次解锁只对当前登录有效，最长十分钟。**锁定收件箱**会保留 DN7 登录。切到后台会清除阅读内容，从验证器返回时需要重新核对登录。另一浏览器须单独解锁。

- 可按发件人、主题或本地日期范围检索。**全部邮件**、**星标**和**未读**覆盖收件箱和归档，垃圾邮件和回收站单独查看。
- 正文按纯文本分段阅读，不加载远程内容。附件只显示名称、大小和隔离状态。公网收信、发信和附件下载保持关闭。
- 回收站可将邮件恢复到原文件夹。永久移除需要当前密码、未使用的动态码和最终确认。如果响应丢失，点击**查询处理结果**核对同一笔操作。服务端保留的数据仍占用容量。

使用匹配的 Server 构建运行浏览器联调。临时适配器只处理合成测试邮件。

```sh
DN7_LIVE_SERVER=/path/to/dn7-server npm run e2e:enrollment
```

## 账户安全

点击头像，进入 **账户安全**。即使会员资料不可用，也可以单独查看登录记录。当前登录与其他登录分开显示。浏览器和系统信息为估计值，可结合 UTC 登录时间、到期时间和短 ID 辨识。短 ID 前缀重复时自动延长。每次 **加载更多登录** 最多读取 25 条，记录变化或游标过期后请从第一页刷新。

- **撤销** 单个其他登录前会再次确认。当前登录不提供此操作。
- **退出其他登录** 要求输入当前密码，保留本次登录，同时撤销尚未翻页查看的其他登录。
- **修改密码** 需要当前密码，并输入两次相同的新密码。新密码须与当前密码不同，长度为 12–128 个 UTF-8 字节，保留所有空格和原始字符。更新成功后，所有浏览器均需重新登录，包括本机。

受影响登录的终端和文件授权会失效。退出前请保存暂存下载。若上传结果不确定，请先检查远端文件再决定是否重试。已配对的 Agent 保留。

[安全管理客户端](src/account/logins.ts) 读取每页记录后、写入前均会复核当前登录。提交前清空密码输入框，应用不存储密码，也不将其放入 URL。若提交响应丢失，请刷新记录或重新登录核对结果，应用不会自动重发操作。[隔离浏览器测试](tests/security.spec.ts) 使用合成账户覆盖上述流程。

## SSH 主机密钥复核

需要用户核准的设备会显示 **核对指纹**。此处展示的是运维人员预先配置的 SSH 主机指纹，DN7 在复核时未实时探测主机。请通过独立可信渠道向管理员核实主机地址、端口、SSH 身份及 **完整的** `SHA256:` 指纹。若配置已变更，请并排核对新旧记录并确认变更原因。任意一项不符时请取消。

**信任此配置** 仅对本次核对的目标生效。工作台会刷新设备，分别核验终端与文件权限，随后由你主动发起 **连接** 或 **SFTP** 操作。**撤回信任** 将使这台设备的终端会话与文件任务失效。上传可能已经提交，结果不确定时，请先检查远端文件再决定是否重试。

[客户端](src/hostkeys/api.ts) 按当前所选 SSH 设备请求 `GET /api/v1/host-keys/{device_id}`。仅当本次会话从未看到这台设备的复核记录，且收到明确的 `404 not_found`，才沿用原有运维预核准流程，实际权限仍需独立核验。已见过的复核记录消失、响应格式错误或版本过旧时，暂停新连接。提交决定使用 `PUT`、CSRF、强版本条件 `If-Match` 和已核对的完整目标。若响应丢失或发生并发冲突，请点击 **刷新设备** 重新核对，工作台不会自动重交决定。

[浏览器回归](tests/hostkeys.files.spec.ts) 使用隔离的内存测试数据验证复核流程，可在下方验证步骤里通过 `npm run e2e:files` 运行。

## SSH 终端

构建时用 `VITE_DN7_RELAY_ALLOWLIST` 声明允许使用的完整终端地址，多个地址以逗号分隔。例如 `wss://relay.example.invalid/ws/v1/terminal`。WebApp 和各中继必须使用不同主机名并启用 TLS。未配置允许列表时仍可管理设备和身份。工作台会同时核验[账户的会话权限](src/terminal/useBindings.ts)、独立允许列表、所选设备与 SSH 身份及各自版本，全部匹配才显示连接按钮。

每个新标签单独申请授权。中继确认请求、会话、终端尺寸和输出窗口后，[xterm.js](https://xtermjs.org/) 才会接受键盘输入。窗口变更按行列发送，输出渲染完成后按原始字节累计确认。断开后不重发任何按键。终端内容和票据仅保存在内存中。

每个标签的短时输入上限为 64 KiB，每帧最多 32 KiB。[终端连接](src/terminal/stream.ts)检查浏览器发送缓冲，同时保留约一至两秒的已发送字节计数。键入、粘贴和已核对的快捷指令共用这一限额。超出时，本次输入整次拒绝，后续输入和回车也会暂停。请先核对远端已有内容，再选择 **恢复输入**，分小段粘贴或重新预览快捷指令。恢复操作不会补发任何内容。

V1 只确认终端输出。浏览器缓冲清空后，SSH 写入仍可能受阻。如果终端因数据积压或处理超时断开，请在重连或重复操作前先核对远端状态。

本地保留[终端](tests/contract-v1.json)、[Agent](tests/agent-v1.json)、[文件任务](tests/transfer-v1.json)和[主机密钥](tests/host-keys-v1.json)的 V1 原始 JSON 文本，含格式错误的反例。执行 `npm run sync:core -- ../DN7-Core`，可从[脚本](scripts/sync-core.mjs)校验的指定提交重新生成。

重复连接同一设备时，标签会带有不同编号。窄屏下，活动会话保持在可滚动的独立标签行内。就绪后，触控按键栏提供 Esc、Tab、方向键和 Ctrl+C。

正常退出或连接中断后，可选择 **重新连接**。客户端会重新读取许可，核对原设备、身份及版本，并复核当前登录账户。核对期间切换标签或页面会取消请求。通过后打开独立授权的新标签，原标签保留供查阅，不会重放任何输入。已撤销、被拒绝、结果未确认或授权不匹配时不能通过此入口重连。

## 个人快捷指令

点击侧栏的 **快捷指令** 搜索、编辑或删除自己的记录。服务器以可读文本保存内容，请勿保存任何凭据或敏感信息。每个账户最多保存 500 条。名称长度为 1–80 个字符，正文限单行非空文本，最多 2048 个 UTF-8 字节。控制符、换行符、格式控制符和默认可忽略的 Unicode 字符都会被拒绝。

打开已连接终端工具栏中的 **粘贴快捷指令**，选择 **预览**。逐一核对主机、身份和完整内容，确认后点击 **仅粘贴文本**。客户端复核指令版本与账户，保留空格，仅向当前会话发送一次原文，不附加回车。终端内运行的程序仍可能立即响应输入。预览在 30 秒后、页面进入后台或会话结束时失效。不会自动执行、重试、展开变量或群发。

## SFTP 文件

文件入口默认关闭。构建时使用 `VITE_DN7_TRANSFER_ALLOWLIST` 配置允许的 HTTPS 来源，多个来源以逗号分隔。例如 `https://files.example.invalid:17445`，不带尾部斜杠、路径或参数。文件节点与工作台使用不同主机名。根据 [Core V1 文件协议](https://github.com/Digital-Network-7/DN7-Core/blob/main/contracts/transfer/v1/README.zh-CN.md)，Server 必须授权具体设备、身份、双方版本和操作。此配置只能缩小授权范围。

选择设备详情中的 **SFTP**，或点击终端工具栏的文件夹图标。窄屏使用抽屉。关闭终端或收起面板后，仍有授权的文件任务继续运行，可从左侧导航栏查看。移除绑定或变更设备版本将停止相关任务。任务记录仅保存在本页内存中，离开前请先保存暂存文件并记下待核实的任务 ID。

- 只能浏览获授权的目录，禁止跟随链接。没有目录权限时直接输入相对路径。远端名称保留 UTF-8 原文和字面百分号。
- 选择本地文件，核对目标名称后确认上传。仅创建新文件，禁止覆盖。上传进度以 Server 已确认的字节数为准。上传后刷新目录即可看到新文件。
- 支持原生保存选择器的浏览器将下载内容流式写入临时文件。只有长度、流结束和远端成功状态都核实后才提交本地写入。其他浏览器的所有任务共用 32 MiB 暂存空间，核验完成后选择 **保存到本机**。浏览器可能会调整本地文件名。
- 文件大小与目录记录不符，或本页暂存空间不足时，本地不会保存文件。服务器仍可确认设备授权范围内的传输记录。等任务结束后，请刷新目录或释放暂存空间，再重新下载。
- **正在核对下载** 时，短暂断网会保留临时副本。客户端在 20 秒内最多只读查询 5 次，取消或响应校验失败会停止等待。未核实远端成功及字节数一致时，临时副本将被丢弃。之后查询状态不会提交已丢弃的副本。
- 中断后使用 **查询状态**，客户端不会自动重传。提交待确认时可能已经生成文件，请保留任务 ID 并先核对目标目录。清理提示表示远端可能仍有临时文件。
- 未能确认取消时，请先 **查询状态**。只有服务器确认任务仍在等待或传输中，才会显示 **再次取消**。每次重试都需要手动操作，不会重启本地传输。
- 服务器确认上传提交结果不确定时，如有下载权限，可单独下载同一路径核对内容。原任务 ID 和防重复上传保护仍会保留。下载成功不能证明是哪次上传生成了该文件。
- 如果服务器在创建前明确拒绝，可以移除任务并重新操作。未收到票据且按原请求查不到任务时，**查询状态** 仍然只读。选择 **核对并阻止迟到创建** 会向 `POST /api/v1/transfers/reconcile` 发送原请求正文和幂等键，请求服务器返回已有任务的状态，或阻止原请求稍后创建任务。此操作不申请新票据。超时、冲突或旧服务器不支持时，结果仍待核对，同一路径继续保留。请等确认后再操作。

数据请求只向已批准的来源发送一次性票据，禁用浏览器凭据和跳转。日志中请勿记录票据、路径或正文。[浏览器测试](tests/transfer.files.spec.ts)使用独立的 HTTP 测试数据与真实浏览器文件流，覆盖截断响应不会改写本地原文件等情况。

## 配对 Agent

添加和更换安装共用配对码查询倒计时。配对限频期间仍可撤销已绑定的设备。撤销使用独立倒计时。关闭弹窗后，倒计时继续，网页不会自动重发请求。

账号累计绑定的 Agent 数量不限，每批最多读取 128 台。使用**下一批**或**返回首批**切换。搜索覆盖当前批次的 Agent 和 SSH 主机。申请加入私网时会单独检查其他批次的在线待命设备。

在设备上准备好 [DN7 Agent](https://github.com/Digital-Network-7/DN7-Agent/blob/main/tools/local/README.zh-CN.md)，并在 Server 启用配对。选择 **添加设备 → Agent 设备**，在目标设备上启动配对，再将设备显示的八位数字输入网页。逐一核对两端的完整配对 ID 和设备名称，确认一致后再勾选并提交。确认请求使用独立、限时的一次性凭据，关闭弹窗即丢弃。

SSH 主机和 Agent 设备共用设备树。页面可见时，工作台每隔约 30 秒刷新一次 Agent 状态。设备上报 Linux 指标后会显示 CPU、内存、根文件系统用量和网络速率。未收到的数据留空，刷新失败后暂停显示在线状态和资源指标。SSH 访问需要独立授权。

在 Agent 详情中展开 **历史与告警** 后才读取设置。先在 Linux 设备上启用 Agent 本地采样，再由所有者在网页上确认记录。可以调整 CPU、内存、根磁盘告警阈值或停止记录。Server 保存七天的采样与已结束告警。记录开启时，即使翻到更早的记录，当前告警也会每隔约 30 秒刷新。手动刷新或切换图表时间范围会保留当前告警页。选择 **返回最新记录** 可查看最新一页。用折线图、键盘滑块或时段表查看最近一小时、一天或一周的历史。未采集的时段留空。主机流量仅按可连续核对的区间汇总，同时标出有效时长，与套餐用量分开统计。记录和授权均属于当前安装，更换安装后默认关闭历史记录。

在线表示 Agent 已向 Server 注册。只有在同一登录会话中，`GET /api/v1/agent/routes` 同时匹配设备 ID 和安装 ID，并且确认待命后，才显示 **待命已确认**。切换账户、页面进入后台、绑定不匹配或核验失败时会清除此状态。待命信息只读，不提供节点选择，也不授予 SSH 或文件权限。

**更换安装** 会列出将被撤销的确切设备 ID 与安装 ID。替换后设备 ID 保持不变，安装 ID 更新。确认后即刻清除原安装的在线状态、资源指标和监控面板。新安装显示 **核对中**，直到重新读取设备列表并核实状态。即使管理员暂时停用新配对，已有的离线设备仍可以 **撤销绑定**。若写入结果无法确认，请刷新列表核对绑定，再决定下一步操作。

## 会话和数据

网页使用 API 主机的 HttpOnly 会话 Cookie，CSRF 令牌仅存于内存。本地存储只保存语言偏好。退出登录会通知其他标签页，通知中不含凭据。列表按游标分页。更新与删除通过 `If-Match` 携带版本。发生并发冲突时，编辑器会保留草稿，直到用户主动刷新或关闭。写入失败后不会自动重试。

## v0.5 生产构建

本地开发和预览默认使用同源 `/api/v1/`。发布到 `https://app.dn7.cn` 时，使用下列命令构建 `dist/`。

```sh
VITE_DN7_API_ORIGIN=https://api.dn7.cn npm run build
```

该构建只允许 `https://app.dn7.cn` 直接向 `https://api.dn7.cn/api/v1/` 发送携带凭据的 API 请求，拒绝重定向。其他非空 API 地址会导致构建失败。生产登录页仅供已有账户登录，服务端也必须关闭公开注册。未启用该配置的构建在生产页面会拒绝发出 API 请求。

会话 Cookie 须使用 `Secure` 和 `HttpOnly`，不设置 `Domain`。API 应仅允许上述页面来源携带凭据，支持 `GET`、`POST`、`PUT` 和 `DELETE` 的 CORS 预检，允许 `Accept`、`Content-Type`、`X-CSRF-Token`、`If-Match`、`Idempotency-Key`、`X-Ticket-Generation`，并向浏览器暴露 `ETag`。如果配置 CSP，`connect-src` 需允许 API 来源和启用的中继地址。中继使用独立允许列表与票据，主机名须与工作台、API 分开。

## 验证

```sh
npm run check
npm test
npm run build
npx playwright install chromium firefox
npm run e2e
DN7_BROWSER=firefox npm run e2e
npm run e2e:files
DN7_BROWSER=firefox npm run e2e:files
```

单元测试覆盖接口边界和输入校验。浏览器测试使用独立的测试响应来复验错误、窄屏布局与键盘交互。运行真实联调时，先构建 DN7 Server 并保持两个本机端口空闲。

```sh
DN7_LIVE_SERVER=/path/to/dn7-server npm run e2e:live
DN7_LIVE_SERVER=/path/to/dn7-server npm run e2e:enrollment
```

本地联调需要支持会员与快捷指令接口的 DN7 Server。套件在新建的私有目录中启动独立服务，创建测试账户，检查无障碍、资产编辑、双标签并发冲突和退出登录，进程结束时清理测试数据库。设置 `DN7_BROWSER=chrome` 可使用本机已安装的 Google Chrome，在独立上下文中运行。标准 CI 分别在 Chromium 与 Firefox 中执行无需独立 Server 的测试，检查浏览器的 Origin 请求头。两款浏览器也支持 `e2e:live`。下文的 SSH 测试使用 Chromium 的临时证书公钥校验机制。

## 真实终端测试

准备 Python 3、OpenSSH、OpenSSL 和 Chromium，在同级 [DN7 Relay](https://github.com/Digital-Network-7/DN7-Relay) 仓库中构建独立联调程序。浏览器测试将在回环地址启动临时 SSH 服务，仅允许预设测试命令，并打开两个独立终端。

```sh
DN7_RELAY_BIN_DIR=../DN7-Relay/target/debug \
DN7_OPENSSH_FIXTURE=../DN7-Relay/tools/lab/openssh.py npm run e2e:terminal
```

测试程序仅在独立浏览器进程中临时放行两把测试公钥，不修改系统信任库。[联调代理](tools/terminal-lab.mjs)核验独立 API 根证书并只转发指定的会话请求。实验令牌不离开 Node。若手动连接已经用 `--web` 启动的 Relay 测试环境，把其私有目录通过 `DN7_WEB_LAB_DIR` 传给 `npm run dev:lab`。该目录应位于 WebApp 仓库外。生产打包会检查是否混入联调凭据或联调入口。提供构建产物时请保留 `third-party-notices.md`。

## 工作台完整链路测试

构建本机 DN7 Server 与包含签名程序的 Relay 测试工具，使用普通用户运行，并保持默认回环端口空闲。测试会生成一个标准生产构建，使用独立证书在临时 HTTPS 站点启动。一次性测试账户通过正式界面登录、连接已授权设备、操作终端、缩放 PTY，再修改设备资料。测试检查浏览器是否将登录凭据发往 Relay、运行中的会话是否自动撤销、连接入口是否消失，以及退出后工作台是否清空。第二个窄屏标签页在真实授权响应到达前关闭终端，再验证过时的设备选择无法打开已删除的主机。

```sh
DN7_LIVE_SERVER=../DN7-Server/target/debug/dn7-server \
DN7_RELAY_BIN_DIR=../DN7-Relay/target/debug npm run e2e:workspace
```

若 Relay 的 `tools/lab/integrated.py` 位于其他目录，用 `DN7_INTEGRATED_FIXTURE` 指定路径。测试结束后自动清理一次性凭据与临时构建。保存在 `test-results/workspace.png` 的截图可能包含系统用户名，仅供本机验收。

## 验证多标签终端

使用同一工作台联调环境和环境变量，准备文件服务以核验窄屏工具栏。执行 `npm run e2e:tabs`，按下文配置 NSS 后再加上 `DN7_BROWSER=firefox` 复测。[测试脚本](tools/verify-tabs.mjs)覆盖后台 1 MiB 连续输出与累计回执、前台中文输入与触控按键、模拟键盘占用空间的窄视口、取消重连、独立授权和撤销。测试仅在内存保留计数，丢弃载荷内容。

## 验证粘贴确认

使用上面的[工作台联调环境](tools/workspace-fixture.mjs)和相同环境变量，运行 `npm run e2e:snippets`。按下一节配置 NSS 后，加上 `DN7_BROWSER=firefox` 复测。[测试脚本](tools/verify-snippets.mjs)在受限 PTY 上验证取消、字节完全一致、单独按回车和核对期间撤销权限。只使用合成测试文本。

## 使用 OpenSSH 验证 SFTP

使用与工作台测试相同的本地构建路径。[Relay 联调环境](https://github.com/Digital-Network-7/DN7-Relay/tree/main/tools/lab)需支持 `--files`，本机 OpenSSH 需包含 `sftp-server`。测试会创建独立账户、临时文件根目录及两个 Relay 角色。两个引擎依次运行，确保固定回环端口空闲。

```sh
export DN7_LIVE_SERVER=../DN7-Server/target/debug/dn7-server
export DN7_RELAY_BIN_DIR=../DN7-Relay/target/debug
npm run e2e:files-live
DN7_BROWSER=firefox npm run e2e:files-live
```

Chromium 仅在本次测试进程中固定临时公钥。Firefox 使用 PATH 中或 `DN7_NSS_CERTUTIL` 指定的 Mozilla NSS `certutil`。[启动程序](tools/workspace-fixture.mjs)只向新建的临时 Firefox 配置导入测试根证书，退出后清理。两个引擎都不修改系统信任库。

[真实联调](tools/verify-files.mjs)同时打开 SSH 和 SFTP，检查 UTF-8 文件名、空文件、上传下载字节一致性和旧标签页同名上传拒绝。测试在票据兑换前暂停 PUT 以核对取消结果，还会关闭 SSH 标签页并验证文件访问继续可用。无头模式关闭桌面保存选择器，走浏览器下载管理器。独立的浏览器测试使用站点私有文件系统核实流式写入及中断时丢弃临时内容。保存在 `test-results/files-*.png` 的本地截图会遮挡测试邮箱和系统账户。

### 验证真实流量计量

沿用文件联调环境，另需支持 `--files --metered` 的 Relay 联调脚本及其 `lab-meter` 程序，并构建支持 `--metering-dir` 的 Server。运行 `npm run e2e:usage`，再加上 `DN7_BROWSER=firefox` 复测。

[计量测试](tools/verify-usage.mjs)从无记录的月份开始，统计终端二进制帧的实际字节，上传后再下载同一文件并逐字节核对。终端退出和文件传完后分别打开账户页，校验已确认上传、下载和高速流量，以及预留释放结果。近六个月与近十二个月的历史用量必须与所测数值一致，所有更早月份应无记录。此处的小额高速上限和超额速度仅供本地测试。

### 验证真实 SSH 主机密钥复核

沿用计量联调环境，使用[支持复核的 Server](https://github.com/Digital-Network-7/DN7-Server/blob/3b55d1f90dde8b152de7ce9f72a14bb639e17f2aaee6f65b863a606f87c8793e/docs/host-keys.zh-CN.md) 和支持 `--host-keys` 的 Relay 联调脚本。运行 `npm run e2e:host-keys`，再用 `DN7_BROWSER=firefox` 复测。[生产构建联调](tools/verify-host-keys.mjs)独立核对页面与临时 OpenSSH 主机的指纹，确认后刷新页面并检查没有自动申请票据。手动打开终端，连接期间撤回信任并验证断开，重新确认后手动下载 SFTP 文件，逐字节比对。另一个页面在重连前暂停，首页面撤回并重新确认同一指纹后，旧标签仍须在申请新票前停下。

### 验证跨浏览器退出

沿用计量联调环境，使用[支持账户安全的 Server](https://github.com/Digital-Network-7/DN7-Server/blob/e2791c1b9a1e8fd2f68ed12df8229bc9de69944c349572c73193708057488dbf/docs/api.zh-CN.md#登录记录与修改密码)。运行 `npm run e2e:logins`，再用 `DN7_BROWSER=firefox` 复测。[真实登录测试](tools/verify-logins.mjs)用两个相互独立的浏览器配置登录同一个临时账户，各打开一条终端。分别验证单个撤销和批量退出保留发起端的终端，改密使两边均退出。最后用新密码再次登录，选择原设备并用 SFTP 下载和核对文件。

### 持续集成

独立 Linux 作业[固定 Server 和 Relay 的公开提交](scripts/ci-stack.sh)，分别校验各自的 Core 锁，并使用冻结的 Cargo 依赖进行构建。[浏览器检查](scripts/ci-browser.sh)独立构建预览包，在短时回环环境中运行真实账户、工作台、多标签终端、快捷指令、文件、流量计量、主机密钥复核和账户安全联调。Firefox 使用隔离的 NSS 配置文件。作业不会公开浏览器凭据、截图、终端输出或追踪文件。如需排查失败，请在本地使用相同提交和上方命令复现。

## Agent 替换与撤销联调

按 [Agent 构建说明](https://github.com/Digital-Network-7/DN7-Agent/blob/main/tools/local/README.zh-CN.md)准备 `dn7-agent-local` 和 `provision` 示例。需要 Unix、Python 3.9 或以上版本、支持 `--agent-dir` 的 Server，并保持回环端口 5173、18444、18700 空闲。构建 WebApp 后执行以下命令。

```sh
DN7_LIVE_SERVER=../DN7-Server/target/debug/dn7-server \
DN7_AGENT_BIN_DIR=../DN7-Agent/target/debug npm run e2e:agent
```

测试启动两个临时前台安装实例和私有数据库，通过私有管道传递短码，在浏览器中核对完整配对 ID 与名称，确认替换并检查两次撤销后原安装均已停用。设置 `DN7_BROWSER=firefox` 可用 Firefox 复测。默认关闭主机指标采集，验证仅凭网页操作无法开启记录。在隔离 Linux 测试环境中设置 `DN7_TEST_AGENT_METRICS=1` 可明确启用第二个安装实例的真实采样。浏览器确认授权，等待带采样的心跳，检查七天视图后停止记录。此模式不保留截图。浏览器测试通过 [Core Agent V1 样例](tests/agent-v1.json)验证指标显示、缺失及异常输入。

验证待命时，在同一命令前追加环境变量 `DN7_ROUTE_RELAY=../DN7-Relay/target/debug/dn7-relay`。准备支持 `--routes` 的 Agent 和 provision，支持 `--routes-dir` 的 Server 及支持 `--local-routes` 的 Relay。另需保持 17446、18446 和 19092 端口空闲。测试先验证未启动 Relay 时首个 Agent 依然在线，再验证替换后待命已确认、另一账户看不到待命记录，最后在移动视口验证撤销结果。

在待命选项之外设置 `DN7_TEST_NETWORKS=1` 并预留回环端口 18448，即可验证独立的私网通知接收端。测试覆盖延迟回执、撤回申请，以及 Server 已写入而浏览器未收到响应时的手动恢复。

## 相关项目

[DN7 Mini App](https://github.com/Digital-Network-7/DN7-MiniApp/blob/main/README.zh-CN.md) · [DN7 Server](https://github.com/Digital-Network-7/DN7-Server/blob/main/README.zh-CN.md) · [DN7 Relay](https://github.com/Digital-Network-7/DN7-Relay/blob/main/README.zh-CN.md)

[查看全部项目](https://github.com/Digital-Network-7/.github/blob/main/profile/README.zh-CN.md) · [提交问题或建议](https://github.com/Digital-Network-7/DN7-WebApp/issues)
