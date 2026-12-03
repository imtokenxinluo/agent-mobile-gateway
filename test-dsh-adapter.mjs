/**
 * DSH 适配器端到端：网关 → 本机 DSH 手机 API。
 *
 *   node test-dsh-adapter.mjs
 *
 * 需要本机 DSH 在跑（默认 127.0.0.1:3080）。
 */
import { createGateway } from './lib/gateway.js'
import { createDshAdapter } from './lib/adapters/dsh.js'

const PORT = 4313
const adapter = createDshAdapter({ baseUrl: 'http://127.0.0.1:3080', name: 'gateway-test' })
const server = createGateway({ adapter, insecure: true })
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve))

const base = `http://127.0.0.1:${PORT}`
const fails = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) fails.push(name)
}

try {
  const health = await (await fetch(`${base}/api/health`)).json()
  check('健康检查（含配对）', health.ok === true, health.error ?? '')

  const sessions = await (await fetch(`${base}/api/sessions`)).json()
  const items = sessions.items ?? []
  check('会话列表', items.length > 0, `${items.length} 个`)
  check('会话有标题', typeof items[0]?.title === 'string' && items[0].title !== '', items[0]?.title)

  const first = items[0]
  if (first) {
    const messages = await (await fetch(`${base}/api/session/messages?sessionId=${encodeURIComponent(first.sessionId)}&limit=10`)).json()
    check('消息可读', Array.isArray(messages.items), `${(messages.items ?? []).length} 条`)
  }

  const models = await (await fetch(`${base}/api/session/models`)).json()
  check('模型列表', Array.isArray(models.models) && models.models.length > 0, `${(models.models ?? []).length} 个`)

  const monitor = await (await fetch(`${base}/api/monitor`)).json()
  check('运行状态', Array.isArray(monitor.items), `${(monitor.items ?? []).length} 项`)
} catch (error) {
  check('异常', false, String(error.message ?? error))
} finally {
  adapter.close?.()
  server.close()
}

console.log(fails.length === 0 ? '\n全部通过' : `\n${fails.length} 项失败: ${fails.join('、')}`)
process.exit(fails.length === 0 ? 0 : 1)
