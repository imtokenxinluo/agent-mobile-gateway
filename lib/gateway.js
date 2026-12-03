/**
 * 网关：一套 HTTP 接口，背后是可替换的 agent 适配器。
 *
 * 同时暴露两套路径：
 *   - 手机页面用的简版（/api/state、/api/send、/api/stream …）
 *   - 与 DSH 手机 API 同形的版本（/api/sessions、/api/session/send …）
 * 两套都落到同一个适配器上，页面以后想换成 DSH 那套也只需改前端。
 */
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveToken, tokenOf, sameToken, tokenCookie } from './auth.js'

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'web')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload))
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length })
  res.end(body)
}

async function readJson(req, limit = 1 << 20) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body-too-large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function serveStatic(res, pathname) {
  // /v2 是「DSH 那套成熟页面」；/m 是简版
  const isV2 = pathname === '/v2' || pathname.startsWith('/v2/')
  const root = isV2 ? join(webRoot, 'v2') : webRoot
  const stripped = isV2
    ? pathname.replace(/^\/v2\/?/, '')
    : pathname === '/' || pathname === '/m' || pathname === '/m/'
      ? 'index.html'
      : pathname.replace(/^\/m\//, '').replace(/^\//, '')
  const name = stripped === '' ? 'index.html' : stripped
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    res.writeHead(404).end('not found')
    return
  }
  const ext = name.slice(name.lastIndexOf('.'))
  readFile(join(root, name))
    .then((body) => {
      res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
      res.end(body)
    })
    .catch(() => {
      res.writeHead(404).end('not found')
    })
}

/**
 * @param {object} options
 * @param {object} options.adapter 实现了 lib/adapters/README.md 里那套方法
 */
export function createGateway({ adapter, token, insecure = false }) {
  const secret = resolveToken(token)
  // 测试用：insecure 跳过鉴权（正式启动永远不传这个）
  const requireAuth = insecure !== true
  const clients = new Set()

  const broadcast = (event) => {
    const line = `data: ${JSON.stringify(event)}\n\n`
    for (const res of clients) {
      try { res.write(line) } catch { clients.delete(res) }
    }
  }

  adapter.subscribe((event) => broadcast(event))

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname

    // 只读健康检查不鉴权，方便监控；其余一律要 token
    const openPath = path === '/api/health'
    if (requireAuth && !openPath && !sameToken(tokenOf(req, url), secret)) {
      res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<h1>需要访问令牌</h1><p>请用带 <code>?k=令牌</code> 的完整地址打开。</p>')
      return
    }
    // 带着 ?k= 打开页面时，把令牌记进 cookie，后续静态资源才能加载
    if (!openPath && url.searchParams.get('k') !== null) {
      res.setHeader('set-cookie', tokenCookie(secret))
    }

    // ── 简版接口（手机页面当前用的）────────────────────────
    if (path === '/api/state') {
      const snapshot = await adapter.snapshot()
      return sendJson(res, 200, {
        running: snapshot.running,
        model: snapshot.model,
        provider: snapshot.provider,
        error: snapshot.error,
      })
    }

    if (path === '/api/messages') {
      const snapshot = await adapter.snapshot()
      return sendJson(res, 200, { timeline: snapshot.timeline })
    }

    if (path === '/api/send' && req.method === 'POST') {
      let body
      try { body = await readJson(req) } catch { return sendJson(res, 400, { ok: false, error: 'bad-json' }) }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text === '') return sendJson(res, 400, { ok: false, error: 'empty' })
      const result = await adapter.send('main', text)
      if (result.ok !== true) {
        const status = result.error === 'busy' ? 409 : 500
        return sendJson(res, status, { ok: false, error: result.error })
      }
      return sendJson(res, 200, { ok: true })
    }

    if (path === '/api/stop' && req.method === 'POST') {
      await adapter.stop('main')
      return sendJson(res, 200, { ok: true })
    }

    if (path === '/api/new' && req.method === 'POST') {
      await adapter.reset()
      return sendJson(res, 200, { ok: true })
    }

    if (path === '/api/models') {
      const result = await adapter.listModels()
      return sendJson(res, 200, { ok: true, ...result })
    }

    if (path === '/api/model' && req.method === 'POST') {
      let body
      try { body = await readJson(req) } catch { return sendJson(res, 400, { ok: false, error: 'bad-json' }) }
      const provider = typeof body.provider === 'string' ? body.provider : ''
      const modelId = typeof body.modelId === 'string' ? body.modelId : ''
      if (provider === '' || modelId === '') return sendJson(res, 400, { ok: false, error: 'need provider+modelId' })
      const result = await adapter.setModel(modelId, provider)
      return sendJson(res, result.ok === true ? 200 : 400, result)
    }

    if (path === '/api/stream' || path === '/api/session/stream') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      const snapshot = await adapter.snapshot()
      res.write(`data: ${JSON.stringify({ type: 'hello', ...snapshot })}\n\n`)
      clients.add(res)
      const ping = setInterval(() => {
        try { res.write(': ping\n\n') } catch { /* 断开由 close 处理 */ }
      }, 20_000)
      req.on('close', () => {
        clearInterval(ping)
        clients.delete(res)
      })
      return
    }

    // ── 与 DSH 手机 API 同形的接口 ─────────────────────────
    if (path === '/api/sessions') {
      const items = await adapter.listSessions()
      return sendJson(res, 200, { ok: true, items })
    }

    if (path === '/api/session/messages') {
      const sessionId = url.searchParams.get('sessionId') ?? 'main'
      // 注意：参数缺省时 Number(null) 是 0，会被误当成「seq < 0」直接查空。
      // 所以必须先用 get() 判断存在与否，再转数字。
      const readSeq = (name) => {
        const raw = url.searchParams.get(name)
        if (raw === null || !/^\d+$/.test(raw)) return undefined
        return Number(raw)
      }
      const result = await adapter.getMessages(sessionId, {
        beforeSeq: readSeq('beforeSeq'),
        afterSeq: readSeq('afterSeq'),
        limit: readSeq('limit') ?? 50,
      })
      return sendJson(res, 200, { ok: true, ...result })
    }

    if (path === '/api/session/send' && req.method === 'POST') {
      let body
      try { body = await readJson(req) } catch { return sendJson(res, 400, { ok: false, error: 'bad-json' }) }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text === '') return sendJson(res, 400, { ok: false, error: 'empty' })
      const result = await adapter.send(body.sessionId ?? 'main', text)
      return sendJson(res, result.ok === true ? 200 : 500, result)
    }

    if (path === '/api/session/stop' && req.method === 'POST') {
      let body = {}
      try { body = await readJson(req) } catch { body = {} }
      await adapter.stop(body.sessionId ?? 'main')
      return sendJson(res, 200, { ok: true })
    }

    if (path === '/api/session/models') {
      const result = await adapter.listModels()
      return sendJson(res, 200, { ok: true, ...result })
    }

    if (path === '/api/session/model' && req.method === 'POST') {
      let body
      try { body = await readJson(req) } catch { return sendJson(res, 400, { ok: false, error: 'bad-json' }) }
      const result = await adapter.setModel(String(body.modelId ?? ''), String(body.provider ?? ''))
      return sendJson(res, result.ok === true ? 200 : 400, result)
    }

    if (path === '/api/monitor') {
      const items = await adapter.listSessions()
      return sendJson(res, 200, {
        ok: true,
        items: items.map((item) => ({ sessionId: item.sessionId, running: item.running === true })),
      })
    }

    if (path === '/api/health') {
      return sendJson(res, 200, await adapter.health())
    }

    // 页面据此决定显示什么：适配器声明不支持的能力，界面就不出现
    if (path === '/api/capabilities') {
      return sendJson(res, 200, {
        ok: true,
        agent: { id: adapter.id, name: adapter.name ?? adapter.id },
        capabilities: adapter.capabilities ?? {},
      })
    }

    if (path.startsWith('/api/')) return sendJson(res, 404, { ok: false, error: 'not-found' })
    return serveStatic(res, path)
  })

  server.gatewayToken = secret
  return server
}
