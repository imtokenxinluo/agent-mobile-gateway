/**
 * 网关的最小认证：URL 带 ?k=<token> 一次，之后存 localStorage，
 * 每个请求带 x-gateway-token 头。没有 token 一律 401。
 *
 * 目的：网关能被中转暴露到公网，必须先有一把锁，否则谁知道域名谁就能操作你的 agent。
 */
import crypto from 'node:crypto'

const COOKIE_NAME = 'gw_token'

/** 生成或复用启动 token。 */
export function resolveToken(argToken) {
  if (typeof argToken === 'string' && argToken.trim() !== '') return argToken.trim()
  return crypto.randomBytes(16).toString('hex')
}

/** 从请求里取 token：头 > 查询参数 > cookie。 */
export function tokenOf(req, url) {
  const header = req.headers['x-gateway-token']
  if (typeof header === 'string' && header !== '') return header
  const query = url.searchParams.get('k')
  if (typeof query === 'string' && query !== '') return query
  const cookie = req.headers.cookie ?? ''
  for (const part of cookie.split(';')) {
    const [key, value] = part.trim().split('=')
    if (key === COOKIE_NAME && value) return decodeURIComponent(value)
  }
  return ''
}

export function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a === '' || b === '') return false
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

/** 页面首次打开带 ?k= 时，记到 cookie，后续静态资源也能带着。 */
export function tokenCookie(token) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
}

export const AUTH_COOKIE = COOKIE_NAME
