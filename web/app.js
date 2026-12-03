const $ = (id) => document.getElementById(id)
const el = {
  messages: $('messages'),
  hint: $('hint'),
  form: $('form'),
  input: $('input'),
  send: $('send'),
  status: $('status'),
  model: $('model'),
  modelSheet: $('model-sheet'),
  modelList: $('model-list'),
  new: $('new'),
}

let running = false
let assistantNode = null
let assistantText = ''
const toolNodes = new Map()

function atBottom() {
  return el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < 90
}

function toBottom() {
  el.messages.scrollTop = el.messages.scrollHeight
}

function autoGrow() {
  el.input.style.height = 'auto'
  el.input.style.height = `${Math.min(el.input.scrollHeight, 140)}px`
}

function clearMessages() {
  el.messages.innerHTML = ''
  assistantNode = null
  assistantText = ''
  toolNodes.clear()
}

function addUser(text) {
  const node = document.createElement('div')
  node.className = 'msg user'
  node.textContent = text
  const stick = atBottom()
  el.messages.appendChild(node)
  if (stick) requestAnimationFrame(toBottom)
}

function startAssistant(model) {
  if (model) el.model.textContent = model
  assistantText = ''
  const node = document.createElement('div')
  node.className = 'msg assistant pending'
  const stick = atBottom()
  el.messages.appendChild(node)
  assistantNode = node
  if (stick) requestAnimationFrame(toBottom)
}

function appendDelta(text) {
  if (assistantNode === null) startAssistant('')
  assistantNode.classList.remove('pending')
  assistantText += text
  assistantNode.textContent = assistantText
  if (atBottom()) toBottom()
}

/** bash 只显示命令本身，别把整坨 JSON 摊在手机上。 */
function prettifyArgs(args) {
  if (typeof args !== 'string' || args === '') return ''
  try {
    const parsed = JSON.parse(args)
    if (typeof parsed.command === 'string') return parsed.command
    if (typeof parsed.path === 'string') return parsed.path
    if (typeof parsed.pattern === 'string') return parsed.pattern
  } catch {
    /* 不是 JSON 就原样显示 */
  }
  return args
}

function addTool(id, name, args) {
  // 上一条助手消息是空的（模型直接调工具）：把空气泡收掉
  if (assistantNode !== null && assistantText === '') {
    assistantNode.remove()
    assistantNode = null
  }
  const node = document.createElement('div')
  node.className = 'tool'
  node.innerHTML = '<span class="dot"></span><span class="tname"></span><span class="targs"></span>'
  node.querySelector('.tname').textContent = name ?? 'tool'
  node.querySelector('.targs').textContent = prettifyArgs(args)
  const stick = atBottom()
  el.messages.appendChild(node)
  if (id) toolNodes.set(id, node)
  if (stick) requestAnimationFrame(toBottom)
}

function endTool(id, isError, ms) {
  const node = toolNodes.get(id)
  if (node === undefined) return
  node.classList.add(isError ? 'error' : 'ok')
  const dot = node.querySelector('.dot')
  if (dot) dot.textContent = isError ? '✕' : '✓'
  if (ms) node.title = `${ms}ms`
}

function renderTimeline(timeline) {
  clearMessages()
  for (const entry of timeline ?? []) {
    if (entry.kind === 'user') addUser(entry.text)
    else if (entry.kind === 'assistant') {
      startAssistant('')
      appendDelta(entry.text ?? '')
    } else if (entry.kind === 'tool') {
      addTool(entry.id, entry.name, entry.args)
      if (entry.status === 'ok' || entry.status === 'error') {
        endTool(entry.id, entry.status === 'error', entry.ms)
      }
    }
  }
  assistantNode = null
}

function syncSendButton() {
  const hasText = el.input.value.trim() !== ''
  // 适配器不支持 stop 时，运行中也不把发送键变方块
  const stopMode = running && !hasText && caps.stop === true
  el.send.classList.toggle('stop', stopMode)
  el.send.textContent = stopMode ? '■' : '↑'
  el.send.disabled = running && hasText
}

function setRunning(value) {
  running = value
  el.status.hidden = !value
  syncSendButton()
}

async function send() {
  const text = el.input.value.trim()
  if (text === '' || running) return
  el.input.value = ''
  autoGrow()
  syncSendButton()
  const response = await fetch('/api/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  }).catch(() => null)
  if (response === null || !response.ok) {
    el.hint.hidden = false
    el.hint.textContent = '发送失败，检查 pi 是否还在运行'
  }
}

async function stop() {
  await fetch('/api/stop', { method: 'POST' }).catch(() => {})
}

function handle(record) {
  switch (record.type) {
    case 'hello':
      el.hint.hidden = true
      renderTimeline(record.timeline)
      if (record.model) el.model.textContent = record.model
      setRunning(record.running === true)
      break
    case 'user':
      addUser(record.text)
      break
    case 'assistant_start':
      startAssistant(record.model)
      break
    case 'delta':
      appendDelta(record.text)
      break
    case 'tool_start':
      addTool(record.id, record.name, record.args)
      break
    case 'tool_end':
      endTool(record.id, record.isError, record.ms)
      break
    case 'status':
      setRunning(record.running === true)
      if (record.model) el.model.textContent = record.model
      break
    case 'settled':
      setRunning(false)
      assistantNode = null
      break
    case 'reset':
      clearMessages()
      setRunning(false)
      break
    default:
      break
  }
}

let source = null

function connect() {
  source = new EventSource('/api/stream')
  source.onmessage = (event) => {
    let record
    try {
      record = JSON.parse(event.data)
    } catch {
      return
    }
    handle(record)
  }
  source.onerror = () => {
    el.hint.hidden = false
    el.hint.textContent = '连接断开，正在重连…'
  }
}

async function openModels() {
  el.modelSheet.hidden = false
  el.modelList.textContent = '读取中…'
  const body = await fetch('/api/models').then((response) => response.json()).catch(() => null)
  if (body === null || body.ok !== true) {
    el.modelList.textContent = '读取失败（pi 可能还没启动）'
    return
  }
  el.modelList.textContent = ''
  for (const model of body.models) {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = `model-item${model.current ? ' current' : ''}`
    const name = document.createElement('span')
    name.textContent = model.name ?? model.id
    const meta = document.createElement('span')
    meta.className = 'meta'
    const context = model.contextWindow ? `${Math.round(model.contextWindow / 1000)}k` : ''
    meta.textContent = [model.provider, context].filter(Boolean).join(' · ')
    row.append(name, meta)
    row.addEventListener('click', async () => {
      row.disabled = true
      const reply = await fetch('/api/model', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: model.provider, modelId: model.id }),
      }).then((response) => response.json()).catch(() => null)
      row.disabled = false
      if (reply?.ok === true) {
        el.model.textContent = reply.model ?? model.id
        el.modelSheet.hidden = true
      } else {
        meta.textContent = reply?.error ?? '切换失败'
      }
    })
    el.modelList.appendChild(row)
  }
}

el.form.addEventListener('submit', (event) => {
  event.preventDefault()
  if (running && el.input.value.trim() === '') void stop()
  else void send()
})

el.input.addEventListener('input', () => {
  autoGrow()
  syncSendButton()
})

el.input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!running) void send()
  }
})

el.new.addEventListener('click', async () => {
  await fetch('/api/new', { method: 'POST' }).catch(() => {})
  clearMessages()
})

el.model.addEventListener('click', () => void openModels())
$('model-close').addEventListener('click', () => {
  el.modelSheet.hidden = true
})
el.modelSheet.addEventListener('click', (event) => {
  if (event.target === el.modelSheet) el.modelSheet.hidden = true
})

/** 适配器能力：页面不显示的，说明这个 agent 不支持。 */
let caps = { models: true, stop: true, sessions: 'single', tools: true, approvals: false, queue: false }

async function applyCapabilities() {
  const info = await fetch('/api/capabilities').then((response) => response.json()).catch(() => null)
  if (info === null) return
  caps = { ...caps, ...(info.capabilities ?? {}) }

  // 标题显示 agent 名字，一眼看出现在接的是谁
  const agentName = info.agent?.name ?? info.agent?.id ?? 'agent'
  document.title = agentName
  const titleNode = document.querySelector('.bar .title')
  if (titleNode !== null) titleNode.textContent = agentName

  // 不支持切模型 → 藏掉模型胶囊
  if (el.model !== null) el.model.hidden = caps.models !== true

  // 不支持停止 → 运行中也只显示发送键（不会变成停止）
  // 支持「新建/重置」才显示右上角按钮：多会话 agent 暂不提供新建
  if (el.new !== null) el.new.hidden = caps.sessions !== 'single'
}

const state = await fetch('/api/state').then((response) => response.json()).catch(() => null)
await applyCapabilities()
if (state?.model) el.model.textContent = state.model
syncSendButton()
connect()
