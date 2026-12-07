# agent-mobile-gateway

> 一套手机页面，接不同 coding agent。

现在手机端的做法是「一个 agent 写一套插件」，接到第二个 agent 就要把列表、消息、发送、停止、流式全部重写一遍。这个网关把它拆成三层：

```
手机页面（一份，只认统一接口）
        ↓
网关（路由 + 序列化）
        ↓
适配器（每个 agent 一个文件）
```

## 界面

| 会话列表 | 对话 | 指令 |
|---|---|---|
| ![会话列表](docs/images/sessions.png) | ![对话](docs/images/chat.png) | ![指令](docs/images/commands.png) |

> 截图用 `--agent demo` 的假数据生成，不含任何真实会话。

## 现阶段

| 项 | 状态 |
|---|---|
| 网关 | ✅ 可用（含两套接口） |
| 适配器：Pi | ✅ 已跑通真实对话（`test-e2e.mjs`） |
| 适配器：DSH | ✅ 已跑通读写（`test-dsh-adapter.mjs`，57 个会话/6 个模型） |
| 适配器：Qwen Code | ✅ 已跑通真实对话（`test-qwen-adapter.mjs`） |
| 适配器：Kimi Code | ✅ 已跑通真实对话（`test-kimi-adapter.mjs`） |
| 手机页面 | ✅ 复用 pi-mobile-chat 的页面 |
| 自动化测试 | ✅ `node test-gateway.mjs` 覆盖 10 项 |

## 跑起来

```sh
# 需要先有 pi，并配好一个 provider（pi /login 或 API key）
```sh
# Pi（需要先配好 provider）
node bin/gateway.js --agent pi --port 4300 --cwd D:/your/project

# 本机 DSH（需要 DSH 正在跑，默认 127.0.0.1:3080）
node bin/gateway.js --agent dsh --port 4300

# Qwen Code（OpenAI 兼容端点；默认指向 DeepSeek）
$env:OPENAI_API_KEY="sk-..."
node bin/gateway.js --agent qwen --port 4300

# Kimi Code（读它自己的 ~/.kimi-code/config.toml，本适配器不碰 key）
node bin/gateway.js --agent kimi --port 4300
```

然后手机浏览器打开 `http://电脑IP:4300/m`。

参数：

| 参数 | 默认 | 说明 |
|---|---|---|
| `--agent` | `pi` | 用哪个适配器 |
| `--port` | `4300` | 端口 |
| `--host` | `127.0.0.1` | 想给手机访问就写 `0.0.0.0` |
| `--cwd` | 当前目录 | agent 的工作目录 |

## 两套接口

页面用的是简版；另一套和 DSH 手机 API 同形，方便以后把 DSH 的页面直接接过来。

| 简版 | DSH 同形 | 说明 |
|---|---|---|
| `GET /api/state` | `GET /api/monitor` | 运行状态 |
| `GET /api/messages` | `GET /api/session/messages` | 消息（支持 `beforeSeq` / `afterSeq` / `limit`） |
| `POST /api/send` | `POST /api/session/send` | 发消息 |
| `POST /api/stop` | `POST /api/session/stop` | 停止 |
| `POST /api/new` | — | 重置 |
| `GET /api/models` | `GET /api/session/models` | 模型列表 |
| `POST /api/model` | `POST /api/session/model` | 切换模型 |
| `GET /api/stream` | `GET /api/session/stream` | SSE 事件流 |
| — | `GET /api/sessions` | 会话列表 |
| — | `GET /api/capabilities` | 适配器能力（页面据此隐藏不支持的控件） |

## 法律边界

本仓库**只调用你本机已安装的 agent CLI**，不包含、不代理、不分发任何厂商的账号或额度。

| 项 | 说明 |
|---|---|
| Kimi Code | `@moonshot-ai/kimi-code` 是 MIT 许可证；适配器只调它的命令行 |
| Qwen Code | 同上，适配器通过 OpenAI 兼容端点调用 |
| Pi | 调它的 `--mode rpc` |
| DSH | 走官方移动 API |

**不要**把网关配上别人的账号对外提供服务——那属于账号共享/转售，会违反各家的服务条款，
也可能触及经营许可问题（尤其是收费时）。

## 能力自适应

页面启动时读一次 `/api/capabilities`，适配器没声明的能力就不显示对应控件：

| 能力 | 界面表现 |
|---|---|
| `models: false` | 藏掉模型胶囊 |
| `stop: false` | 运行中发送键不变停止 |
| `sessions: 'multi'` | 右上角「＋」（重置）不出现 |
| `agent.name` | 标题显示当前接的是谁 |

实测三家：Pi / Qwen 是单会话无审批，DSH 是多会话带审批和排队。
`approvals` / `queue` 目前只是声明——页面还没有对应区域，等接 DSH 那套完整页面时才生效。

## 写一个适配器

照着 `lib/adapters/README.md` 的接口写一个对象，然后在 `bin/gateway.js` 的 `ADAPTERS` 里注册一行。

必须实现：`health` `listSessions` `getMessages` `send` `stop` `listModels` `setModel` `subscribe`。
另外要提供 `snapshot()` 和 `reset()`（简版接口用）。

`capabilities` 决定页面显示什么：`{ sessions: 'single'|'multi', stop, models, approvals, queue, tools }`。

## 测试

```sh
node test-gateway.mjs        # 假适配器：验证网关管线（10 项，不依赖任何 agent）
node test-e2e.mjs            # 真实 Pi：发一句话，等回复
node test-dsh-adapter.mjs    # 真实 DSH：会话 / 消息 / 模型 / 运行状态
node test-qwen-adapter.mjs   # 真实 Qwen：发一句话，等回复（需要 OPENAI_API_KEY）
node test-kimi-adapter.mjs   # 真实 Kimi：发一句话，等回复
node test-capabilities.mjs   # 各家适配器声明的能力是否如预期
```

覆盖：健康检查、会话列表、发送、流式 delta、完成事件、消息读取、分页、模型列表、切模型、停止。

> 2026-12-03 抓到一个真实 bug：请求里没有 `beforeSeq` 时，`Number(null)` 得到 0，
> 网关会按「seq < 0」去查，返回空数组。现在参数缺省一律当 `undefined`。

## 后续

1. 接 `dsh-mobile-relay` 做外网访问
3. 页面按 `capabilities` 隐藏不支持的区域（Pi 没有审批/排队）

## 已知问题（2026-12-03）

- DSH 适配器的实时输出是 **1.5 秒轮询**，不是服务端推送；隧道下 DSH 自己的 SSE 也不可用，和手机页行为一致
- DSH 适配器第一次调用会自动配对一台叫 `agent-mobile-gateway` 的设备；不想留痕就在 DSH 手机面板里断开

## 许可

MIT
