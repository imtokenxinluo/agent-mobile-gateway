#!/usr/bin/env node
/**
 * agent-mobile-gateway —— 一套手机页面，接不同 coding agent。
 *
 *   agent-mobile-gateway --agent pi --port 4300 [--host 127.0.0.1] [--cwd .]
 *
 * 目前内置适配器：pi
 * 加新 agent：在 lib/adapters/ 下写一个文件，实现 lib/adapters/README.md 的接口，
 * 然后在下面 ADAPTERS 里注册。
 */
import { createGateway } from '../lib/gateway.js'
import { createPiAdapter } from '../lib/adapters/pi.js'
import { createDshAdapter } from '../lib/adapters/dsh.js'
import { createQwenAdapter } from '../lib/adapters/qwen.js'
import { createKimiAdapter } from '../lib/adapters/kimi.js'

const ADAPTERS = {
  pi: createPiAdapter,
  dsh: createDshAdapter,
  qwen: createQwenAdapter,
  kimi: createKimiAdapter,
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
const server = createGateway({ adapter })

server.listen(port, host, () => {
  console.log(`agent-mobile-gateway 已启动`)
  console.log(`  agent : ${adapter.name ?? agentId}（${adapter.capabilities?.sessions ?? 'single'} 会话）`)
  console.log(`  地址  : http://${host === '0.0.0.0' ? '本机IP' : host}:${port}/m`)
  console.log(`  工作区: ${cwd}`)
})

process.on('SIGINT', () => {
  server.close(() => process.exit(0))
})
