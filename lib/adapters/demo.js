/**
 * 演示适配器：返回假数据，用来截图和写文档。
 *
 *   node bin/gateway.js --agent demo --port 4360 --token demo --host 127.0.0.1
 *
 * 没有任何真实 agent、不读本地文件、不联网——只是让页面有内容可看。
 */
const SESSIONS = [
  { sessionId: 'session-demo-1', title: '把官网首页改成深色', running: true, lastText: '正在调整配色变量…', preview: '正在调整配色变量…' },
  { sessionId: 'session-demo-2', title: '修一下登录页的报错', running: false, lastText: '已修复：空 token 时没有提前返回', preview: '已修复：空 token 时没有提前返回' },
  { sessionId: 'session-demo-3', title: '给导出功能加单元测试', running: false, lastText: '新增 12 个用例，全部通过', preview: '新增 12 个用例，全部通过' },
]

const THREADS = {
  'session-demo-1': [
    { role: 'user', text: '把官网首页改成深色主题，注意配色对比度' },
    { role: 'assistant', text: '我先看一下现在的配色变量。' },
    { role: 'assistant', text: '把 `--bg` 改成 `#0f1115`、`--fg` 改成 `#e6e8ee`，正文对比度 14.8:1，符合 WCAG AA。\n\n深色下边框要单独调，否则看不出来：\n\n```css\n:root {\n  --bg: #0f1115;\n  --card: #171a21;\n  --line: #2a2f3a;\n}\n```' },
    { role: 'user', text: '好，继续' },
    { role: 'assistant', text: '已经改完了，运行中的状态会显示在顶部。' },
  ],
  'session-demo-2': [
    { role: 'user', text: '登录页偶尔报 TypeError' },
    { role: 'assistant', text: '定位到 `login()` 里没有判断 token 为空的情况，已补提前返回。' },
  ],
  'session-demo-3': [
    { role: 'user', text: '给导出功能加测试' },
    { role: 'assistant', text: '新增 12 个用例：空数据、超长字段、非法 JSON 各 4 个，全部通过。' },
  ],
}

export function createDemoAdapter() {
  let seq = 0
  const listeners = new Set()
  const emit = (event) => { for (const fn of listeners) try { fn(event) } catch { /* 忽略 */ } }

  return {
    id: 'demo',
    name: '演示',
    capabilities: { sessions: 'multi', stop: true, models: true, approvals: true, queue: false, tools: true },

    async health() { return { ok: true, agent: 'demo' } },

    async listSessions() {
      return SESSIONS.map((item) => ({ ...item, updatedAt: Date.now() - 60_000, lastTurn: { text: item.lastText } }))
    },

    async getMessages(sessionId, opts = {}) {
      const thread = THREADS[sessionId] ?? []
      const items = thread.map((entry, index) => {
        seq = index + 1
        return {
          id: `${sessionId}-${index}`,
          seq: index + 1,
          time: Date.now() - (thread.length - index) * 60_000,
          role: entry.role,
          text: entry.text,
          blocks: [],
        }
      })
      const limit = Number.isFinite(opts.limit) ? opts.limit : 50
      return { items: items.slice(-limit) }
    },

    async send(sessionId, text) {
      const thread = THREADS[sessionId] ?? (THREADS[sessionId] = [])
      thread.push({ role: 'user', text })
      thread.push({ role: 'assistant', text: '（演示模式：这条回复是固定的）' })
      emit({ type: 'user', text })
      emit({ type: 'delta', text: '（演示模式：这条回复是固定的）' })
      emit({ type: 'settled' })
      return { ok: true }
    },

    async stop() { return { ok: true } },

    async listModels() {
      return {
        current: 'demo-model',
        models: [
          { provider: 'demo', id: 'demo-model', name: '演示模型', current: true },
          { provider: 'demo', id: 'demo-model-2', name: '演示模型 2', current: false },
        ],
      }
    },

    async setModel(modelId) { return { ok: true, model: modelId, provider: 'demo' } },

    subscribe(onEvent) { listeners.add(onEvent); return () => listeners.delete(onEvent) },

    async snapshot() {
      const items = (THREADS['session-demo-1'] ?? []).map((entry, index) => ({
        kind: entry.role === 'user' ? 'user' : 'assistant',
        text: entry.text,
        seq: index + 1,
        time: Date.now(),
      }))
      return { running: false, model: 'demo-model', provider: 'demo', error: '', timeline: items }
    },

    async reset() { emit({ type: 'reset' }); return { ok: true } },
  }
}
