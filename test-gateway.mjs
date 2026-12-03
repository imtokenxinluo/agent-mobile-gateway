/**
 * 网关管线的确定性测试：用一个假适配器，不依赖任何 agent。
 *
 *   node test-gateway.mjs
 *
 * 覆盖：会话列表、消息、发送、流式事件、停止、模型、分页参数。
 */
import { createGateway } from './lib/gateway.js'

function createMockAdapter() {
  let seq = 0
  let running = false
  let model = 'mock-1'
  const timeline = []
  const listeners = new Set()

  const emit = (event) => { for (const fn of listeners) fn(event) }
  const push = (entry) => {
    seq += 1
    timeline.push({ ...entry, seq, time: Date.now() })
  }

  return {
    id: 'mock',
    name: 'Mock',
    capabilities: { sessions: 'single', stop: true, models: true, approvals: false, queue: false, tools: true },

    async health() { return { ok: true, agent: 'mock' } },

    async listSessions() {
      return [{ sessionId: 'main', title: 'Mock', running, lastText: timeline.at(-1)?.text ?? '', updatedAt: Date.now() }]
    },

    async getMessages(_id, opts = {}) {
      let items = timeline
      if (typeof opts.beforeSeq === 'number') items = items.filter((item) => item.seq < opts.beforeSeq)
      if (typeof opts.afterSeq === 'number') items = items.filter((item) => item.seq > opts.afterSeq)
      if (items.length > (opts.limit ?? 50)) items = items.slice(-(opts.limit ?? 50))
      return {
        items: items.map((item) => ({
          id: `m-${item.seq}`,
          seq: item.seq,
          time: item.time,
          role: item.kind === 'user' ? 'user' : 'assistant',
          text: item.text,
        })),
      }
    },

    async send(_id, text) {
      running = true
      push({ kind: 'user', text })
      emit({ type: 'user', text })
      emit({ type: 'status', running: true })
      // 立刻返回，异步吐字，模拟真实 agent
      setTimeout(() => {
        const parts = ['收到：', text, '（mock 回复）']
        for (const part of parts) {
          const last = [...timeline].reverse().find((item) => item.kind === 'assistant' && item.streaming === true)
          if (last === undefined) push({ kind: 'assistant', text: part, streaming: true })
          else last.text += part
          emit({ type: 'delta', text: part })
        }
        const last = [...timeline].reverse().find((item) => item.kind === 'assistant')
        if (last !== undefined) last.streaming = false
        running = false
        emit({ type: 'settled' })
      }, 120)
      return { ok: true }
    },

    async stop() { running = false; emit({ type: 'status', running: false }); return { ok: true } },

    async listModels() {
      return { current: model, models: [{ provider: 'mock', id: 'mock-1', name: 'Mock 1', current: true }] }
    },

    async setModel(id) { model = id; return { ok: true, model: id, provider: 'mock' } },

    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },

    async snapshot() { return { running, model, provider: 'mock', error: '', timeline } },

    async reset() { timeline.length = 0; seq = 0; running = false; emit({ type: 'reset' }); return { ok: true } },
  }
}

const adapter = createMockAdapter()
const server = createGateway({ adapter, insecure: true })
await new Promise((resolve) => server.listen(4319, '127.0.0.1', resolve))

const base = 'http://127.0.0.1:4319'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fails = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) fails.push(name)
}

try {
  const health = await (await fetch(`${base}/api/health`)).json()
  check('健康检查', health.ok === true)

  const sessions = await (await fetch(`${base}/api/sessions`)).json()
  check('会话列表', sessions.items?.length === 1, sessions.items?.[0]?.sessionId)

  // 订阅流：验证 delta 事件真的推出来
  const events = []
  const controller = new AbortController()
  const streamPromise = (async () => {
    const res = await fetch(`${base}/api/session/stream`, { signal: controller.signal })
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      for (const line of buffer.split('\n\n')) {
        if (!line.startsWith('data: ')) continue
        try { events.push(JSON.parse(line.slice(6))) } catch { /* 分片未完整 */ }
        buffer = ''
      }
    }
  })().catch(() => {})

  await sleep(200)

  const send = await fetch(`${base}/api/session/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'main', text: '你好' }),
  })
  check('发送消息', send.status === 200)

  await sleep(900)
  const deltaEvents = events.filter((event) => event.type === 'delta')
  const settled = events.some((event) => event.type === 'settled')
  check('流式 delta 事件', deltaEvents.length >= 2, `${deltaEvents.length} 个`)
  check('完成事件 settled', settled)

  const messages = await (await fetch(`${base}/api/session/messages?sessionId=main&limit=10`)).json()
  const assistant = (messages.items ?? []).find((item) => item.role === 'assistant')
  check('消息里能读到回复', String(assistant?.text ?? '').includes('mock 回复'), String(assistant?.text ?? '').slice(0, 40))

  const older = await (await fetch(`${base}/api/session/messages?sessionId=main&beforeSeq=2&limit=10`)).json()
  check('分页 beforeSeq', (older.items ?? []).every((item) => item.seq < 2), `${(older.items ?? []).length} 条`)

  const models = await (await fetch(`${base}/api/session/models`)).json()
  check('模型列表', models.models?.length === 1, models.current)

  const setModel = await fetch(`${base}/api/session/model`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ modelId: 'mock-2', provider: 'mock' }),
  })
  check('切换模型', setModel.status === 200)

  const stop = await fetch(`${base}/api/session/stop`, { method: 'POST' })
  check('停止', stop.status === 200)

  controller.abort()
  await streamPromise
} finally {
  server.close()
}

console.log(fails.length === 0 ? '\n全部通过' : `\n${fails.length} 项失败: ${fails.join('、')}`)
process.exit(fails.length === 0 ? 0 : 1)
