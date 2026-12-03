/* DSH 手机版 — 最小可用客户端：配对 → 会话列表 → 对话 → 发送 */
(() => {
const API = '/api'
  const TOKEN_KEY = 'dshm.token'
  const LIST_CACHE = 'dshm.list'
  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
  capabilities: {},
    sessionId: null,
    sessions: [],
    search: '',
    title: '',
    timer: null,
    archivedView: false,
    archivedCount: 0,
    running: false,
    runStart: 0,
    runTimer: null,
    monitorTimer: null,
    listTimer: null,
    listSignature: '',
    lastUserAt: 0,
    streamCtl: null,
    refreshTimer: null,
    streamFailures: 0,
    repairing: false,
    archiveMeta: null,
    archiveRecheck: null,
    pendingCard: null,
    pendingSend: null,
    pendingModel: null,
    permission: null,
    permissionAt: 0,
    pollBase: 1200,
    lastSeq: null,
    messagesRendered: false,
    items: [],
    editingQueueId: null,
    question: null,
    questionAnswers: {},
    queueItems: [],
    attachments: [],
    runSeen: false,
    muted: localStorage.getItem('dshm.sound') === 'off',
  }

  /**
   * The single-use pairing ticket carried by the QR link. It only matters on
   * the first open; once paired, the device credential is the identity.
   */
  function urlTicket() {
    const value = new URLSearchParams(location.search).get('k')
    return value !== null && value.length >= 8 ? value : null
  }

  /** Per-install tag so two phones of the same model stay distinguishable. */
  function installTag() {
    let tag = localStorage.getItem('dshm.uid')
    if (tag === null || !/^[0-9a-f]{4}$/.test(tag)) {
      tag = Math.random().toString(16).slice(2, 6).padEnd(4, '0')
      localStorage.setItem('dshm.uid', tag)
    }
    return tag
  }

  /** Readable device name so the desktop device list is not all "phone". */
  function deviceName() {
    const ua = navigator.userAgent
    const kind = /MicroMessenger/i.test(ua) ? '微信'
      : /iPhone/i.test(ua) ? 'iPhone'
        : /iPad/i.test(ua) ? 'iPad'
          : /Android/i.test(ua) ? 'Android'
            : /Macintosh/i.test(ua) ? 'Mac'
              : /Windows/i.test(ua) ? 'Windows'
                : 'Web'
    return `${kind} · ${installTag()}`
  }

  const $ = (id) => document.getElementById(id)
  const el = {
    back: $('back'),
    title: $('title'),
    arch: $('arch'),
    search: $('search'),
    newSession: $('new-session'),
    lightbox: $('lightbox'),
    lightboxImg: $('lightbox-img'),
    renameSheet: $('rename-sheet'),
    renameInput: $('rename-input'),
    renameSave: $('rename-save'),
    renameCancel: $('rename-cancel'),
    list: $('view-list'),
    sessions: $('sessions'),
    hint: $('list-hint'),
    chat: $('view-chat'),
    messages: $('messages'),
    composer: $('composer'),
    input: $('input'),
    send: $('send'),
    pair: $('pair'),
    pairTitle: $('pair-title'),
    pairText: $('pair-text'),
    pairErr: $('pair-err'),
    runbar: $('runbar'),
    runtime: $('runtime'),
    approval: $('approval'),
    apTool: $('ap-tool'),
    apBody: $('ap-body'),
    apAllow: $('ap-allow'),
    apDeny: $('ap-deny'),
    sound: $('sound'),
    modelChip: $('model-chip'),
    modelSheet: $('model-sheet'),
    modelTitle: $('model-title'),
    modelList: $('model-list'),
    modelClose: $('model-close'),
    attach: $('attach'),
    fileInput: $('file-input'),
    attachStrip: $('attach-strip'),
    suggest: $('suggest'),
    sendMode: $('send-mode'),
    sendModeText: $('send-mode-text'),
    sendQueue: $('send-queue'),
    sendSteer: $('send-steer'),
    sendCancel: $('send-cancel'),
    queue: $('queue'),
    permChip: $('perm-chip'),
    permSheet: $('perm-sheet'),
    permList: $('perm-list'),
    permClose: $('perm-close'),
    queueEdit: $('queue-edit'),
    queueEditText: $('queue-edit-text'),
    queueSave: $('queue-save'),
    queueCancel: $('queue-cancel'),
    question: $('question'),
    qHead: $('q-head'),
    qBody: $('q-body'),
    qSubmit: $('q-submit'),
    qDismiss: $('q-dismiss'),
    tplChip: $('tpl-chip'),
    tplSheet: $('tpl-sheet'),
    tplList: $('tpl-list'),
    tplClose: $('tpl-close'),
    tplInput: $('tpl-input'),
    tplAdd: $('tpl-add'),
    msgSheet: $('msg-sheet'),
    msgPreview: $('msg-preview'),
    msgCopy: $('msg-copy'),
    msgShare: $('msg-share'),
    msgCancel: $('msg-cancel'),
  }

  /**
   * In-page alerts: no service worker and no HTTPS needed, so a plain LAN page
   * can still beep/vibrate the moment a turn finishes or an approval appears.
   * Audio has to be unlocked by a user gesture first (iOS especially).
   */
  let audioCtx = null
  function unlockAudio() {
    if (audioCtx !== null) return
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (typeof Ctx !== 'function') return
    try {
      audioCtx = new Ctx()
    } catch {
      audioCtx = null
    }
  }

  /**
   * Bell-like chime: additive sine partials with per-partial decay, so it
   * sounds like a soft marimba rather than a square-wave beep.
   */
  function chime(freq, offset, duration, peak) {
    const ctx = audioCtx
    const partials = [[1, 1], [2, 0.4], [3, 0.18], [4.2, 0.08]]
    for (const [mult, amp] of partials) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq * mult
      const at = ctx.currentTime + offset
      const decay = duration / (1 + (mult - 1) * 0.7)
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * amp), at + 0.006)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + decay)
      osc.connect(gain).connect(ctx.destination)
      osc.start(at)
      osc.stop(at + decay + 0.05)
    }
  }

  function beep(kind) {
    if (state.muted || audioCtx === null) return
    const ctx = audioCtx
    if (ctx.state === 'suspended') void ctx.resume()
    if (kind === 'approval') {
      // two gentle pairs, slightly lower so it reads as "needs attention"
      chime(880, 0, 0.55, 0.28)
      chime(1174, 0.18, 0.55, 0.26)
      chime(880, 0.5, 0.55, 0.24)
      chime(1174, 0.68, 0.7, 0.22)
    } else {
      // rising fifth: bright but soft
      chime(1046, 0, 0.6, 0.3)
      chime(1568, 0.16, 0.75, 0.26)
    }
  }

  function notify(kind) {
    beep(kind)
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'approval' ? [220, 120, 220, 120, 220] : [140, 90, 140, 90, 320])
    }
    document.title = kind === 'approval' ? '⚠️ 需要确认' : '✅ 完成'
  }

  function syncSoundButton() {
    if (el.sound === null) return
    el.sound.textContent = state.muted ? '🔕' : '🔔'
    el.sound.setAttribute('aria-label', state.muted ? '提示音已关' : '提示音已开')
  }

  function toggleSound() {
    state.muted = !state.muted
    localStorage.setItem('dshm.sound', state.muted ? 'off' : 'on')
    syncSoundButton()
    if (!state.muted) {
      unlockAudio()
      beep('done')
    }
  }

  /**
   * The page is only reachable through the QR link. Without a token (or when
   * pairing fails) we show a closed door instead of any manual entry form.
   */
  function showBlocked(title, text) {
    el.pairTitle.textContent = title
    el.pairText.textContent = text
    el.pair.hidden = false
    el.composer.hidden = true
    el.chat.hidden = true
    el.list.hidden = false
    el.back.hidden = true
    el.title.textContent = 'DSH'
    el.hint.textContent = ''
    el.sessions.innerHTML = ''
  }

  function hidePair() {
    el.pair.hidden = true
  }

  function setView(view) {
    const list = view === 'list'
    el.list.hidden = !list
    el.chat.hidden = list
    el.composer.hidden = list
    // The archive view is a sub-page of the list, so it gets its own back arrow.
    el.back.hidden = list && !state.archivedView
    if (el.newSession !== undefined && el.newSession !== null) el.newSession.hidden = !list || state.archivedView
    if (!list) el.arch.hidden = true
    else updateArchiveButton()
    el.title.textContent = list ? (state.archivedView ? '已归档' : 'DSH') : state.title || '对话'
    if (list) startListPolling()
    else stopListPolling()
  }

  function enterArchive() {
    state.archivedView = true
    setView('list')
    loadList()
  }

  function leaveArchive() {
    state.archivedView = false
    setView('list')
    loadList()
  }

  /* 连续两次请求失败才提示断线，避免网络抖动误报。 */
let connFailures = 0
function setConn(ok) {
  connFailures = ok ? 0 : connFailures + 1
  const bar = document.getElementById('conn')
  if (bar !== null) bar.hidden = connFailures < 2
}

function draftKey(sessionId) { return `dshm.draft.${sessionId}` }
function saveDraft(text) {
  if (!state.sessionId) return
  try {
    if (text === '') localStorage.removeItem(draftKey(state.sessionId))
    else localStorage.setItem(draftKey(state.sessionId), text)
  } catch { /* 隐私模式/配额满：忽略 */ }
}
function loadDraft(sessionId) {
  try { return localStorage.getItem(draftKey(sessionId)) ?? '' } catch { return '' }
}
async function api(path, options = {}) {
    const headers = { 'content-type': 'application/json' }
    if (state.token) headers['x-gateway-token'] = state.token
    let res
  try {
    res = await fetch(API + path, { ...options, headers: { ...headers, ...(options.headers || {}) } })
    setConn(true)
  } catch (error) {
    setConn(false)
    throw error
  }
    if (res.status === 401) {
      localStorage.removeItem(TOKEN_KEY)
      state.token = ''
      // A revoked credential cannot be repaired silently: the phone has to be
      // matched again with a fresh QR, so say that instead of showing a form.
      showBlocked('访问令牌失效', '请让电脑端重新给出带 ?k= 的地址，重新打开一次。')
      throw new Error('unauthorized')
    }
    const body = await res.json().catch(() => ({}))
    if (!res.ok || body.ok === false) throw new Error(body.error?.message || body.error || res.status)
    return body
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  }

  /** 「刚刚」后面不该再加「前」。 */
  function withAgo(text) {
    return text === '刚刚' ? text : `${text}前`
  }
  function relative(ts) {
    if (!ts) return ''
    const diff = Date.now() - ts
    if (diff < 60_000) return '刚刚'
    // 调用方会补「前」，所以这里只返回相对量本身
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟`
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时`
    return `${Math.floor(diff / 86_400_000)} 天`
  }

  /**
   * 归档清单：宿主侧 `/m/archive` 立刻返回缓存、后台再刷新（stale-while-revalidate），
   * 页面只记下这份数据的年龄/刷新状态，用来提示「可能不是最新」。
   */
  async function loadArchive() {
    const urls = ['/m/archive', '/session-archive/list']
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: { accept: 'application/json' } })
        if (!res.ok) continue
        const body = await res.json()
        const items = Array.isArray(body.items) ? body.items : []
        if (url === '/m/archive') {
          state.archiveMeta = {
            ageMs: typeof body.ageMs === 'number' ? body.ageMs : null,
            refreshing: body.refreshing === true,
            refreshFailed: body.refreshFailed === true,
          }
          if (state.archiveMeta.refreshing) scheduleArchiveRecheck()
        }
        return items
      } catch {
        /* try the next source */
      }
    }
    return []
  }

  /** One follow-up read after a background refresh, so the page catches up. */
  function scheduleArchiveRecheck() {
    if (state.archiveRecheck !== null) return
    state.archiveRecheck = setTimeout(() => {
      state.archiveRecheck = null
      if (state.archivedView) loadList()
    }, 2500)
  }

  function archiveHint(count) {
    const meta = state.archiveMeta
    if (meta !== null && meta.refreshFailed) {
      const age = meta.ageMs === null ? '' : withAgo(relative(Date.now() - meta.ageMs))
      return `归档清单刷新失败${age === '' ? '' : `，显示的是 ${age}的数据`}。`
    }
    if (meta !== null && meta.refreshing) return '正在后台刷新归档清单…'
    if (count === 0) return '没有已归档的会话'
    return ''
  }

  /** "/" command and "@" file suggestions for the composer. */
  let commandCache = null
  let fileQueryTimer = null
  // 更早消息的分页状态
  let hasMoreOlder = true
  let loadingOlder = false
  let olderAnchor = null

  let suggestItems = []
  let suggestRange = null

  function detectTrigger(value, caret) {
    const before = value.slice(0, caret)
    const command = /(^|\s)\/([\w-]*)$/.exec(before)
    if (command !== null) {
      return { kind: 'command', query: command[2], start: caret - command[2].length - 1, end: caret }
    }
    const file = /@([^\s@]*)$/.exec(before)
    if (file !== null) {
      return { kind: 'file', query: file[1], start: caret - file[1].length - 1, end: caret }
    }
    return null
  }

  /** 手机端本地指令：点了直接执行，不写进输入框。 */
  const LOCAL_COMMANDS = [
    { name: 'new', description: '新建会话', action: () => createSession() },
    { name: 'model', description: '切换模型', action: () => openModelSheet() },
    { name: 'tpl', description: '插入模板', action: () => openTplSheet() },
    { name: 'help', description: '查看全部指令', action: () => showCommandHelp() },
  ]

  let hostCommandHelp = []

  function showCommandHelp() {
    const rows = [
      ...LOCAL_COMMANDS.map((item) => `/${item.name} — ${item.description}`),
      ...hostCommandHelp,
    ]
    el.msgPreview.textContent = rows.join('\n')
    el.msgSheet.hidden = false
  }

  function hideSuggest() {
    el.suggest.hidden = true
    el.suggest.innerHTML = ''
    suggestItems = []
    suggestRange = null
  }

  function pickSuggest(text) {
    if (suggestRange === null) return
    const value = el.input.value
    const next = `${value.slice(0, suggestRange.start)}${text}${value.slice(suggestRange.end)}`
    el.input.value = next
    const caret = suggestRange.start + text.length
    hideSuggest()
    el.input.focus()
    el.input.setSelectionRange(caret, caret)
  }

  function renderSuggest(items, emptyText) {
    if (items.length === 0) {
      el.suggest.innerHTML = `<div class="suggest-empty">${emptyText}</div>`
      el.suggest.hidden = false
      return
    }
    suggestItems = items
    el.suggest.innerHTML = ''
    for (const item of items) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'suggest-item'
      button.innerHTML = '<span class="s-name"></span><span class="s-desc"></span>'
      button.querySelector('.s-name').textContent = item.label
      button.querySelector('.s-desc').textContent = item.desc || ''
      button.addEventListener('click', (event) => {
        event.preventDefault()
        if (typeof item.action === 'function') {
          const range = suggestRange
          hideSuggest()
          // 清掉已经输入的 /xxx，别让它留在输入框里
          if (range !== null) {
            const value = el.input.value
            el.input.value = value.slice(0, range.start) + value.slice(range.end)
          }
          item.action()
          return
        }
        pickSuggest(item.insert)
      })

      el.suggest.appendChild(button)
    }
    el.suggest.hidden = false
  }

  async function loadCommands() {
    if (commandCache !== null) return commandCache
    if (!state.sessionId) return []
    try {
      const body = await api(`/commands?sessionId=${encodeURIComponent(state.sessionId)}`)
      commandCache = Array.isArray(body.items) ? body.items : []
    } catch {
      commandCache = []
    }
    return commandCache
  }

  async function suggestFor(trigger) {
    if (trigger.kind === 'command') {
      const commands = await loadCommands()
      hostCommandHelp = commands.map((command) => `/${command.name} — ${command.description || ''}`)
      const query = trigger.query.toLowerCase()
      const matches = (name) => String(name || '').toLowerCase().startsWith(query)

      const local = LOCAL_COMMANDS.filter((item) => matches(item.name)).map((item) => ({
        label: `/${item.name}`,
        desc: item.description,
        action: item.action,
      }))
      const remote = commands.filter((command) => matches(command.name)).map((command) => ({
        label: `/${command.name}`,
        desc: command.description || '',
        insert: `/${command.name} `,
      }))
      const items = [...local, ...remote].slice(0, 12)
      if (document.activeElement !== el.input) return
      suggestRange = { start: trigger.start, end: trigger.end }
      renderSuggest(items, '没有匹配的指令')
      return
    }

    const query = trigger.query.trim()
    if (query === '') {
      hideSuggest()
      return
    }
    if (fileQueryTimer !== null) window.clearTimeout(fileQueryTimer)
    fileQueryTimer = window.setTimeout(async () => {
      try {
        const body = await api(`/file-references?sessionId=${encodeURIComponent(state.sessionId)}&query=${encodeURIComponent(query)}`)
        const items = (Array.isArray(body.items) ? body.items : []).slice(0, 12).map((entry) => ({
          label: entry.path,
          desc: entry.kind === 'directory' ? '目录' : '',
          insert: `@${entry.path} `,
        }))
        suggestRange = { start: trigger.start, end: trigger.end }
        renderSuggest(items, '没有匹配的文件')
      } catch {
        hideSuggest()
      }
    }, 220)
  }
  /** Long-press a message: copy it, or hand it to the system share sheet. */
  let pressedMessage = null
  let pressTimer = null

  function openMsgSheet(text) {
    if (text.trim() === '') return
    pressedMessage = text
    el.msgPreview.textContent = text.length > 400 ? `${text.slice(0, 400)}…` : text
    el.msgSheet.hidden = false
  }

  function closeMsgSheet() {
    el.msgSheet.hidden = true
    pressedMessage = null
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text)
      } else {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      }
      el.hint.textContent = '已复制'
    } catch {
      el.hint.textContent = '复制失败，长按文字手动选吧'
    }
    window.setTimeout(() => { if (el.hint.textContent === '已复制') el.hint.textContent = '' }, 2000)
  }

  async function shareText(text) {
    if (typeof navigator.share === 'function' && window.isSecureContext) {
      try {
        await navigator.share({ text })
        closeMsgSheet()
        return
      } catch {
        /* user cancelled or unsupported; fall through to copy */
      }
    }
    await copyText(text)
    closeMsgSheet()
  }

  function messageTextOf(target) {
    const node = target.closest('.msg')
    if (node === null) return ''
    return node.innerText ?? node.textContent ?? ''
  }
  /** Saved prompts: the mobile-only payoff for typing on a phone. */
  const TEMPLATE_KEY = 'dshm.templates'
  const DEFAULT_TEMPLATES = ['继续', '看看现在的状态', '总结一下这次改动']

  function templates() {
    try {
      const raw = localStorage.getItem(TEMPLATE_KEY)
      if (raw === null) return [...DEFAULT_TEMPLATES]
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string' && item.trim() !== '') : [...DEFAULT_TEMPLATES]
    } catch {
      return [...DEFAULT_TEMPLATES]
    }
  }

  function saveTemplates(list) {
    localStorage.setItem(TEMPLATE_KEY, JSON.stringify(list))
  }

  function renderTemplates() {
    el.tplList.innerHTML = ''
    const list = templates()
    if (list.length === 0) {
      el.tplList.innerHTML = '<div class="suggest-empty">还没有模板，下面加一条。</div>'
      return
    }
    for (const [index, text] of list.entries()) {
      const row = document.createElement('div')
      row.className = 'model-item'
      const label = document.createElement('span')
      label.className = 'm-name'
      label.textContent = text
      label.style.cursor = 'pointer'
      label.addEventListener('click', () => {
        el.input.value = text
        el.input.focus()
        el.input.style.height = 'auto'
        el.input.style.height = `${Math.min(el.input.scrollHeight, 140)}px`
        syncSendButton()
        el.tplSheet.hidden = true
      })
      row.appendChild(label)
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'm-del'
      remove.textContent = '删除'
      remove.addEventListener('click', () => {
        const next = templates().filter((_, position) => position !== index)
        saveTemplates(next)
        renderTemplates()
      })
      row.appendChild(remove)
      el.tplList.appendChild(row)
    }
  }

  function addTemplate() {
    const text = el.tplInput.value.trim()
    if (text === '') return
    const list = templates()
    if (!list.includes(text)) list.push(text)
    saveTemplates(list)
    el.tplInput.value = ''
    renderTemplates()
  }

  function openTplSheet() {
    if (state.sessionId === null) return
    renderTemplates()
    el.tplSheet.hidden = false
  }
  /** Model picker: mirrors the desktop composer's model menu. */
  let modelState = { groups: [], current: null }

  /** Phone-width label: drop the noisy vendor prefix so the chip fits. */
  function shortModelName(name) {
    const text = String(name ?? '')
      .replace(/^DeepSeek[- ]?/i, '')
      .replace(/-Flash$/, ' Flash')
    return text.length > 12 ? `${text.slice(0, 12)}…` : text
  }

  function modelLabel(model, effort) {
    if (model === null) return '模型'
    const effortText = effort === null || effort === undefined ? '' : ` · ${effort}`
    return `${shortModelName(model.name)}${effortText}`
  }

  function findModel(provider, modelId) {
    for (const group of modelState.groups) {
      const found = (group.models || []).find((entry) => entry.id === modelId && (provider === undefined || group.id === provider))
      if (found !== undefined) return found
    }
    return null
  }

  function effortName(model, effortId) {
    if (model === null || effortId === undefined || effortId === null) return effortId
    const found = (model.reasoning?.efforts || []).find((entry) => entry.id === effortId)
    return found === undefined ? effortId : (found.name || effortId)
  }

  function syncModelChip() {
    const pending = state.pendingModel
    const source = pending === null ? modelState.current : pending
    const model = source === null ? null : findModel(source.provider, source.model)
    const name = model === null ? source?.model : model.name
    const effort = effortName(model, source?.reasoningEffort)
    const suffix = pending === null ? '' : '（下一条）'
    el.modelChip.textContent = `${modelLabel(name === undefined ? null : { name }, effort)}${suffix}`
  }

  async function loadModels(fresh = false) {
    if (!state.sessionId) return
    try {
      const suffix = fresh ? '&fresh=1' : ''
      const body = await api(`/session/models?sessionId=${encodeURIComponent(state.sessionId)}${suffix}`)
      modelState.groups = Array.isArray(body.groups) ? body.groups : []
      modelState.current = body.current ?? null
      syncModelChip()
    } catch {
      el.modelChip.textContent = '模型'
    }
  }

  function renderModelList() {
    el.modelTitle.textContent = '选择模型'
    el.modelList.innerHTML = ''
    const current = modelState.current
    for (const group of modelState.groups) {
      const head = document.createElement('div')
      head.className = 'model-group'
      head.textContent = group.name || group.id
      el.modelList.appendChild(head)
      for (const model of group.models || []) {
        const button = document.createElement('button')
        button.type = 'button'
        const isCurrent = current !== null && current.provider === group.id && current.model === model.id
        button.className = `model-item${isCurrent ? ' current' : ''}`
        button.innerHTML = '<span class="m-name"></span><span class="m-tag"></span>'
        button.querySelector('.m-name').textContent = model.name || model.id
        const effort = model.reasoning?.defaultEffort
        button.querySelector('.m-tag').textContent = isCurrent ? String(effortName(model, current.reasoningEffort) ?? '') : String(effortName(model, effort) ?? '')
        button.addEventListener('click', () => {
          if (model.reasoning && Array.isArray(model.reasoning.efforts) && model.reasoning.efforts.length > 0) {
            renderEffortList(group.id, model)
          } else {
            void applyModel(group.id, model.id, undefined)
          }
        })
        el.modelList.appendChild(button)
      }
    }
  }

  function renderEffortList(provider, model) {
    el.modelTitle.textContent = `${model.name} · 推理强度`
    el.modelList.innerHTML = ''
    const back = document.createElement('button')
    back.type = 'button'
    back.className = 'model-item'
    back.innerHTML = '<span class="m-name">‹ 返回模型列表</span>'
    back.addEventListener('click', renderModelList)
    el.modelList.appendChild(back)
    for (const effort of model.reasoning.efforts) {
      const button = document.createElement('button')
      button.type = 'button'
      const isCurrent = modelState.current !== null && modelState.current.provider === provider
        && modelState.current.model === model.id && modelState.current.reasoningEffort === effort.id
      button.className = `model-item${isCurrent ? ' current' : ''}`
      button.innerHTML = '<span class="m-name"></span><span class="m-tag"></span>'
      button.querySelector('.m-name').textContent = effort.name || effort.id
      button.querySelector('.m-tag').textContent = effort.description ?? ''
      button.addEventListener('click', () => { void applyModel(provider, model.id, effort.id) })
      el.modelList.appendChild(button)
    }
  }

  async function applyModel(provider, model, reasoningEffort) {
    try {
      const body = await api('/session/select-model', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.sessionId, provider, model, reasoningEffort }),
      })
      const selection = { provider, model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) }
      if (body.applied === false) {
        // This host cannot change a running session's model; carry the choice on
        // the next message instead of pretending the session now uses it.
        state.pendingModel = selection
        syncModelChip()
      } else {
        modelState.current = selection
        state.pendingModel = null
        syncModelChip()
      }
      closeModelSheet()
    } catch (error) {
      el.modelTitle.textContent = `切换失败：${error.message}`
    }
  }

  function openModelSheet() {
    if (state.sessionId === null) return
    if (modelState.groups.length === 0) void loadModels().then(() => renderModelList())
    else renderModelList()
    el.modelSheet.hidden = false
  }

  function closeModelSheet() {
    el.modelSheet.hidden = true
  }
  function shortCwd(cwd) {
    if (typeof cwd !== 'string' || cwd === '') return '未分组'
    const parts = cwd.split(/[\\/]/).filter(Boolean)
    return parts[parts.length - 1] || cwd
  }

  /* ── 未读：记住每个会话上次打开时的时间戳 ───────────────────── */
  function seenKey(id) { return `dshm.seen.${id}` }
  function markSeen(id, at) {
    try { localStorage.setItem(seenKey(id), String(at ?? Date.now())) } catch { /* 忽略 */ }
  }
  function isUnread(s) {
    if (s.running) return false
    let seen = 0
    try { seen = Number(localStorage.getItem(seenKey(s.sessionId)) ?? 0) } catch { seen = 0 }
    return seen > 0 && typeof s.updatedAt === 'number' && s.updatedAt > seen + 1000
  }

  /** 代码块加复制按钮；图片点击放大。渲染后统一挂一次，避免改渲染模板。 */
  function decorateMessages() {
    for (const pre of el.messages.querySelectorAll('pre')) {
      if (pre.querySelector('.code-copy') !== null) continue
      pre.style.position = 'relative'
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'code-copy'
      button.setAttribute('aria-label', '复制代码')
      button.innerHTML = "<svg viewBox=\"0 0 16 16\" width=\"14\" height=\"14\" aria-hidden=\"true\"><rect x=\"5.5\" y=\"5.5\" width=\"8\" height=\"8\" rx=\"1.6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\"/><path d=\"M10.5 3.4A1.9 1.9 0 0 0 8.9 2.5H4.1A1.6 1.6 0 0 0 2.5 4.1v4.8c0 .7.4 1.3 1 1.6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\"/></svg>"
      button.addEventListener('click', () => {
        const text = pre.querySelector('code')?.innerText ?? pre.innerText
        const done = () => {
          button.innerHTML = "<svg viewBox=\"0 0 16 16\" width=\"14\" height=\"14\" aria-hidden=\"true\"><path d=\"M3.2 8.6l3 3 6.6-7\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>"
          button.classList.add('done')
          setTimeout(() => {
            button.innerHTML = "<svg viewBox=\"0 0 16 16\" width=\"14\" height=\"14\" aria-hidden=\"true\"><rect x=\"5.5\" y=\"5.5\" width=\"8\" height=\"8\" rx=\"1.6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\"/><path d=\"M10.5 3.4A1.9 1.9 0 0 0 8.9 2.5H4.1A1.6 1.6 0 0 0 2.5 4.1v4.8c0 .7.4 1.3 1 1.6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\"/></svg>"
            button.classList.remove('done')
          }, 1200)
        }
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(fallback)
        else fallback()
        function fallback() {
          const area = document.createElement('textarea')
          area.value = text
          area.style.position = 'fixed'
          area.style.opacity = '0'
          document.body.appendChild(area)
          area.select()
          try { document.execCommand('copy'); done() } catch { /* 忽略 */ }
          area.remove()
        }
      })
      pre.appendChild(button)
    }
    for (const img of el.messages.querySelectorAll('img')) {
      if (img.dataset.zoom === '1') continue
      img.dataset.zoom = '1'
      img.style.cursor = 'zoom-in'
      img.addEventListener('click', () => {
        if (el.lightbox === null || el.lightboxImg === null) return
        el.lightboxImg.src = img.src
        el.lightbox.hidden = false
      })
    }
  }
  /* ── 重命名：点标题（对话页）或长按会话行（列表页）─────────── */
  let renamingId = null
  function openRename(sessionId, title) {
    if (!sessionId) return
    renamingId = sessionId
    el.renameInput.value = title || ''
    el.renameSheet.hidden = false
    setTimeout(() => el.renameInput.focus(), 50)
  }
  async function saveRename() {
    const title = el.renameInput.value.trim()
    if (!renamingId || title === '') { el.renameSheet.hidden = true; return }
    const target = renamingId
    el.renameSheet.hidden = true
    try {
      await api('/session/rename', { method: 'POST', body: JSON.stringify({ sessionId: target, title }) })
      if (state.sessionId === target) {
        state.title = title
        el.title.textContent = title
      }
      await loadList()
    } catch (error) {
      el.hint.textContent = `改名失败：${error.message}`
    }
  }
  /* 新建会话：落在最近用过的工作区；手机上没有目录选择器，先按最近的来。 */
  async function createSession() {
    const cwd = state.sessions.find((s) => typeof s.cwd === 'string' && s.cwd !== '')?.cwd
    el.newSession.disabled = true
    try {
      const body = await api('/session/new', { method: 'POST', body: JSON.stringify(cwd ? { cwd } : {}) })
      await loadList()
      if (typeof body.sessionId === 'string') await openSession(body.sessionId, '新会话')
    } catch (error) {
      el.hint.textContent = `新建失败：${error.message}`
    } finally {
      el.newSession.disabled = false
    }
  }
  function sessionRow(s) {
    const li = document.createElement('li')
    li.dataset.id = s.sessionId
    // 预览会把 markdown 表格/标题的符号带进来，先洗一遍再截断。
    const rawPreview = s.lastMessage?.text ?? ''
    const preview = rawPreview
      ? rawPreview
          .replace(/\|/g, ' ')
          .replace(/-{2,}/g, ' ')
          .replace(/[#*`>\\[\\]]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60)
      : ''
    li.innerHTML = `
      <div class="s-title">${escapeHtml(s.title || '未命名会话')}${isUnread(s) ? '<span class="s-unread"></span>' : ''}</div>
      <div class="s-meta">
        ${s.running ? '<span class="dot"></span><span>运行中</span>' : ''}
        <span>${withAgo(relative(s.updatedAt))}</span>
      </div>
      ${preview ? `<div class="s-preview">${escapeHtml(preview)}</div>` : ''}`
    // 只保留点击进入：长按手势在部分手机上会吞掉点击，导致「会话打不开」
    li.addEventListener('click', () => { void openSession(s.sessionId, s.title) })
    return li
  }

  /** Group by workspace the way the desktop sidebar does; newest workspace open. */
  function renderSessionRows(items) {
    state.sessions = Array.isArray(items) ? items : []
    el.sessions.innerHTML = ''
    const query = String(state.search ?? '').trim().toLowerCase()
    const visible = query === ''
      ? items
      : items.filter((s) => `${s.title ?? ''} ${s.lastMessage?.text ?? ''}`.toLowerCase().includes(query))
    if (visible.length === 0) {
      const empty = document.createElement('li')
      empty.className = 'hint'
      empty.textContent = query === '' ? '没有会话' : `没有匹配「${state.search}」的会话`
      el.sessions.appendChild(empty)
      return
    }
    const groups = new Map()
    for (const s of visible) {
      const key = typeof s.cwd === 'string' && s.cwd !== '' ? s.cwd : '未分组'
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(s)
    }
    const ordered = [...groups.entries()].sort((a, b) =>
      Math.max(...b[1].map((s) => s.updatedAt || 0)) - Math.max(...a[1].map((s) => s.updatedAt || 0)))
    ordered.forEach(([cwd, list], index) => {
      const section = document.createElement('section')
      section.className = index === 0 ? 'group' : 'group collapsed'
      const head = document.createElement('button')
      head.type = 'button'
      head.className = 'group-head'
      head.innerHTML = `
        <span class="g-left">
          <svg class="g-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.2h9a1.5 1.5 0 0 1 1.5 1.5v7.8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>
          <span class="g-name">${escapeHtml(shortCwd(cwd))}</span>
        </span>
        <span class="g-count">${list.length}</span>`
      head.addEventListener('click', () => section.classList.toggle('collapsed'))
      section.appendChild(head)
      const body = document.createElement('div')
      body.className = 'group-body'
      for (const s of list) body.appendChild(sessionRow(s))
      section.appendChild(body)
      el.sessions.appendChild(section)
    })
  }

  /** Cached rows let the list paint instantly while the host rebuilds previews. */
  function readListCache() {
    try {
      const raw = localStorage.getItem(LIST_CACHE)
      if (raw === null) return null
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  function writeListCache(items) {
    try {
      localStorage.setItem(LIST_CACHE, JSON.stringify(items))
    } catch {
      /* quota is not worth failing the list for */
    }
  }

  /** Placeholder rows so a cold first load looks alive instead of frozen. */
  function showSkeleton() {
    el.sessions.innerHTML = ''
    for (let index = 0; index < 6; index += 1) {
      const li = document.createElement('li')
      li.className = 'sk'
      li.innerHTML = '<div class="sk-bar w1"></div><div class="sk-bar w2"></div><div class="sk-bar w3"></div>'
      el.sessions.appendChild(li)
    }
  }

  async function loadList(quiet = false) {
    if (!quiet) el.hint.textContent = '加载中…'
    if (!state.archivedView) {
      const cached = readListCache()
      if (cached !== null && cached.length > 0) {
        renderSessionRows(cached)
        el.hint.textContent = ''
      } else {
        showSkeleton()
      }
    } else {
      el.sessions.innerHTML = ''
    }
    try {
      if (state.archivedView) {
        showSkeleton()
        const archived = await loadArchive()
        el.sessions.innerHTML = ''
        el.hint.textContent = archiveHint(archived.length)
        updateArchiveButton()
        for (const item of archived) {
          const li = document.createElement('li')
          li.innerHTML = `
            <div class="s-title">${escapeHtml(item.title || '未命名会话')}</div>
            <div class="s-meta"><span>${withAgo(relative(item.archivedAt))}归档</span>
              <button class="restore" data-id="${escapeHtml(item.id)}">恢复</button>
            </div>`
          li.querySelector('.restore').addEventListener('click', async (event) => {
            event.stopPropagation()
            const btn = event.currentTarget
            btn.disabled = true
            try {
              const res = await fetch('/session-archive/restore', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ sessionId: item.id }),
              })
              const body = await res.json().catch(() => ({}))
              if (body.ok === false) throw new Error(body.error || 'restore failed')
              // The archive changed; ask the host to rescan now instead of
              // serving the stale copy for another refresh cycle.
              try {
                await fetch('/m/archive?fresh=1', { headers: { accept: 'application/json' } })
              } catch {
                /* the next background refresh will catch up */
              }
              await loadList()
            } catch (error) {
              btn.disabled = false
              el.hint.textContent = `恢复失败：${error.message}`
            }
          })
          el.sessions.appendChild(li)
        }
        return
      }

      const [body, archived] = await Promise.all([api('/sessions?limit=100'), loadArchive()])
      const archivedIds = new Set(archived.map((item) => item.id))
      // Top-level sessions are `session-<uuid>`; the subagent sessions an agent
      // spawns (reviewers, QA helpers) carry a bare uuid and never appear in
      // the desktop sidebar either.
      const items = (body.items || []).filter((s) => typeof s.sessionId === 'string'
        && s.sessionId.startsWith('session-')
        && (!s.blank || s.title)
        && !archivedIds.has(s.sessionId))
      state.archivedCount = archived.length
      updateArchiveButton()
      const signature = items.map((s) => `${s.sessionId}:${s.running ? 1 : 0}:${s.updatedAt}:${s.title}`).join('|')
      const scroll = el.list.scrollTop
      const changed = signature !== state.listSignature
      state.listSignature = signature
      if (quiet && !changed) return
      renderSessionRows(items)
      writeListCache(items)
      if (quiet) el.list.scrollTop = scroll
      el.hint.textContent = items.length === 0 ? '还没有会话' : ''
    } catch (error) {
      if (error.message !== 'unauthorized') el.hint.textContent = `加载失败：${error.message}`
    }
  }

  /** 列表页每 5 秒静默拉一次，用于同步「运行中 / 已完成 / 标题」等状态。 */
  function startListPolling() {
    if (state.listTimer !== null) return
    state.listTimer = setInterval(() => {
      if (state.sessionId !== null || state.archivedView) return
      if (document.hidden) return
      void loadList(true)
    }, 5000)
  }

  function stopListPolling() {
    if (state.listTimer === null) return
    clearInterval(state.listTimer)
    state.listTimer = null
  }
  function updateArchiveButton() {
    if (!el.arch) return
    el.arch.hidden = state.archivedView || !state.archivedCount
    el.arch.textContent = `归档 ${state.archivedCount}`
  }

  /** 极简 Markdown：标题、代码块、行内代码、粗体、列表。先转义再套标签。 */
  function markdown(source) {
    const lines = escapeHtml(source).split('\n')
    let html = ''
    let inFence = false
    let inList = false
    let tableRows = []
    const closeList = () => { if (inList) { html += '</ul>'; inList = false } }
    const closeTable = () => {
      if (tableRows.length === 0) return
      const cellsOf = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
      const [head, , ...body] = tableRows
      html += '<div class="table-wrap"><table><thead><tr>'
      for (const cell of cellsOf(head)) html += `<th>${inlineMd(cell)}</th>`
      html += '</tr></thead><tbody>'
      for (const row of body) {
        html += '<tr>'
        for (const cell of cellsOf(row)) html += `<td>${inlineMd(cell)}</td>`
        html += '</tr>'
      }
      html += '</tbody></table></div>'
      tableRows = []
    }
    for (const raw of lines) {
      const line = raw
      if (/^\s*```/.test(line)) {
        closeList()
        closeTable()
        html += inFence ? '</code></pre>' : '<pre><code>'
        inFence = !inFence
        continue
      }
      if (inFence) { html += `${line}\n`; continue }
      // GitHub 风格表格：| a | b | 后面跟一行 |---|---|
      if (/^\s*\|.*\|\s*$/.test(line)) {
        closeList()
        tableRows.push(line)
        continue
      }
      if (tableRows.length > 0) closeTable()
      const heading = /^(#{1,4})\s+(.*)$/.exec(line)
      if (heading) { closeList(); html += `<h${heading[1].length}>${inlineMd(heading[2])}</h${heading[1].length}>`; continue }
      const item = /^\s*[-*]\s+(.*)$/.exec(line)
      if (item) {
        if (!inList) { html += '<ul>'; inList = true }
        html += `<li>${inlineMd(item[1])}</li>`
        continue
      }
      closeList()
      if (line.trim() === '') { html += '<div class="gap"></div>'; continue }
      html += `<p>${inlineMd(line)}</p>`
    }
    closeList()
    closeTable()
    if (inFence) html += '</code></pre>'
    return html
  }

  function inlineMd(text) {
    return text
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  }

  function toolRow(block) {
    const status = block.state === 'ok' ? '完成' : block.state === 'error' ? '失败' : block.state || '运行'
    return `<div class="tool${block.state === 'error' ? ' err' : ''}"><span>›</span><span class="name">${escapeHtml(block.name || 'tool')}</span><span>${escapeHtml(status)}</span></div>`
  }

  function clock(ts) {
    const date = new Date(ts)
    const hh = String(date.getHours()).padStart(2, '0')
    const mm = String(date.getMinutes()).padStart(2, '0')
    const sameDay = new Date().toDateString() === date.toDateString()
    if (sameDay) return `${hh}:${mm}`
    const yesterday = new Date(Date.now() - 86_400_000).toDateString() === date.toDateString()
    if (yesterday) return `昨天 ${hh}:${mm}`
    return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${hh}:${mm}`
  }

  function duration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return ''
    if (ms < 1000) return '<1 秒'
    if (ms < 60_000) return `${Math.round(ms / 1000)} 秒`
    const m = Math.floor(ms / 60_000)
    const s = Math.round((ms % 60_000) / 1000)
    return s === 0 ? `${m} 分钟` : `${m} 分 ${s} 秒`
  }

  /** 往上翻到顶时，取一页更早的消息插到前面，并保持当前阅读位置。 */

  async function loadOlderMessages() {
    if (loadingOlder || !hasMoreOlder || !state.sessionId) return
    const firstSeq = state.items.find((item) => typeof item.seq === "number")?.seq
    if (typeof firstSeq !== "number") { hasMoreOlder = false; return }

    loadingOlder = true
    const scroller = el.chat ?? el.messages
    const prevHeight = scroller.scrollHeight
    const prevTop = scroller.scrollTop
    el.messages.insertAdjacentHTML("afterbegin", '<div class="hint" id="older-loading">加载更早的消息…</div>')

    try {
      const body = await api(
        `/session/messages?sessionId=${encodeURIComponent(state.sessionId)}&beforeSeq=${firstSeq}&limit=30`,
      )
      const older = Array.isArray(body.items) ? body.items : []
      const known = new Set(state.items.map((item) => item.seq))
      const fresh = older.filter((item) => !known.has(item.seq))
      // 只有「这次没拿到任何新条目」才算到底：宿主有时只给几条，
      // 用条数判断会过早停掉（2026-12-02 的 bug）。
      if (fresh.length === 0) hasMoreOlder = false
      if (fresh.length > 0) {
        state.items = [...fresh, ...state.items]
        renderMessages(state.items)
        // 把滚动位置钉在原来那条消息上
        const delta = scroller.scrollHeight - prevHeight
        scroller.scrollTop = prevTop + delta
      } else {
        document.getElementById("older-loading")?.remove()
        if (state.items.length > 0) {
          el.messages.insertAdjacentHTML("afterbegin", '<div class="hint">没有更早的消息了</div>')
        }
      }
    } catch {
      document.getElementById("older-loading")?.remove()
      hasMoreOlder = true
    } finally {
      loadingOlder = false
      document.getElementById("older-loading")?.remove()
    }
  }

  function renderMessages(items) {
    for (const m of items) {
      if (m.role === 'user' && typeof m.time === 'number') state.lastUserAt = Math.max(state.lastUserAt, m.time)
    }
    const blocks = []
    let pendingTools = []
    const flushTools = () => {
      if (pendingTools.length === 0) return
      if (pendingTools.length < 3) {
        blocks.push({ kind: 'tools', html: pendingTools.map(toolRow).join(''), time: pendingTools[pendingTools.length - 1]?.at })
      } else {
        const names = [...new Set(pendingTools.map((b) => b.name))].slice(0, 3).join(' / ')
        blocks.push({ kind: 'tools', html: `<details class="toolgroup"><summary>${pendingTools.length} 个工具调用 · ${escapeHtml(names)}</summary>${pendingTools.map(toolRow).join('')}</details>`, time: pendingTools[pendingTools.length - 1]?.at })
      }
      pendingTools = []
    }
    for (const m of items) {
      if (m.role === 'user') {
        flushTools()
        if (m.text) blocks.push({ kind: 'user', html: `<div class="msg user"><div class="text">${escapeHtml(m.text)}</div></div>`, time: m.time })
        continue
      }
      // 宿主会把同一条回复同时放进 `text`（整段）和 `blocks`（分块）。两边都渲染就会重复一遍。
      const hasTextBlock = (m.blocks || []).some((block) => block.type === 'text' && block.text)
      if (m.text && !hasTextBlock) {
        flushTools()
        blocks.push({ kind: 'assistant', html: `<div class="msg assistant"><div class="text">${markdown(m.text)}</div></div>`, time: m.time })
      }
      for (const block of m.blocks || []) {
        if (block.type === 'tool-call') pendingTools.push({ ...block, at: m.time })
        else if (block.type === 'text' && block.text) {
          flushTools()
          blocks.push({ kind: 'assistant', html: `<div class="msg assistant"><div class="text">${markdown(block.text)}</div></div>`, time: m.time })
        }
      }
    }
    flushTools()

    // A turn runs from one user message to the next; its reply finishes at the
    // last assistant block in that span, so the duration goes there.
    let userAt = null
    let lastReply = null
    for (const block of blocks) {
      if (block.kind === 'user') {
        if (userAt !== null && lastReply !== null) lastReply.dur = lastReply.time - userAt
        userAt = block.time
        lastReply = null
      } else if (block.kind === 'assistant') {
        lastReply = block
      }
    }
    if (userAt !== null && lastReply !== null) lastReply.dur = lastReply.time - userAt

    const html = blocks.map((block) => {
      const meta = []
      if (block.time) meta.push(clock(block.time))
      if (block.dur !== undefined) meta.push(`回复用时 ${duration(block.dur)}`)
      if (meta.length === 0 || block.kind === 'tools') return block.html
      return `${block.html}<div class="meta ${block.kind}">${meta.join(' · ')}</div>`
    })

    // 首屏落到底部；之后只在「用户本来就在底部」时跟随，避免打断翻看历史。
    // 注意：消息容器本身不滚动，滚的是整个文档。
    const first = state.messagesRendered !== true
    // 真正的滚动容器是 main#view-chat（overflow-y:auto），不是 #messages。
    const scroller = el.chat ?? el.messages
    const nearBottom = first || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80
    const olderButton = hasMoreOlder
      ? '<button type="button" class="older-more" id="older-more">↑ 加载更早的消息</button>'
      : ''
    el.messages.innerHTML = olderButton + html.join('')
    document.getElementById('older-more')?.addEventListener('click', () => void loadOlderMessages())
    state.messagesRendered = true
    decorateMessages()
    if (nearBottom) {
      const toBottom = () => { scroller.scrollTop = scroller.scrollHeight }
      toBottom()
      requestAnimationFrame(toBottom)
      // 图片、代码块、字体在布局后还会继续长高，首屏多补几次直到稳定
      const delays = first ? [80, 200, 450, 900] : [120]
      for (const delay of delays) window.setTimeout(toBottom, delay)
    }
  }

  function formatElapsed(ms) {
    const total = Math.max(0, Math.floor(ms / 1000))
    const minutes = Math.floor(total / 60)
    const seconds = total % 60
    return minutes === 0 ? `${seconds} 秒` : `${minutes} 分 ${seconds} 秒`
  }

  function updateRuntime() {
    if (!state.running) return
    const elapsed = state.runStart > 0 ? Date.now() - state.runStart : 0
    el.runtime.textContent = formatElapsed(elapsed)
  }

  /* ── 屏幕常亮 ──────────────────────────────────────────────
     跑任务时申请 Wake Lock，免得手机自动熄屏把轮询冻结；
     任务结束或页面不可见时释放。手动锁屏仍然会断（Web 限制）。 */
  let wakeLock = null

  async function acquireWakeLock() {
    if (wakeLock !== null) return
    if (!('wakeLock' in navigator) || typeof navigator.wakeLock?.request !== 'function') return
    try {
      wakeLock = await navigator.wakeLock.request('screen')
      wakeLock.addEventListener('release', () => { wakeLock = null })
    } catch {
      wakeLock = null
    }
  }

  function releaseWakeLock() {
    if (wakeLock === null) return
    const lock = wakeLock
    wakeLock = null
    try { void lock.release() } catch { /* 已释放 */ }
  }

  function markRunning(running, options = {}) {
    // 不在会话页（比如刚点了返回）就不要触发完成提示音
    if (running === false && state.sessionId === null) { state.running = false; state.runSeen = false; releaseWakeLock(); return }
    if (running === state.running) return
    state.running = running
    syncSendButton()
    if (running) void acquireWakeLock()
    if (running) startPolling(1200)
    if (!running) releaseWakeLock()
    if (running) {
      if (state.runStart === 0) state.runStart = state.lastUserAt || Date.now()
      state.runSeen = true
      el.runbar.hidden = false
      updateRuntime()
    } else {
      const finished = state.runSeen === true && options.silent !== true
      state.runSeen = false
      state.runStart = 0
      el.runbar.hidden = true
      if (finished) {
        notify('done')
        // Reconcile once when a turn ends: the tail may have been rewritten.
        void loadMessages(true)
      }
    }
  }

  async function pollMonitor() {
    if (!state.sessionId) return
    // 返回列表时可能还有一次请求在飞：回来发现会话已经变了就丢掉，
    // 否则会把「切换会话」误判成「跑完了」，触发提示音（2026-12-02 的 bug）。
    const watching = state.sessionId
    try {
      const body = await api('/monitor')
      if (state.sessionId !== watching) return
      const item = (body.items || []).find((entry) => entry.sessionId === state.sessionId)
      markRunning(item !== undefined && item.running === true)
      // 隧道下 SSE 不可用，排队项只能靠这条轮询补；宿主没这个接口时静默忽略。
      if (item !== undefined && (item.running === true || state.queueItems.length > 0)) {
        api(`/session/queue?sessionId=${encodeURIComponent(state.sessionId)}`)
          .then((body) => {
            const items = Array.isArray(body.items) ? body.items : []
            if (items.length === 0 && state.queueItems.length === 0) return
            state.queueItems = items
            renderQueue()
          })
          .catch(() => {})
      }
      const card = item?.pendingCard ?? null
      if (card !== null && String(card.type || '').startsWith('question/')) renderQuestion(card)
      else if (state.question === null) renderQuestion(null)
      renderApproval(card !== null && String(card.type || '').startsWith('question/') ? null : card)
    } catch {
      /* keep the last known state; the next tick retries */
    }
  }

  /** The host hands us the pending card; without this the turn just stalls. */
  function renderApproval(card) {
    const isNew = card !== null && state.pendingCard === null
    state.pendingCard = card
    const isApproval = card !== null && String(card.type || '').startsWith('approval')
    if (!isApproval) {
      el.approval.hidden = true
      return
    }
    el.apTool.textContent = card.toolName === undefined ? '' : String(card.toolName)
    el.apBody.textContent = card.fact || card.reason || card.command || '允许这个操作吗？'
    el.approval.hidden = false
    if (isNew) notify('approval')
  }

  async function respondApproval(outcome) {
    const card = state.pendingCard
    if (card === null) return
    el.apAllow.disabled = true
    el.apDeny.disabled = true
    try {
      await api('/approval/respond', {
        method: 'POST',
        body: JSON.stringify({
          rpcId: card.rpcId,
          sessionId: card.sessionId,
          approvalId: card.approvalId,
          outcome,
        }),
      })
      renderApproval(null)
      await loadMessages()
    } catch (error) {
      el.apBody.textContent = `处理失败：${error.message}`
    } finally {
      el.apAllow.disabled = false
      el.apDeny.disabled = false
    }
  }

  function startMonitor() {
    stopMonitor()
    void pollMonitor()
    state.monitorTimer = setInterval(() => { void pollMonitor() }, 3000)
    state.runTimer = setInterval(updateRuntime, 1000)
  }

  function stopMonitor() {
    if (state.monitorTimer !== null) clearInterval(state.monitorTimer)
    if (state.runTimer !== null) clearInterval(state.runTimer)
    state.monitorTimer = null
    state.runTimer = null
    markRunning(false, { silent: true })
  }

  /**
   * 离开会话页后，后台继续盯着刚离开的那个会话：
   * 跑完了响一次提示音，然后自己停。用户回到列表也能收到提醒。
   */
  let awayWatch = null

  function stopAwayWatch() {
    if (awayWatch !== null && awayWatch.timer !== null) clearInterval(awayWatch.timer)
    awayWatch = null
  }

  /** 离场监视的判定：还在跑就记住，变了就响一次并收工。 */
  function applyAwayMonitor(running) {
    if (awayWatch === null) return "no-watch"
    if (running) { awayWatch.wasRunning = true; return "still-running" }
    if (awayWatch.wasRunning) {
      awayWatch.wasRunning = false
      notify("done")
      stopAwayWatch()
      return "chimed"
    }
    return "idle"
  }

  function startAwayWatch(sessionId) {
    stopAwayWatch()
    if (!sessionId) return
    awayWatch = { sessionId, wasRunning: true, startedAt: Date.now(), timer: null }
    awayWatch.timer = setInterval(async () => {
      if (awayWatch === null) return
      // 已经回到这个会话、或者盯太久了，就收工
      if (state.sessionId === awayWatch.sessionId) { stopAwayWatch(); return }
      if (Date.now() - awayWatch.startedAt > 30 * 60 * 1000) { stopAwayWatch(); return }
      try {
        const body = await api('/monitor')
        if (awayWatch === null) return
        const item = (body.items || []).find((entry) => entry.sessionId === awayWatch.sessionId)
        const running = item !== undefined && item.running === true
        applyAwayMonitor(running)

      } catch { /* 网络抖动忽略，下次再试 */ }
    }, 3000)
  }

  /**
   * Incremental polling: the host accepts `afterSeq` and answers with only the
   * events past that watermark (or `resyncRequired` when the gap is too wide).
   * Idle polls therefore cost a couple of KB instead of a full page of history.
   */
  /* ── 会话消息缓存 ────────────────────────────────────────────
     首屏先画上次的内容，避免「加载中…」停留太久；15 分钟过期。 */
  const CACHE_TTL_MS = 15 * 60 * 1000

  function cacheKey(sessionId) {
    return `dshm.msgs.${sessionId}`
  }

  function saveMessageCache(sessionId, items) {
    if (!sessionId || items.length === 0) return
    try {
      const slim = items.slice(-20).map((item) => ({
        id: item.id,
        role: item.role,
        seq: item.seq,
        time: item.time,
        text: typeof item.text === 'string' ? item.text.slice(0, 4000) : '',
        blocks: Array.isArray(item.blocks) ? item.blocks.filter((block) => block && block.type === 'text') : [],
      }))
      localStorage.setItem(cacheKey(sessionId), JSON.stringify({ at: Date.now(), items: slim }))
    } catch { /* 配额满了就算了 */ }
  }

  function readMessageCache(sessionId) {
    try {
      const raw = localStorage.getItem(cacheKey(sessionId))
      if (raw === null) return null
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed.at !== "number") return null
      if (Date.now() - parsed.at > CACHE_TTL_MS) return null
      return Array.isArray(parsed.items) ? parsed.items : null
    } catch { return null }
  }

  function paintCachedMessages(sessionId) {
    const cached = readMessageCache(sessionId)
    if (cached === null || cached.length === 0) {
      el.messages.innerHTML = '<div class="hint">加载中…</div>'
      return
    }
    state.items = cached
    state.lastSeq = null
    renderMessages(cached)
  }

  async function loadMessages(full = false) {
    if (!state.sessionId) return
    const incremental = !full && typeof state.lastSeq === 'number'
    const query = incremental
      ? `sessionId=${encodeURIComponent(state.sessionId)}&afterSeq=${state.lastSeq}&limit=50`
      : `sessionId=${encodeURIComponent(state.sessionId)}&limit=30`
    const body = await api(`/session/messages?${query}`)
    if (body.resyncRequired === true) {
      await loadMessages(true)
      return
    }
    const incoming = body.items || []
    if (incremental) {
      // 用 seq 去重：宿主返回的条目顺序不保证严格递增，重复的 seq 会让同一条回复出现两次。
      const known = new Set(state.items.map((item) => item.seq))
      const fresh = incoming.filter((item) => typeof item.seq === 'number' && item.seq > state.lastSeq && !known.has(item.seq))
      if (fresh.length === 0) return
      state.items = [...state.items, ...fresh].slice(-300)
    } else {
      // 全量重载也要按 seq 去重，避免宿主重复投递同一条事件。
      const bySeq = new Map()
      for (const item of incoming) {
        if (typeof item.seq === 'number') bySeq.set(item.seq, item)
        else bySeq.set(`id:${item.id}`, item)
      }
      state.items = [...bySeq.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
      // 首屏拿到的条数达到上限，说明前面可能还有；不足就是到底了
      // 不靠条数猜「到底」——宿主常少给几条（29/30），真正的判断在 loadOlderMessages 里
      hasMoreOlder = true
    }
    const maxSeq = state.items.reduce((max, item) => (typeof item.seq === 'number' && item.seq > max ? item.seq : max), state.lastSeq ?? 0)
    state.lastSeq = maxSeq
    syncPermission(state.items)
    renderMessages(state.items)
    saveMessageCache(state.sessionId, state.items)
  }

  /** The `/permission` command leaves its answer in the transcript; read it. */
  function syncPermission(items) {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]
      if (item.kind === 'command' && item.name === 'permission' && typeof item.text === 'string') {
        const match = /current preset\s+(\S+)\s*\(available:\s*([^)]+)\)/.exec(item.text)
        if (match !== null) {
          state.permission = {
            current: match[1],
            available: match[2].split(',').map((name) => name.trim()).filter((name) => name !== ''),
          }
          state.permissionAt = Date.now()
          syncPermChip()
        }
        break
      }
    }
  }

  const PERMISSION_LABELS = {
    'read-only': '只读',
    'workspace-write': '工作区内修改',
    'danger-full-access': '完全访问',
  }

  function syncPermChip() {
    const permission = state.permission
    if (permission === null) {
      el.permChip.textContent = '权限'
      return
    }
    el.permChip.textContent = PERMISSION_LABELS[permission.current] ?? permission.current
  }

  function renderPermList() {
    el.permList.innerHTML = ''
    const permission = state.permission
    if (permission === null) {
      el.permList.innerHTML = '<div class="suggest-empty">还没读到当前权限模式，先发一条消息触发一次刷新。</div>'
      return
    }
    for (const name of permission.available) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `model-item${name === permission.current ? ' current' : ''}`
      button.innerHTML = '<span class="m-name"></span><span class="m-tag"></span>'
      button.querySelector('.m-name').textContent = PERMISSION_LABELS[name] ?? name
      button.querySelector('.m-tag').textContent = name
      button.addEventListener('click', () => void applyPermission(name))
      el.permList.appendChild(button)
    }
  }

  async function applyPermission(name) {
    if (!state.sessionId) return
    try {
      await api('/session/send', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.sessionId, content: [{ type: 'text', text: `/permission ${name}` }] }),
      })
      el.permSheet.hidden = true
      // 先在本地记下，胶囊立刻更新；随后再拉一次消息以拿到宿主原话。
      state.permission = { ...(state.permission ?? { available: [] }), current: name }
      state.permissionAt = Date.now()
      syncPermChip()
      el.hint.textContent = `已切换：${PERMISSION_LABELS[name] ?? name}`
      window.setTimeout(() => loadMessages(true).catch(() => {}), 800)
    } catch (error) {
      el.hint.textContent = `切换失败：${error.message}`
    }
  }

  /**
   * 权限模式只以「命令输出」的形式存在，历史里没有这条记录时就查不到。
   * 所以用户点开面板时主动问一次宿主：发 `/permission`（无参数＝只读查询）。
   */
  async function fetchPermission() {
    if (state.sessionId === null) return
    el.permList.textContent = '正在读取当前权限…'
    try {
      await api('/session/send', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.sessionId, content: [{ type: 'text', text: '/permission' }] }),
      })
    } catch (error) {
      el.permList.textContent = `读取失败：${error.message}`
      return
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 400))
      await loadMessages(true).catch(() => {})
      if (state.permission !== null) {
        renderPermList()
        return
      }
    }
    el.permList.textContent = '没读到权限模式（会话可能在运行，稍后再试）'
  }

  function openPermSheet() {
    if (state.sessionId === null) return
    el.permSheet.hidden = false
    // 电脑上也能改权限，手机看不到那条改动，所以每次打开时按 TTL 重新问一次。
    const stale = state.permissionAt === 0 || Date.now() - state.permissionAt > 60_000
    if (state.permission === null || stale) {
      void fetchPermission()
      return
    }
    renderPermList()
  }

  /** One debounced refresh per window, no matter how many frames arrive. */
  /** 翻上去之后给一个回到最新的入口；贴底时自动隐藏。 */
  /** 滚到接近顶部就自动补一页更早的消息。 */
  function wireLoadOlder() {
    const scroller = el.chat
    if (!scroller) return
    scroller.addEventListener("scroll", () => {
      if (scroller.scrollTop > 120) return
      void loadOlderMessages()
    }, { passive: true })
  }

  function wireToBottom() {
    const button = $('to-bottom')
    if (button === null) return
    const scroller = el.chat ?? el.messages
    const sync = () => {
      const away = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 400
      button.hidden = !away
    }
    scroller.addEventListener('scroll', sync, { passive: true })
    button.addEventListener('click', () => {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
      button.hidden = true
    })
    sync()
  }
  function scheduleRefresh(delay) {
    if (state.refreshTimer !== null) return
    state.refreshTimer = setTimeout(() => {
      state.refreshTimer = null
      loadMessages().catch(() => {})
    }, delay)
  }

  function handleStreamChunk(chunk) {
    for (const line of chunk.split(/\r?\n/)) {
      if (!line.startsWith('data: ')) continue
      let payload
      try {
        payload = JSON.parse(line.slice(6))
      } catch {
        continue
      }
      const type = String(payload.type || '')
      if (type === 'question/requested') {
        renderQuestion(payload)
        notify('approval')
        continue
      }
      if (type === 'question/resolved') {
        if (state.question !== null && state.question.rpcId === payload.questionRpcId) renderQuestion(null)
        continue
      }
      if (type === 'session/queue') {
        state.queueItems = Array.isArray(payload.items) ? payload.items : []
        renderQueue()
        continue
      }
      if (type.includes('turn/start')) {
        state.runStart = state.runStart || Date.now()
        state.running = false
        markRunning(true)
      } else if (type.includes('turn/end')) {
        markRunning(false)
        state.queueItems = []
        renderQueue()
      }
      // Frames carry deltas, tool updates and projections; re-reading the
      // derived message list is cheaper than reimplementing their reducer.
      if (/assistant|message|turn|tool|prompt|projection/.test(type)) scheduleRefresh(350)
    }
  }

  /** Messages sent while a turn runs wait in the host queue; show them. */
  /** `ask_user_question` cards: the phone must be able to answer, or a turn stalls. */
  function renderQuestion(frame) {
    state.question = frame
    state.questionAnswers = {}
    if (frame === null) {
      el.question.hidden = true
      el.qBody.innerHTML = ''
      return
    }
    const questions = Array.isArray(frame.questions) ? frame.questions : []
    if (questions.length === 0) {
      el.question.hidden = true
      return
    }
    const isPlanReview = questions.some((question) => question.intent?.kind === 'plan-review')
    el.qHead.textContent = isPlanReview ? '计划待确认' : '需要你回答'
    el.qBody.innerHTML = ''
    for (const question of questions) {
      const box = document.createElement('div')
      box.className = 'q-item'
      const text = document.createElement('div')
      text.className = 'q-text'
      text.textContent = question.question || question.header || ''
      box.appendChild(text)
      const options = Array.isArray(question.options) ? question.options : []
      if (options.length > 0) {
        const row = document.createElement('div')
        row.className = 'q-options'
        for (const option of options) {
          const label = typeof option === 'string' ? option : (option.label ?? option.value ?? String(option))
          const value = typeof option === 'string' ? option : (option.value ?? option.label ?? String(option))
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'q-option'
          button.textContent = label
          button.addEventListener('click', () => {
            state.questionAnswers[question.id] = value
            for (const sibling of row.querySelectorAll('.q-option')) sibling.classList.remove('selected')
            button.classList.add('selected')
          })
          row.appendChild(button)
        }
        box.appendChild(row)
      } else {
        const input = document.createElement('input')
        input.type = 'text'
        input.className = 'q-custom'
        input.placeholder = '输入回答…'
        input.addEventListener('input', () => { state.questionAnswers[question.id] = input.value })
        box.appendChild(input)
      }
      el.qBody.appendChild(box)
    }
    el.qSubmit.textContent = isPlanReview ? '确认' : '提交'
    el.question.hidden = false
  }

  async function submitQuestion() {
    const frame = state.question
    if (frame === null) return
    const answers = (frame.questions || []).map((question) => ({
      id: question.id,
      selected: state.questionAnswers[question.id] ?? '',
    })).filter((entry) => entry.selected !== '')
    if (answers.length === 0) {
      el.qHead.textContent = '先选一个或填一句'
      return
    }
    try {
      await api('/question/respond', {
        method: 'POST',
        body: JSON.stringify({ rpcId: frame.rpcId, sessionId: frame.sessionId || state.sessionId, answer: { answers } }),
      })
      renderQuestion(null)
    } catch (error) {
      el.qHead.textContent = `提交失败：${error.message}`
    }
  }
  function renderQueue() {
    const items = state.queueItems
    if (!Array.isArray(items) || items.length === 0) {
      el.queue.hidden = true
      el.queue.innerHTML = ''
      return
    }
    el.queue.hidden = false
    el.queue.innerHTML = ''
    const head = document.createElement('div')
    head.className = 'queue-head'
    head.textContent = `排队中 ${items.length} 条（这一轮结束后发送）`
    el.queue.appendChild(head)
    for (const item of items) {
      const row = document.createElement('div')
      row.className = 'queue-item'
      const text = document.createElement('span')
      text.className = 'q-text'
      const raw = queueText(item)
      text.textContent = raw.replace(/\s+/g, ' ').slice(0, 80)
      row.appendChild(text)
      const itemId = item.id ?? item.itemId
      if (typeof itemId === 'string' && itemId !== '') {
        const edit = document.createElement('button')
        edit.type = 'button'
        edit.className = 'q-btn'
        edit.textContent = '编辑'
        edit.addEventListener('click', () => openQueueEdit(itemId, raw))
        row.appendChild(edit)
        const steer = document.createElement('button')
        steer.type = 'button'
        steer.className = 'q-btn q-now'
        steer.textContent = '立即'
        steer.addEventListener('click', () => void steerQueued(itemId))
        row.appendChild(steer)
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.className = 'q-btn q-del'
        remove.textContent = '删除'
        remove.addEventListener('click', () => void removeQueued(itemId))
        row.appendChild(remove)
      }
      el.queue.appendChild(row)
    }
  }

  /** 宿主排队项的形状：{ id, placement, message: { id, content: [{type:'text', text}] } } */
  function queueText(item) {
    const blocks = item.content ?? item.message?.content
    const fromContent = Array.isArray(blocks)
      ? (blocks.find((block) => block.type === 'text')?.text ?? '')
      : ''
    return String(item.text ?? item.preview ?? fromContent)
  }

  /** Same edit/remove the desktop queue offers, via the mobile queue route. */
  async function queueUpdate(itemId, action) {
    await api('/session/queue/update', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.sessionId, itemId, action }),
    })
  }

  function openQueueEdit(itemId, current) {
    state.editingQueueId = itemId
    el.queueEditText.value = current
    el.queueEdit.hidden = false
    window.setTimeout(() => el.queueEditText.focus(), 50)
  }

  function closeQueueEdit() {
    state.editingQueueId = null
    el.queueEdit.hidden = true
  }

  async function saveQueueEdit() {
    const itemId = state.editingQueueId
    const text = el.queueEditText.value.trim()
    if (itemId === null || text === '') return
    try {
      await queueUpdate(itemId, { kind: 'edit', content: [{ type: 'text', text }] })
      state.queueItems = state.queueItems.map((item) => ((item.id ?? item.itemId) === itemId ? { ...item, text } : item))
      renderQueue()
      closeQueueEdit()
    } catch (error) {
      el.hint.textContent = `修改失败：${error.message}`
    }
  }

  async function removeQueued(itemId) {
    try {
      await queueUpdate(itemId, { kind: 'remove' })
      state.queueItems = state.queueItems.filter((item) => (item.id ?? item.itemId) !== itemId)
      renderQueue()
    } catch (error) {
      el.hint.textContent = `删除失败：${error.message}`
    }
  }

  /** Jump the queue: the host interrupts the running turn and sends this now. */
  async function steerQueued(itemId) {
    try {
      await queueUpdate(itemId, { kind: 'steer' })
      state.queueItems = state.queueItems.filter((item) => (item.id ?? item.itemId) !== itemId)
      renderQueue()
      el.hint.textContent = '已插队发送'
    } catch (error) {
      el.hint.textContent = `插队失败：${error.message}`
    }
  }

  function closeStream() {
    if (state.streamCtl !== null) state.streamCtl.abort()
    state.streamCtl = null
    if (state.refreshTimer !== null) clearTimeout(state.refreshTimer)
    state.refreshTimer = null
  }

  /**
   * Polling is the only transport when the page is reached through a tunnel
   * (SSE is rejected there), so the cadence follows the actual need: fast
   * while a turn runs, slow when idle, paused while the tab is hidden.
   * Idle sessions cost ~1 request per 8s instead of every 2.5s.
   */
  function startPolling(interval) {
    if (state.timer !== null) clearTimeout(state.timer)
    state.pollBase = Number(interval) > 0 ? Number(interval) : 2500
    const tick = async () => {
      if (!state.sessionId) return
      if (!document.hidden) await loadMessages().catch(() => {})
      const delay = state.running ? state.pollBase : Math.max(state.pollBase, 8000)
      state.timer = setTimeout(tick, delay)
    }
    state.timer = setTimeout(tick, state.pollBase)
  }

  /** Prefer the host's SSE stream; fall back to polling when it drops. */
  async function connectStream() {
    closeStream()
    if (!state.sessionId || !state.token) return
    const controller = new AbortController()
    state.streamCtl = controller
    try {
      const response = await fetch(`${API}/session/stream?sessionId=${encodeURIComponent(state.sessionId)}`, {
        headers: { 'X-Dsh-Device-Credential': state.token, accept: 'text/event-stream' },
        signal: controller.signal,
      })
      if (!response.ok || response.body === null) throw new Error(`stream ${response.status}`)
      if (state.timer !== null) {
        clearInterval(state.timer)
        state.timer = null
      }
      state.streamFailures = 0
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let index = buffer.indexOf('\n\n')
        while (index >= 0) {
          handleStreamChunk(buffer.slice(0, index))
          buffer = buffer.slice(index + 2)
          index = buffer.indexOf('\n\n')
        }
      }
    } catch {
      if (controller.signal.aborted) return
    }
    if (state.streamCtl !== controller) return
    state.streamCtl = null
    state.streamFailures += 1
    startPolling(2500)
    // 旧通道（隧道不支持 SSE）会一直 501：连续失败 5 次就停，别每 8 秒打一次空枪。
    // 切回前台或重新进会话时会重新尝试（见 visibilitychange / openSession）。
    if (state.streamFailures >= 5) return
    const delay = Math.min(30_000, 1000 * state.streamFailures)
    setTimeout(() => {
      if (state.sessionId !== null) void connectStream()
    }, delay)
  }

  async function openSession(sessionId, title) {
    stopAwayWatch()
    if (sessionId !== state.sessionId) markSeen(state.sessionId, Date.now())
    state.sessionId = sessionId
    hasMoreOlder = true
    loadingOlder = false
    state.lastSeq = null
    state.items = []
    state.messagesRendered = false
    state.queueItems = []
    renderQuestion(null)
    renderQueue()
    renderApproval(null)
    state.title = title || ''
    state.lastUserAt = 0
    setView('chat')
    el.input.value = loadDraft(sessionId)
    syncSendButton()
    // 先用上次的缓存铺一遍，网络回来再替换：体感快很多
    paintCachedMessages(sessionId)
    try {
      await loadMessages()
    } catch (error) {
      if (state.items.length === 0) {
        el.messages.innerHTML = '<div class="hint">加载失败：' + escapeHtml(error.message) + '</div>'
      }
    }
    startPolling(2500)
    startMonitor()
    void loadModels(true)
    void connectStream()
  }

  function backToList() {
    markSeen(state.sessionId, Date.now())
    state.queueItems = []
    renderQueue()
    renderApproval(null)
    // Inside the archive view the same arrow means "leave archive".
    if (state.archivedView && state.sessionId === null) {
      leaveArchive()
      return
    }
    // 必须在 stopMonitor() 之前记：它会把 running / runSeen 清成 false
    const leavingSession = state.sessionId
    const leavingRunning = state.running === true || state.runSeen === true
    if (state.timer) clearInterval(state.timer)
    state.timer = null
    closeStream()
    stopMonitor()
    state.sessionId = null
    setView('list')
    if (leavingRunning) startAwayWatch(leavingSession)
    loadList()
  }

  /** While a turn is running the send button doubles as a stop button. */
  function syncSendButton() {
    // Like the desktop composer: stop only when there is nothing to send.
    const hasText = el.input.value.trim() !== ''
    const stopping = state.running && !hasText
    el.send.textContent = stopping ? '■' : '↑'
    el.send.setAttribute('aria-label', stopping ? '停止' : '发送')
    el.send.classList.toggle('is-stop', stopping)
  }

  async function stopTurn() {
    if (!state.sessionId) return
    el.send.disabled = true
    try {
      await api('/session/stop', { method: 'POST', body: JSON.stringify({ sessionId: state.sessionId }) })
      el.hint.textContent = '正在停止…'
      window.setTimeout(() => { if (el.hint.textContent === '正在停止…') el.hint.textContent = '' }, 4000)
    } catch (error) {
      el.hint.textContent = `停止失败：${error.message}`
    } finally {
      el.send.disabled = false
    }
  }
  /** A turn is already running: let the user pick queue vs. steer. */
  async function send() {
    const text = el.input.value.trim()
    if (!state.sessionId) return
    if (state.attachments.some((item) => item.uploading)) {
      el.hint.textContent = '图片还在上传，稍等一下'
      return
    }
    const images = state.attachments.filter((item) => typeof item.uploadId === 'string')
    if (text === '' && images.length === 0) return
    const content = []
    if (text !== '') content.push({ type: 'text', text })
    for (const item of images) {
      content.push({ type: 'image', mediaType: item.mediaType, uploadId: item.uploadId })
    }
    if (state.running) {
      state.pendingSend = { content, text }
      el.sendModeText.textContent = '排队：等这一轮结束再发；打断：立刻停下当前回合，先处理这条。'
      el.sendMode.hidden = false
      return
    }
    await flushSend(content, text, undefined)
  }

  async function flushSend(content, text, mode) {
    el.input.value = ''
    saveDraft('')
    el.input.style.height = 'auto'
    hideSuggest()
    el.send.disabled = true
    try {
      const payload = { sessionId: state.sessionId, content }
      if (mode !== undefined) payload.mode = mode
      if (state.pendingModel !== null) {
        // Host cannot retarget a live session; carry the pick on this message.
        payload.modelSelection = state.pendingModel
        state.pendingModel = null
        syncModelChip()
      }
      await api('/session/send', { method: 'POST', body: JSON.stringify(payload) })
      state.attachments = []
      renderAttachments()
      state.lastUserAt = Date.now()
      state.runStart = state.lastUserAt
      state.running = false
      markRunning(true)
      if (mode === 'queue') {
        state.queueItems = [...state.queueItems, { text, optimistic: true }]
        renderQueue()
        el.hint.textContent = '已排队，这一轮结束后发送'
      }
      await loadMessages()
    } catch (error) {
      el.input.value = text
      el.messages.insertAdjacentHTML('beforeend', `<div class="hint">发送失败：${escapeHtml(error.message)}</div>`)
    } finally {
      el.send.disabled = false
    }
  }

  function closeSendMode() {
    el.sendMode.hidden = true
    state.pendingSend = null
  }

  function base64Of(bytes) {
    let binary = ''
    const step = 0x8000
    for (let index = 0; index < bytes.length; index += step) {
      binary += String.fromCharCode.apply(null, bytes.subarray(index, index + step))
    }
    return btoa(binary)
  }

  function renderAttachments() {
    if (state.attachments.length === 0) {
      el.attachStrip.hidden = true
      el.attachStrip.innerHTML = ''
      return
    }
    el.attachStrip.hidden = false
    el.attachStrip.innerHTML = ''
    for (const item of state.attachments) {
      const box = document.createElement('div')
      box.className = `attach-item${item.uploading ? ' uploading' : ''}`
      const image = document.createElement('img')
      image.src = item.preview
      image.alt = item.name
      box.appendChild(image)
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = '×'
      remove.addEventListener('click', () => {
        state.attachments = state.attachments.filter((entry) => entry !== item)
        renderAttachments()
      })
      box.appendChild(remove)
      el.attachStrip.appendChild(box)
    }
  }

  async function uploadImage(file) {
    const item = {
      preview: URL.createObjectURL(file),
      mediaType: file.type || 'image/png',
      name: file.name || 'image',
      uploading: true,
      uploadId: null,
    }
    state.attachments.push(item)
    renderAttachments()
    try {
      const begin = await api('/upload/begin', { method: 'POST', body: JSON.stringify({ name: item.name }) })
      const bytes = new Uint8Array(await file.arrayBuffer())
      const size = Number(begin.chunkSize) > 0 ? Number(begin.chunkSize) : 256 * 1024
      let index = 0
      for (let offset = 0; offset < bytes.length; offset += size) {
        const slice = bytes.subarray(offset, Math.min(offset + size, bytes.length))
        await api('/upload/chunk', {
          method: 'POST',
          body: JSON.stringify({ uploadId: begin.uploadId, index, data: base64Of(slice) }),
        })
        index += 1
      }
      await api('/upload/finish', { method: 'POST', body: JSON.stringify({ uploadId: begin.uploadId }) })
      item.uploadId = begin.uploadId
    } catch (error) {
      state.attachments = state.attachments.filter((entry) => entry !== item)
      el.hint.textContent = `上传失败：${error.message}`
    } finally {
      item.uploading = false
      renderAttachments()
    }
  }

  /** 网关：地址里的 ?k= 就是访问令牌，存下来后用 cookie / 头访问即可。 */
  async function acceptGatewayToken() {
    const token = urlTicket()
    if (token === null && state.token === '') {
      showBlocked('需要访问令牌', '请用电脑上给的那条带 ?k= 的完整地址打开本页。')
      return
    }
    if (token !== null) {
      state.token = token
      try { localStorage.setItem(TOKEN_KEY, token) } catch { /* 隐私模式忽略 */ }
      hidePair()
    }

    // 单会话 agent（Pi / Qwen / Kimi）没有列表可看，直接进它唯一那条
    const info = await fetch(API + '/capabilities').then((res) => res.json()).catch(() => null)
    state.capabilities = info?.capabilities ?? {}
    if (state.capabilities.sessions === 'single') {
      setView('chat')
      await openSession('main', String(info?.agent?.name ?? 'agent'))
      return
    }
    await loadList()
  }













  wireToBottom()
  wireLoadOlder()
  el.title.addEventListener('click', () => {
    if (state.sessionId) openRename(state.sessionId, state.title)
  })
  el.renameSave?.addEventListener('click', () => void saveRename())
  el.renameCancel?.addEventListener('click', () => { el.renameSheet.hidden = true })
  el.renameInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); void saveRename() }
  })

  el.newSession?.addEventListener('click', () => void createSession())
  el.lightbox?.addEventListener('click', () => { el.lightbox.hidden = true })
  if (el.search !== null) {
    el.search.addEventListener('input', () => {
      state.search = el.search.value
      renderSessionRows(state.sessions)
    })
  }
  el.back.addEventListener('click', backToList)
  el.sendQueue.addEventListener('click', () => {
    const pending = state.pendingSend
    closeSendMode()
    if (pending !== null) void flushSend(pending.content, pending.text, 'queue')
  })
  el.sendSteer.addEventListener('click', () => {
    const pending = state.pendingSend
    closeSendMode()
    if (pending !== null) void flushSend(pending.content, pending.text, 'steer')
  })
  el.sendCancel.addEventListener('click', closeSendMode)
  el.attach.addEventListener('click', () => el.fileInput.click())
  el.fileInput.addEventListener('change', () => {
    const files = [...el.fileInput.files]
    el.fileInput.value = ''
    for (const file of files) void uploadImage(file)
  })
  // One missing element must not brick the page: wire listeners defensively.
  try {
  el.qSubmit.addEventListener('click', () => void submitQuestion())
  el.qDismiss.addEventListener('click', () => { el.question.hidden = true })
    el.msgCopy.addEventListener('click', () => { const text = pressedMessage ?? ''; void copyText(text); closeMsgSheet() })
  el.msgShare.addEventListener('click', () => { void shareText(pressedMessage ?? '') })
  el.msgCancel.addEventListener('click', closeMsgSheet)
  el.msgSheet.addEventListener('click', (event) => { if (event.target === el.msgSheet) closeMsgSheet() })
  el.messages.addEventListener('pointerdown', (event) => {
    const text = messageTextOf(event.target)
    if (text.trim() === '') return
    if (pressTimer !== null) window.clearTimeout(pressTimer)
    pressTimer = window.setTimeout(() => { pressTimer = null; openMsgSheet(text) }, 550)
  })
  for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'scroll']) {
    el.messages.addEventListener(type, () => {
      if (pressTimer !== null) { window.clearTimeout(pressTimer); pressTimer = null }
    }, { passive: true })
  }
  el.tplChip.addEventListener('click', openTplSheet)
  el.tplClose.addEventListener('click', () => { el.tplSheet.hidden = true })
  el.tplSheet.addEventListener('click', (event) => { if (event.target === el.tplSheet) el.tplSheet.hidden = true })
  el.tplAdd.addEventListener('click', addTemplate)
  el.tplInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addTemplate() } })
  el.permChip.addEventListener('click', openPermSheet)
  el.queueSave.addEventListener('click', () => void saveQueueEdit())
  el.queueCancel.addEventListener('click', closeQueueEdit)
  el.queueEdit.addEventListener('click', (event) => { if (event.target === el.queueEdit) closeQueueEdit() })
  el.permClose.addEventListener('click', () => { el.permSheet.hidden = true })
  el.permSheet.addEventListener('click', (event) => { if (event.target === el.permSheet) el.permSheet.hidden = true })
  el.modelChip.addEventListener('click', openModelSheet)
  el.modelClose.addEventListener('click', closeModelSheet)
  el.modelSheet.addEventListener('click', (event) => { if (event.target === el.modelSheet) closeModelSheet() })
  el.sound.addEventListener('click', toggleSound)
  syncSoundButton()
  document.addEventListener('pointerdown', unlockAudio, { once: true, capture: true })
  // 息屏/切后台回来：定时器已被暂停，水位可能落后很多，立刻补齐一次。
  document.addEventListener('visibilitychange', () => {
    // 切回前台：还在跑就重新申请屏幕常亮
    if (document.visibilityState === 'visible' && state.running) void acquireWakeLock()
    if (document.hidden) return
    document.title = 'DSH 手机版'
    if (state.sessionId === null) {
      void loadList(true)
      return
    }
    // 会话里：先补消息（afterSeq 落后太多时服务器会要求全量重同步），再补监视器与模型/权限。
    void loadMessages().catch(() => {})
    void pollMonitor().catch(() => {})
    void loadModels(true)
    if (state.permissionAt !== 0 && Date.now() - state.permissionAt > 60_000) void fetchPermission()
  })
  el.apAllow.addEventListener('click', () => { void respondApproval('allowed-once') })
  el.apDeny.addEventListener('click', () => { void respondApproval('rejected') })
  el.arch.addEventListener('click', () => {
    if (state.archivedView) leaveArchive()
    else enterArchive()
  })
  el.composer.addEventListener('submit', (event) => {
    event.preventDefault()
    const hasText = el.input.value.trim() !== ''
    if (state.running && !hasText) void stopTurn()
    else void send()
  })
  el.input.addEventListener('input', () => {
    saveDraft(el.input.value)
    el.input.style.height = 'auto'
    el.input.style.height = `${Math.min(el.input.scrollHeight, 140)}px`
    const caret = el.input.selectionStart ?? el.input.value.length
    syncSendButton()
    const trigger = detectTrigger(el.input.value, caret)
    if (trigger === null) hideSuggest()
    else void suggestFor(trigger)
  })
  el.input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideSuggest()
  })
  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      send()
    }
  })
  } catch (error) {
    console.error('DSH mobile wiring failed', error)
  }

  ;(async () => {
    if (/MicroMessenger/i.test(navigator.userAgent)) {
      const hint = document.getElementById('wxhint')
      if (hint !== null) hint.hidden = false
    }
    // Scanning matches this phone; afterwards the stored device credential is
    // the identity. An already-paired phone goes straight in even if the link
    // it happened to open carries an old (spent) ticket.
    if (state.token) {
      setView('list')
      await loadList()
      return
    }
    if (urlTicket() !== null) {
      await acceptGatewayToken()
      return
    }
    showBlocked('需要访问令牌', '请用电脑上给的那条带 ?k= 的完整地址打开本页。')
  })()
})()
