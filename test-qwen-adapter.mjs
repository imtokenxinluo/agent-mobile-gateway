/**
 * Qwen 适配器端到端：网关 → qwen -p（openai 兼容，指向 DeepSeek）。
 *
 *   node test-qwen-adapter.mjs
 *
 * 需要 OPENAI_API_KEY（或 DEEPSEEK_API_KEY）可用。
 */
import { createGateway } from './lib/gateway.js'
import { createQwenAdapter } from './lib/adapters/qwen.js'

const PORT = 4314
const adapter = createQwenAdapter({ cwd: 'D:/tool/claude_code', model: 'deepseek-v4-pro' })
const server = createGateway({ adapter, insecure: true })
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve))

const base = `http://127.0.0.1:${PORT}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fails = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) fails.push(name)
}

try {
  const health = await (await fetch(`${base}/api/health`)).json()
  check('健康检查（找到 qwen CLI）', health.ok === true, health.error ?? '')

  const sessions = await (await fetch(`${base}/api/sessions`)).json()
  check('会话列表', (sessions.items ?? []).length === 1, sessions.items?.[0]?.title)

  const events = []
  const controller = new AbortController()
  const stream = (async () => {
    const res = await fetch(`${base}/api/session/stream`, { signal: controller.signal })
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      for (const line of decoder.decode(value, { stream: true }).split('\n\n')) {
        if (!line.startsWith('data: ')) continue
        try { events.push(JSON.parse(line.slice(6))) } catch { /* 分片 */ }
      }
    }
  })().catch(() => {})
  await sleep(200)

  const send = await fetch(`${base}/api/session/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'main', text: '只回复四个字：第三家通了' }),
  })
  check('发送消息', send.status === 200, (await send.text()).slice(0, 80))

  let reply = ''
  for (let i = 0; i < 40; i += 1) {
    await sleep(1500)
    const data = await (await fetch(`${base}/api/session/messages?sessionId=main&limit=20`)).json()
    const assistant = [...(data.items ?? [])].reverse().find((item) => item.role === 'assistant')
    reply = String(assistant?.text ?? '')
    const state = await (await fetch(`${base}/api/state`)).json()
    if (reply !== '' && state.running !== true) break
  }

  check('拿到回复', reply.trim() !== '', reply.slice(0, 60))
  check('收到 settled 事件', events.some((event) => event.type === 'settled'))
  controller.abort()
  await stream

  const models = await (await fetch(`${base}/api/session/models`)).json()
  check('模型列表', (models.models ?? []).length > 0, models.current)
} catch (error) {
  check('异常', false, String(error.message ?? error))
} finally {
  server.close()
}

console.log(fails.length === 0 ? '\n全部通过' : `\n${fails.length} 项失败: ${fails.join('、')}`)
process.exit(fails.length === 0 ? 0 : 1)
