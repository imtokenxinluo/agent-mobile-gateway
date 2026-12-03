import { spawn } from 'node:child_process'

const PORT = 4311
const child = spawn(process.execPath, [
  'bin/gateway.js', '--agent', 'pi', '--port', String(PORT), '--cwd', 'D:/tool/claude_code',
], { cwd: 'D:/tool/claude_code/agent-mobile-gateway', stdio: ['ignore', 'pipe', 'pipe'] })

child.stdout.on('data', (chunk) => process.stdout.write(`[gw] ${chunk}`))
child.stderr.on('data', (chunk) => process.stderr.write(`[gw:err] ${chunk}`))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const base = `http://127.0.0.1:${PORT}`

const getJson = async (path) => (await fetch(base + path)).json()

try {
  await sleep(3000)
  const health = await getJson('/api/health')
  console.log('health:', JSON.stringify(health))

  const send = await fetch(`${base}/api/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: '只回复四个字：网关测试成功' }),
  })
  console.log('send:', send.status, (await send.text()).slice(0, 120))

  let reply = ''
  for (let i = 0; i < 40; i += 1) {
    await sleep(1500)
    const data = await getJson('/api/messages')
    const items = data.timeline ?? []
    const last = [...items].reverse().find((item) => item.kind === 'assistant')
    reply = String(last?.text ?? '')
    const state = await getJson('/api/state')
    if (reply !== '' && state.running !== true) break
  }
  console.log('reply:', JSON.stringify(reply.slice(0, 120)))
  console.log(reply.trim() === '' ? 'FAIL: 没有拿到回复' : 'PASS: 通过网关拿到了 pi 的回复')
} finally {
  child.kill()
}
