/**
 * Kimi 适配器端到端：网关 → kimi -p（stream-json）。
 *
 *   node test-kimi-adapter.mjs
 *
 * 前提：本机装了 kimi CLI，且 ~/.kimi-code/config.toml 里有可用 provider。
 */
import { createGateway } from './lib/gateway.js'
import { createKimiAdapter } from './lib/adapters/kimi.js'

const PORT = 4315
const adapter = createKimiAdapter({ cwd: 'D:/tool/claude_code', model: 'deepseek/deepseek-v4-pro' })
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
  check('健康检查（找到 kimi CLI）', health.ok === true, health.error ?? '')

  const caps = await (await fetch(`${base}/api/capabilities`)).json()
  check('能力声明', caps.capabilities?.sessions === 'single', caps.agent?.name)

  const send = await fetch(`${base}/api/session/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'main', text: '只回复四个字：第四家通了' }),
  })
  check('发送消息', send.status === 200)

  let reply = ''
  for (let i = 0; i < 40; i += 1) {
    await sleep(1500)
    const data = await (await fetch(`${base}/api/session/messages?sessionId=main&limit=20`)).json()
    const assistant = [...(data.items ?? [])].reverse().find((item) => item.role === 'assistant')
    reply = String(assistant?.text ?? '')
    const state = await (await fetch(`${base}/api/state`)).json()
    if (reply !== '' && state.running !== true) break
  }
  check('拿到回复', reply.trim() !== '', reply.slice(0, 40))
} catch (error) {
  check('异常', false, String(error.message ?? error))
} finally {
  server.close()
}

console.log(fails.length === 0 ? '\n全部通过' : `\n${fails.length} 项失败: ${fails.join('、')}`)
process.exit(fails.length === 0 ? 0 : 1)
