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

## 现阶段

| 项 | 状态 |
|---|---|
| 网关 | ✅ 可用（含两套接口） |
| 适配器：Pi | ✅ 代码完成（需要 pi 配好 provider 才能真聊） |
| 适配器：DSH | ⏳ 计划中（转发到本机 `/api/mobile/v1/*`） |
| 手机页面 | ✅ 复用 pi-mobile-chat 的页面 |
| 自动化测试 | ✅ `node test-gateway.mjs` 覆盖 10 项 |

## 跑起来

```sh
# 需要先有 pi，并配好一个 provider（pi /login 或 API key）
node bin/gateway.js --agent pi --port 4300 --cwd D:/your/project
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

## 写一个适配器

照着 `lib/adapters/README.md` 的接口写一个对象，然后在 `bin/gateway.js` 的 `ADAPTERS` 里注册一行。

必须实现：`health` `listSessions` `getMessages` `send` `stop` `listModels` `setModel` `subscribe`。
另外要提供 `snapshot()` 和 `reset()`（简版接口用）。

`capabilities` 决定页面显示什么：`{ sessions: 'single'|'multi', stop, models, approvals, queue, tools }`。

## 测试

```sh
node test-gateway.mjs     # 用假适配器验证网关管线，不需要任何 agent
```

覆盖：健康检查、会话列表、发送、流式 delta、完成事件、消息读取、分页、模型列表、切模型、停止。

> 2026-12-03 抓到一个真实 bug：请求里没有 `beforeSeq` 时，`Number(null)` 得到 0，
> 网关会按「seq < 0」去查，返回空数组。现在参数缺省一律当 `undefined`。

## 后续

1. DSH 适配器（转发到本机手机 API）
2. 第二个真实 agent（Qwen / Kimi）
3. 接 `dsh-mobile-relay` 做外网访问

## 许可

MIT
