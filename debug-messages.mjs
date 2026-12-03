import { createGateway } from './lib/gateway.js'

// 最小复现：只关心 send 之后 getMessages 拿到什么
let seq = 0
const timeline = []
const listeners = new Set()

const adapter = {
  id: 'mock', name: 'Mock', capabilities: {},
  async health() { return { ok: true } },
  async listSessions() { return [{ sessionId: 'main', title: 'M', running: false, lastText: '', updatedAt: 0 }] },
  async getMessages(_id, opts = {}) {
    console.log('  [adapter.getMessages] opts =', JSON.stringify(opts), 'timeline =', timeline.length)
    const limit = opts.limit ?? 50
    return { items: timeline.slice(-limit).map((item) => ({ id: `m${item.seq}`, seq: item.seq, time: item.time, role: item.kind === 'user' ? 'user' : 'assistant', text: item.text })) }
  },
  async send(_id, text) {
    seq += 1
    timeline.push({ kind: 'user', text, seq, time: Date.now() })
    setTimeout(() => {
      seq += 1
      timeline.push({ kind: 'assistant', text: `收到：${text}（mock 回复）`, seq, time: Date.now() })
    }, 100)
    return { ok: true }
  },
  async stop() { return { ok: true } },
  async listModels() { return { current: 'm', models: [] } },
  async setModel() { return { ok: true } },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  async snapshot() { return { running: false, model: '', provider: '', error: '', timeline } },
  async reset() { return { ok: true } },
}

const server = createGateway({ adapter })
await new Promise((resolve) => server.listen(4320, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:4320'

await fetch(`${base}/api/session/send`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sessionId: 'main', text: '你好' }),
})
await new Promise((r) => setTimeout(r, 500))

const raw = await (await fetch(`${base}/api/session/messages?sessionId=main&limit=10`)).text()
console.log('响应原文:', raw.slice(0, 300))
server.close()
