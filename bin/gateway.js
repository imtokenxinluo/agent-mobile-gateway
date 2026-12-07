#!/usr/bin/env node
/**
 * agent-mobile-gateway —— 一套手机页面，接不同 coding agent。
 *
 *   agent-mobile-gateway --agent pi --port 4300 [--host 0.0.0.0] [--cwd .] [--token 自定义]
 *
 * 启动后会打印一条带令牌的地址；手机用那条地址打开，令牌会写进 cookie。
 * 加新 agent：在 lib/adapters/ 下写一个文件，实现 lib/adapters/README.md 的接口，
 * 然后在下面 ADAPTERS 里注册。
 */
import { createGateway } from '../lib/gateway.js'
import { createPiAdapter } from '../lib/adapters/pi.js'
import { createDshAdapter } from '../lib/adapters/dsh.js'
import { createQwenAdapter } from '../lib/adapters/qwen.js'
import { createKimiAdapter } from '../lib/adapters/kimi.js'
import { createDemoAdapter } from '../lib/adapters/demo.js'

const ADAPTERS = {
  pi: createPiAdapter,
  dsh: createDshAdapter,
  qwen: createQwenAdapter,
  kimi: createKimiAdapter,
  demo: createDemoAdapter,
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next
      i += 1
    } else {
      out[key] = 'true'
    }
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const agentId = String(args.agent ?? 'pi')
const port = Number(args.port ?? 4300)
const host = String(args.host ?? '127.0.0.1')
const cwd = String(args.cwd ?? process.cwd())

const factory = ADAPTERS[agentId]
if (factory === undefined) {
  console.error(`未知 agent: ${agentId}（可选：${Object.keys(ADAPTERS).join(', ')}）`)
  process.exit(1)
}

const adapter = factory({ cwd })
const server = createGateway({ adapter, token: args.token })
const token = server.gatewayToken

server.listen(port, host, () => {
  const shown = host === '0.0.0.0' ? '本机IP' : host
  console.log('agent-mobile-gateway 已启动')
  console.log(`  agent : ${adapter.name ?? agentId}（${adapter.capabilities?.sessions ?? 'single'} 会话）`)
  console.log(`  地址  : http://${shown}:${port}/m?k=${token}`)
  console.log(`  工作区: ${cwd}`)
  console.log('')
  console.log(`  访问令牌: ${token}`)
  console.log('  （没带令牌的请求一律 401；手机打开一次即可，之后靠 cookie）')
})

process.on('SIGINT', () => {
  server.close(() => process.exit(0))
})
