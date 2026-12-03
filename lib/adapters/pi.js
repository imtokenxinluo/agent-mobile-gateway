/**
 * Pi 适配器：把 `pi --mode rpc` 包成网关认识的样子。
 *
 * Pi 是单会话 agent（一个进程一条对话），所以 listSessions 永远只返回一条。
 * 时间线、running、模型都在这里维护；网关不关心 pi 的协议细节。
 */
import { createPiSession } from '../pi-rpc.js'

/** 把工具参数压成一行，给手机屏省地方。 */
function summarize(args) {
  if (args === undefined || args === null) return ''
  try {
    const text = typeof args === 'string' ? args : JSON.stringify(args)
    return text.length > 120 ? `${text.slice(0, 117)}…` : text
  } catch {
    return ''
  }
}

export function createPiAdapter({ cwd }) {
  const state = {
    timeline: [],
    running: false,
    error: '',
    model: '',
    provider: '',
    seq: 0,
  }

  const listeners = new Set()
  let session = null

  function emit(event) {
    for (const listener of listeners) {
      try { listener(event) } catch { /* 单个订阅者出错不影响别人 */ }
    }
  }

  function push(entry) {
    state.seq += 1
    state.timeline.push({ ...entry, seq: state.seq, time: Date.now() })
  }

  function handleEvent(record) {
    if (record.type === 'tool_execution_start') {
      push({ kind: 'tool', toolId: record.toolCallId, name: record.toolName ?? 'tool', args: summarize(record.args), status: 'running' })
      emit({ type: 'tool_start', id: record.toolCallId, name: record.toolName, args: summarize(record.args) })
      return
    }

    if (record.type === 'tool_execution_end') {
      const entry = [...state.timeline].reverse().find((item) => item.kind === 'tool' && item.toolId === record.toolCallId)
      if (entry !== undefined) {
        entry.status = record.isError === true ? 'error' : 'ok'
        entry.ms = record.durationMs ?? 0
      }
      emit({ type: 'tool_end', id: record.toolCallId, isError: record.isError === true, ms: record.durationMs ?? 0 })
      return
    }

    if (record.type === 'stderr') {
      state.error = String(record.text ?? '').slice(0, 300)
      return
    }

    if (record.type === 'agent_start') {
      state.running = true
      emit({ type: 'status', running: true })
      return
    }

    if (record.type === 'message_start' && record.message?.role === 'assistant') {
      push({ kind: 'assistant', text: '', streaming: true })
      return
    }

    const inner = record.assistantMessageEvent
    if (inner?.type === 'text_delta') {
      const last = state.timeline[state.timeline.length - 1]
      if (last !== undefined && last.kind === 'assistant') last.text += inner.delta
      emit({ type: 'delta', text: inner.delta })
      return
    }

    if (record.type === 'agent_settled') {
      const last = state.timeline[state.timeline.length - 1]
      if (last !== undefined && last.kind === 'assistant') last.streaming = false
      state.running = false
      emit({ type: 'settled' })
    }
  }

  function ensureSession() {
    if (session !== null && !session.closed) return session
    session = createPiSession({
      cwd,
      onEvent: handleEvent,
      onExit: () => {
        state.running = false
        emit({ type: 'status', running: false, exit: true })
      },
    })
    session.getState().then((reply) => {
      const model = reply?.data?.model
      if (model) {
        state.model = model.id ?? ''
        state.provider = model.provider ?? ''
      }
    }).catch(() => {})
    return session
  }

  /** Pi 的时间线 → 网关统一的消息形状。 */
  function toMessages(items) {
    return items.map((item, index) => ({
      id: `pi-${item.seq ?? index}`,
      seq: item.seq ?? index + 1,
      time: item.time ?? Date.now(),
      role: item.kind === 'user' ? 'user' : 'assistant',
      text: item.kind === 'tool' ? `▸ ${item.name} ${item.args}`.trim() : String(item.text ?? ''),
      blocks: item.kind === 'tool'
        ? [{ type: 'tool-call', name: item.name, args: item.args, status: item.status }]
        : [],
    }))
  }

  return {
    id: 'pi',
    name: 'Pi',
    capabilities: { sessions: 'single', stop: true, models: true, approvals: false, queue: false, tools: true },

    async health() {
      return { ok: true, agent: 'pi', model: state.model, running: state.running }
    },

    async listSessions() {
      const last = [...state.timeline].reverse().find((item) => item.kind === 'user' || item.kind === 'assistant')
      return [{
        sessionId: 'main',
        title: 'Pi 会话',
        running: state.running,
        lastText: String(last?.text ?? '').slice(0, 80),
        updatedAt: last?.time ?? Date.now(),
      }]
    },

    async getMessages(sessionId, opts = {}) {
      let items = state.timeline
      if (typeof opts.beforeSeq === 'number') items = items.filter((item) => (item.seq ?? 0) < opts.beforeSeq)
      if (typeof opts.afterSeq === 'number') items = items.filter((item) => (item.seq ?? 0) > opts.afterSeq)
      const limit = Number.isFinite(opts.limit) ? opts.limit : 50
      if (items.length > limit) items = items.slice(-limit)
      return { items: toMessages(items) }
    },

    async send(sessionId, text) {
      if (state.running) return { ok: false, error: 'busy' }
      push({ kind: 'user', text })
      emit({ type: 'user', text })
      const target = ensureSession()
      const reply = await target.prompt(text)
      if (reply?.success !== true) {
        return { ok: false, error: String(reply?.data?.error ?? 'prompt-failed') }
      }
      return { ok: true }
    },

    async stop() {
      if (session !== null) await session.abort()
      return { ok: true }
    },

    async listModels() {
      const target = ensureSession()
      const reply = await target.send({ type: 'get_available_models' }, { timeoutMs: 15_000 })
      const models = (reply?.data?.models ?? []).map((model) => ({
        provider: model.provider,
        id: model.id,
        name: model.name ?? model.id,
        current: model.id === state.model,
      }))
      return { current: state.model, models }
    },

    async setModel(modelId, provider) {
      const target = ensureSession()
      const reply = await target.send({ type: 'set_model', provider, modelId }, { timeoutMs: 15_000 })
      if (reply?.success !== true) {
        return { ok: false, error: String(reply?.data?.error ?? 'set-model-failed') }
      }
      state.model = reply?.data?.id ?? modelId
      state.provider = reply?.data?.provider ?? provider
      emit({ type: 'status', running: state.running, model: state.model })
      return { ok: true, model: state.model, provider: state.provider }
    },

    subscribe(onEvent) {
      listeners.add(onEvent)
      return () => listeners.delete(onEvent)
    },

    async snapshot() {
      return { running: state.running, model: state.model, provider: state.provider, error: state.error, timeline: state.timeline }
    },

    async reset() {
      if (session !== null) session.kill()
      session = null
      state.timeline = []
      state.seq = 0
      state.running = false
      emit({ type: 'reset' })
      return { ok: true }
    },
  }
}
