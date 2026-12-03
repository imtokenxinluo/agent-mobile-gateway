/**
 * DSH 适配器：把本机 DSH 的 /api/mobile/v1/* 包成网关认识的样子。
 *
 * 认证：用 /m/info 取一次性票，POST /m/pair 换设备凭据（一次就够，内存里存着）。
 * 实时：DSH 的 SSE 在隧道下不可用，这里统一用轮询（1.5 秒），
 *       和手机页原来的行为一致，先保证能用。
 */
const DEFAULT_BASE = 'http://127.0.0.1:3080'

export function createDshAdapter({ baseUrl = DEFAULT_BASE, name = 'agent-mobile-gateway' } = {}) {
  const listeners = new Set()
  let token = null
  let sessionId = null
  let running = false
  let lastSeq = null
  let lastAssistant = ''
  let pollTimer = null

  const emit = (event) => { for (const fn of listeners) try { fn(event) } catch { /* 单个订阅者出错不影响别人 */ } }

  const apiPath = (path) => (path.startsWith('/m/') ? path : `/api/mobile/v1${path}`)

  async function json(path, options = {}) {
    const headers = { 'content-type': 'application/json', ...(token === null ? {} : { 'x-dsh-device-credential': token }) }
    const res = await fetch(`${baseUrl}${apiPath(path)}`, { ...options, headers })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      const reason = body?.error?.message ?? body?.error ?? `HTTP ${res.status}`
      throw new Error(String(reason))
    }
    return body
  }

  /** 配对一次，拿到设备凭据。已配对过就直接复用。 */
  async function ensureToken() {
    if (token !== null) return token
    const info = await json('/m/info')
    const ticket = new URL(info.url).searchParams.get('k')
    if (!ticket) throw new Error('/m/info 里没有配对票')
    const paired = await json('/m/pair', {
      method: 'POST',
      body: JSON.stringify({ k: ticket, name }),
    })
    token = paired.token ?? paired.deviceCredential ?? null
    if (token === null) throw new Error('配对没有返回凭据')
    return token
  }

  function stopPolling() {
    if (pollTimer !== null) clearInterval(pollTimer)
    pollTimer = null
  }

  async function pollOnce() {
    if (sessionId === null) return
    try {
      const monitor = await json('/monitor')
      const item = (monitor.items ?? []).find((entry) => entry.sessionId === sessionId)
      const nowRunning = item !== undefined && item.running === true
      if (nowRunning !== running) {
        running = nowRunning
        emit({ type: 'status', running })
      }

      const query = lastSeq === null
        ? `/session/messages?sessionId=${encodeURIComponent(sessionId)}&limit=30`
        : `/session/messages?sessionId=${encodeURIComponent(sessionId)}&afterSeq=${lastSeq}&limit=50`
      const page = await json(query)
      const items = page.items ?? []
      if (items.length === 0) return

      const maxSeq = items.reduce((max, item) => (typeof item.seq === 'number' && item.seq > max ? item.seq : max), lastSeq ?? 0)
      const grew = String(items[items.length - 1]?.text ?? '')
      const text = items.filter((item) => item.role !== 'user').map((item) => String(item.text ?? '')).join('')
      if (text.length > lastAssistant.length && text.startsWith(lastAssistant)) {
        emit({ type: 'delta', text: text.slice(lastAssistant.length) })
      }
      lastAssistant = text
      lastSeq = maxSeq > 0 ? maxSeq : lastSeq

      if (!nowRunning && String(grew).trim() !== '') emit({ type: 'settled' })
    } catch { /* 网络抖动忽略，下一轮再试 */ }
  }

  function startPolling() {
    if (pollTimer !== null) return
    pollTimer = setInterval(() => { void pollOnce() }, 1500)
  }

  return {
    id: 'dsh',
    name: 'DSH',
    capabilities: { sessions: 'multi', stop: true, models: true, approvals: true, queue: true, tools: true },

    async health() {
      try {
        await ensureToken()
        return { ok: true, agent: 'dsh', baseUrl }
      } catch (error) {
        return { ok: false, agent: 'dsh', error: String(error.message ?? error) }
      }
    },

    async listSessions() {
      await ensureToken()
      const body = await json('/sessions?limit=50')
      return (body.items ?? []).map((item) => ({
        sessionId: item.sessionId,
        title: item.title ?? '(未命名)',
        running: item.running === true,
        lastText: String(item.lastTurn?.text ?? item.preview ?? '').slice(0, 80),
        updatedAt: item.updatedAt ?? Date.now(),
      }))
    },

    async getMessages(id, opts = {}) {
      await ensureToken()
      const params = new URLSearchParams({ sessionId: id })
      if (typeof opts.beforeSeq === 'number') params.set('beforeSeq', String(opts.beforeSeq))
      if (typeof opts.afterSeq === 'number') params.set('afterSeq', String(opts.afterSeq))
      params.set('limit', String(opts.limit ?? 50))
      const body = await json(`/session/messages?${params.toString()}`)
      return { items: body.items ?? [] }
    },

    async send(id, text) {
      await ensureToken()
      sessionId = id
      lastSeq = null
      lastAssistant = ''
      emit({ type: 'user', text })
      await json('/session/send', {
        method: 'POST',
        body: JSON.stringify({ sessionId: id, content: [{ type: 'text', text }] }),
      })
      running = true
      emit({ type: 'status', running: true })
      startPolling()
      return { ok: true }
    },

    async stop(id) {
      await ensureToken()
      await json('/session/stop', {
        method: 'POST',
        body: JSON.stringify({ sessionId: id ?? sessionId }),
      })
      running = false
      emit({ type: 'status', running: false })
      return { ok: true }
    },

    async listModels() {
      await ensureToken()
      const body = await json('/session/models')
      const models = []
      for (const group of body.groups ?? []) {
        for (const model of group.models ?? []) {
          models.push({ provider: group.provider ?? group.id ?? '', id: model.id, name: model.name ?? model.id })
        }
      }
      return { current: body.current?.id ?? '', models }
    },

    async setModel(modelId, provider) {
      await ensureToken()
      await json('/session/model', { method: 'POST', body: JSON.stringify({ modelId, provider }) })
      return { ok: true, model: modelId, provider }
    },

    subscribe(onEvent) {
      listeners.add(onEvent)
      return () => listeners.delete(onEvent)
    },

    /** 简版接口用：当前会话的快照。 */
    async snapshot() {
      if (sessionId === null) return { running: false, model: '', provider: '', error: '', timeline: [] }
      try {
        const body = await json(`/session/messages?sessionId=${encodeURIComponent(sessionId)}&limit=30`)
        const timeline = (body.items ?? []).map((item) => ({
          kind: item.role === 'user' ? 'user' : 'assistant',
          text: String(item.text ?? ''),
          seq: item.seq ?? 0,
          time: item.time ?? Date.now(),
        }))
        return { running, model: '', provider: '', error: '', timeline }
      } catch (error) {
        return { running, model: '', provider: '', error: String(error.message ?? error), timeline: [] }
      }
    },

    async reset() {
      sessionId = null
      lastSeq = null
      lastAssistant = ''
      running = false
      stopPolling()
      emit({ type: 'reset' })
      return { ok: true }
    },

    close() {
      stopPolling()
    },
  }
}
