/**
 * Kimi Code 适配器：把 `kimi -p … --output-format stream-json` 包成网关认识的样子。
 *
 * 合法边界（必读）：
 *   - @moonshot-ai/kimi-code 是 MIT 许可证；这里**只调用你本机已安装的 kimi CLI**，
 *     不包含、不代理、不分发 Moonshot 的账号或额度。
 *   - 不要把网关配上别人的账号对外提供，那属于账号共享/转售，会违反服务条款。
 *
 * 认证：读 kimi 自己的 ~/.kimi-code/config.toml，本适配器不碰 key。
 * 流式：stream-json 是「整段 assistant 消息」粒度，不是逐字 delta。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

const DEFAULT_MODELS = ['deepseek/deepseek-v4-pro', 'deepseek/deepseek-flash']

function cliPath() {
  const candidates = [
    process.env.KIMI_CLI,
    'D:/tool/npmPlugin/node_modules/@moonshot-ai/kimi-code/dist/main.mjs',
    'C:/Users/74628/AppData/Roaming/npm/node_modules/@moonshot-ai/kimi-code/dist/main.mjs',
  ].filter(Boolean)
  return candidates.find((path) => existsSync(path)) ?? null
}

export function createKimiAdapter({ cwd, model = DEFAULT_MODELS[0], models = DEFAULT_MODELS } = {}) {
  const state = {
    timeline: [],
    running: false,
    error: '',
    model,
    provider: 'kimi',
    seq: 0,
  }
  const listeners = new Set()
  let child = null
  let current = null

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

    if (record.role === 'assistant' && typeof record.content === 'string') {
      if (current === null) {
        current = push({ kind: 'assistant', text: record.content, streaming: true })
      } else {
        current.text += record.content
      }
      emit({ type: 'delta', text: record.content })
      return
    }

    if (record.type === 'session.resume_hint') {
      if (current !== null) current.streaming = false
      current = null
      state.running = false
      emit({ type: 'settled' })
    }
  }

  function runPrompt(text) {
    const cli = cliPath()
    if (cli === null) return Promise.reject(new Error('找不到 kimi CLI（可用 KIMI_CLI 指定）'))

    const args = [cli, '-p', text, '-m', state.model, '--output-format', 'stream-json']

    return new Promise((resolve) => {
      const proc = spawn(process.execPath, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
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
          if (current !== null) current.streaming = false
          current = null
          state.running = false
          if (code !== 0 && state.error === '') state.error = `kimi 退出码 ${code}`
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
    id: 'kimi',
    name: 'Kimi Code',
    capabilities: { sessions: 'single', stop: true, models: true, approvals: false, queue: false, tools: true },

    async health() {
      return { ok: cliPath() !== null, agent: 'kimi', model: state.model, error: state.error }
    },

    async listSessions() {
      const last = [...state.timeline].reverse().find((item) => item.kind === 'user' || item.kind === 'assistant')
      return [{
        sessionId: 'main',
        title: 'Kimi Code',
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
          id: `kimi-${item.seq}`,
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
        models: models.map((id) => ({ provider: 'kimi', id, name: id, current: id === state.model })),
      }
    },

    async setModel(modelId) {
      state.model = modelId
      return { ok: true, model: modelId, provider: 'kimi' }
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
