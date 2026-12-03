/**
 * pi 子进程的 JSONL RPC 封装。
 *
 * 只做三件事：起进程、按行收发、把事件转成回调。
 * 协议细节见 pi 的 docs/rpc.md（一条 JSON 一行，只按 \n 切）。
 */
import { spawn } from 'node:child_process'

const IS_WINDOWS = process.platform === 'win32'

export function createPiSession({ cwd, env = {}, onEvent = () => {}, onExit = () => {} }) {
  const bin = process.env.PI_BIN ?? (IS_WINDOWS ? 'pi.cmd' : 'pi')
  const child = spawn(bin, ['--mode', 'rpc'], {
    cwd,
    shell: IS_WINDOWS,
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  let buffer = ''
  let closed = false
  const pending = new Map()
  let counter = 0

  function handleLine(line) {
    let record
    try {
      record = JSON.parse(line)
    } catch {
      return
    }
    if (record.type === 'response' && typeof record.id === 'string') {
      const waiter = pending.get(record.id)
      if (waiter !== undefined) {
        pending.delete(record.id)
        waiter(record)
        return
      }
    }
    onEvent(record)
  }

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    for (;;) {
      const at = buffer.indexOf('\n')
      if (at < 0) break
      let line = buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      if (line.trim() === '') continue
      handleLine(line)
    }
  })

  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    const text = String(chunk).trim()
    if (text !== '') onEvent({ type: 'stderr', text })
  })

  child.on('exit', (code, signal) => {
    closed = true
    for (const waiter of pending.values()) waiter({ type: 'response', success: false, data: { error: 'process-exited' } })
    pending.clear()
    onExit({ code, signal })
  })

  /** 发一条命令；不传 id 就不等回复（事件型命令）。 */
  function send(record, { wait = true, timeoutMs = 8000 } = {}) {
    if (closed) return Promise.resolve({ success: false, data: { error: 'process-exited' } })
    counter += 1
    const id = record.id ?? `c${counter}`
    const payload = { ...record, id }
    child.stdin.write(`${JSON.stringify(payload)}\n`)
    if (!wait) return Promise.resolve({ success: true })
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        resolve({ success: false, data: { error: 'timeout' } })
      }, timeoutMs)
      pending.set(id, (reply) => {
        clearTimeout(timer)
        resolve(reply)
      })
    })
  }

  return {
    send,
    prompt: (message, extra = {}) => send({ type: 'prompt', message, ...extra }, { wait: true, timeoutMs: 15_000 }),
    abort: () => send({ type: 'abort' }),
    getState: () => send({ type: 'get_state' }),
    getMessages: () => send({ type: 'get_messages' }),
    listModels: () => send({ type: 'get_available_models' }, { timeoutMs: 15_000 }),
    setModel: (provider, modelId) => send({ type: 'set_model', provider, modelId }, { timeoutMs: 15_000 }),
    kill: () => {
      try {
        child.kill()
      } catch {
        /* 已经没了 */
      }
    },
    get closed() {
      return closed
    },
  }
}
