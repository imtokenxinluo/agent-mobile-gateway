/**
 * 适配器接口。
 *
 * 每个 agent 写一个对象，实现下面这些方法即可；手机页面和网关不认具体 agent。
 * 方法里没写「可选」的都是必须的。
 *
 *   id            唯一标识，如 'pi'、'dsh'
 *   name          显示名
 *   capabilities  能力声明，页面据此决定显示什么
 *                 { sessions: 'single'|'multi', stop: bool, models: bool,
 *                   approvals: bool, queue: bool, tools: bool }
 *
 *   async health()                      → { ok, version? }
 *   async listSessions()                → [{ sessionId, title, running, lastText, updatedAt }]
 *   async getMessages(sessionId, opts)  → { items: [{ id, role, text, blocks?, seq, time }] }
 *                                           opts: { beforeSeq?, afterSeq?, limit? }
 *   async send(sessionId, text)         → { ok, error? }
 *   async stop(sessionId)               → { ok }
 *   async listModels()                  → { current, models: [{ provider, id, name }] }
 *   async setModel(modelId, provider)   → { ok, model?, provider? }
 *   subscribe(onEvent)                  → unsubscribe 函数
 *                                          事件：{ type: 'status', running }
 *                                                { type: 'user', text }
 *                                                { type: 'delta', text }
 *                                                { type: 'tool_start', id, name, args }
 *                                                { type: 'tool_end', id, isError, ms }
 *                                                { type: 'settled' }
 *                                                { type: 'reset' }
 *
 * 可选：
 *   async newSession()                  → { ok, sessionId }   只有 sessions:'multi' 才需要
 *
 * 约定：适配器自己维护状态（时间线、running），网关只做路由和序列化。
 */
export const ADAPTER_CONTRACT = 'agent-mobile/v1'
