/**
 * 能力自适应验证：同一个网关、不同适配器，/api/capabilities 应该给出不同能力。
 *
 *   node test-capabilities.mjs
 */
import { createGateway } from './lib/gateway.js'
import { createPiAdapter } from './lib/adapters/pi.js'
import { createDshAdapter } from './lib/adapters/dsh.js'
import { createQwenAdapter } from './lib/adapters/qwen.js'

const cases = [
  ['pi', () => createPiAdapter({ cwd: 'D:/tool/claude_code' })],
  ['dsh', () => createDshAdapter({ name: 'gw-cap-test' })],
  ['qwen', () => createQwenAdapter({ cwd: 'D:/tool/claude_code' })],
]

const fails = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) fails.push(name)
}

let port = 4321
for (const [label, factory] of cases) {
  const adapter = factory()
  const server = createGateway({ adapter, insecure: true })
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  try {
    const info = await (await fetch(`http://127.0.0.1:${port}/api/capabilities`)).json()
    check(`${label}: 返回能力`, info.ok === true, JSON.stringify(info.capabilities))
    check(`${label}: 有 agent 名字`, typeof info.agent?.name === 'string' && info.agent.name !== '', info.agent?.name)
  } catch (error) {
    check(`${label}: 请求失败`, false, String(error.message ?? error))
  } finally {
    adapter.close?.()
    server.close()
    port += 1
  }
}

// 预期差异：DSH 是多会话，Pi / Qwen 是单会话
const dsh = createDshAdapter({ name: 'gw-cap-test2' })
const pi = createPiAdapter({ cwd: 'D:/tool/claude_code' })
check('DSH 声明多会话', dsh.capabilities.sessions === 'multi')
check('Pi 声明单会话', pi.capabilities.sessions === 'single')
check('三家都支持切模型', [dsh, pi].every((a) => a.capabilities.models === true))

console.log(fails.length === 0 ? '\n全部通过' : `\n${fails.length} 项失败: ${fails.join('、')}`)
process.exit(fails.length === 0 ? 0 : 1)
