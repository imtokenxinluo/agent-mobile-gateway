/**
 * Qwen Code 适配器：把 `qwen -p … --output-format stream-json` 包成网关认识的样子。
 *
 * 认证：非交互模式必须有 auth type。这里固定用 openai 兼容模式，
 *       读 OPENAI_API_KEY / OPENAI_BASE_URL（或构造参数 apiKey/baseUrl）。
 *       实测可用：OPENAI_BASE_URL=https://api.deepseek.com/v1 + --model deepseek-v4-pro
 *
 * 流式：qwen 的 stream-json 是「整段 assistant 消息」粒度，不是逐字 delta。
 *       网关这层照实发 delta（一段一段），手机页看到的效果和逐字差不多。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

const DEFAULT_MODELS = ['deepseek-v4-pro', 'deepseek-flash']

function cliPath() {
  const candidates = [
    process.env.QWEN_CLI,
    'D:/tool/npmPlugin/node_modules/@qwen-code/qwen-code/cli-entry.js',
    'C:/Users/74628/AppData/Roaming/npm/node_modules/@qwen-code/qwen-code/cli-entry.js',
  ].filter(Boolean)
  return candidates.find((path) => existsSync(path)) ?? null
}

export function createQwenAdapter({ cwd, apiKey, baseUrl, model = DEFAULT_MODELS[0], models = DEFAULT_MODELS } = {}) {
  const state = {
    timeline: [],
    running: false,
    error: '',
    model,
    provider: 'openai',
    seq: 0,
  }
  const listeners = new Set()
  let child = null
  let current = null // 当前流式中的 assistant 条目

  const emit = (event) => { for (const fn of listeners) try { fn(event) } catch { /* 单个订阅者出错不影响别人 */ } }
  const push = (entry) => {
    state.seq += 1
    state.timeline.push({ ...entry, seq: state.seq, time: Date.now() })
    return state.timeline[state.timeline.length - 1]
  }

  function handleLine(line) {
    if (line.trim() === '') return
    let record
    try { record = JSON.parse(line) } catch { return }

    if (record.type === 'assistant' && record.message?.content) {
      for (const block of record.message.content) {
        if (block.type !== 'text' || !block.text) continue
        if (current === null) {
          current = push({ kind: 'assistant', text: block.text, streaming: true })
        } else {
          current.text += block.text
        }
        emit({ type: 'delta', text: block.text })
      }
      return
    }

    if (record.type === 'result') {
      if (current !== null) current.streaming = false
      current = null
      state.running = false
      if (record.is_error === true) {
        state.error = String(record.result ?? 'qwen 执行失败').slice(0, 300)
        emit({ type: 'error', error: state.error })
      }
      emit({ type: 'settled' })
    }
  }

  /** 发一条消息；qwen 是一次性进程，所以每条 prompt 起一个子进程。 */
  function runPrompt(text) {
    const cli = cliPath()
    if (cli === null) return Promise.reject(new Error('找不到 qwen CLI（可用 QWEN_CLI 指定）'))

    const args = [
      cli,
      '-p', text,
      '--auth-type', 'openai',
      '--model', state.model,
      '--output-format', 'stream-json',
    ]

    const env = {
      ...process.env,
      OPENAI_API_KEY: apiKey ?? process.env.OPENAI_API_KEY ?? process.env.DEEPSEEK_API_KEY ?? '',
      OPENAI_BASE_URL: baseUrl ?? process.env.OPENAI_BASE_URL ?? 'https://api.deepseek.com/v1',
    }

    return new Promise((resolve) => {
      const proc = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
      child = proc
      let buffer = ''

      proc.stdout.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        const parts = buffer.split('\n')
        buffer = parts.pop() ?? ''
        for (const line of parts) handleLine(line)
      })
      proc.stderr.on('data', (chunk) => {
        const textErr = chunk.toString('utf8').trim()
        if (textErr !== '') state.error = textErr.slice(0, 300)
      })
      proc.on('exit', (code) => {
        if (buffer.trim() !== '') handleLine(buffer)
        if (state.running) {
          // 没等到 result 事件就退出了：补一个 settled，别让页面一直转圈
          if (current !== null) current.streaming = false
          current = null
          state.running = false
          if (code !== 0 && state.error === '') state.error = `qwen 退出码 ${code}`
          emit({ type: 'settled' })
        }
        child = null
        resolve({ ok: code === 0 })
      })
      proc.on('error', (error) => {
        state.error = String(error.message ?? error)
        resolve({ ok: false, error: state.error })
      })
    })
  }

  return {
    id: 'qwen',
    name: 'Qwen Code',
    capabilities: { sessions: 'single', stop: true, models: true, approvals: false, queue: false, tools: true },

    async health() {
      return { ok: cliPath() !== null, agent: 'qwen', model: state.model, error: state.error }
    },

    async listSessions() {
      const last = [...state.timeline].reverse().find((item) => item.kind === 'user' || item.kind === 'assistant')
      return [{
        sessionId: 'main',
        title: 'Qwen Code',
        running: state.running,
        lastText: String(last?.text ?? '').slice(0, 80),
        updatedAt: last?.time ?? Date.now(),
      }]
    },

    async getMessages(_id, opts = {}) {
      let items = state.timeline
      if (typeof opts.beforeSeq === 'number') items = items.filter((item) => (item.seq ?? 0) < opts.beforeSeq)
      if (typeof opts.afterSeq === 'number') items = items.filter((item) => (item.seq ?? 0) > opts.afterSeq)
      const limit = Number.isFinite(opts.limit) ? opts.limit : 50
      if (items.length > limit) items = items.slice(-limit)
      return {
        items: items.map((item) => ({
          id: `qwen-${item.seq}`,
          seq: item.seq,
          time: item.time,
          role: item.kind === 'user' ? 'user' : 'assistant',
          text: String(item.text ?? ''),
        })),
      }
    },

    async send(_id, text) {
      if (state.running) return { ok: false, error: 'busy' }
      state.running = true
      state.error = ''
      current = null
      push({ kind: 'user', text })
      emit({ type: 'user', text })
      emit({ type: 'status', running: true })
      void runPrompt(text)
      return { ok: true }
    },

    async stop() {
      if (child !== null) {
        try { child.kill() } catch { /* 已退出 */ }
      }
      return { ok: true }
    },

    async listModels() {
      return {
        current: state.model,
        models: models.map((id) => ({ provider: 'openai', id, name: id, current: id === state.model })),
      }
    },

    async setModel(modelId) {
      state.model = modelId
      return { ok: true, model: modelId, provider: 'openai' }
    },

    subscribe(onEvent) {
      listeners.add(onEvent)
      return () => listeners.delete(onEvent)
    },

    async snapshot() {
      return { running: state.running, model: state.model, provider: state.provider, error: state.error, timeline: state.timeline }
    },

    async reset() {
      state.timeline = []
      state.seq = 0
      state.running = false
      current = null
      if (child !== null) { try { child.kill() } catch { /* 已退出 */ } }
      emit({ type: 'reset' })
      return { ok: true }
    },
  }
}
