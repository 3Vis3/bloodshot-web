import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { jwtVerify, createRemoteJWKSet } from 'jose'
import { timeline, valid } from './public/cut.mjs'

const { BS_TEAM: TEAM, BS_AUD: AUD, BS_DOMAIN: DOMAIN, BS_OWNER, BS_MEMBERS } = process.env
const local = [TEAM, AUD, DOMAIN, BS_OWNER, BS_MEMBERS].every((x) => x === undefined)
const owner = local ? 'Local' : BS_OWNER?.toLowerCase().trim()
const members = new Set([
  owner,
  ...(BS_MEMBERS || '')
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
])
if (
  !local &&
  !(
    owner?.includes('@') &&
    AUD?.trim() &&
    /^[a-z0-9-]+$/.test(TEAM || '') &&
    /^[a-z0-9.-]+\.[a-z]+$/.test(DOMAIN || '')
  )
)
  throw Error('Incomplete team configuration')
const port = Number(process.env.BS_PORT ?? 17923)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port')
const issuer = `https://${TEAM}.cloudflareaccess.com`
const keys = local ? null : createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs'))
let host, origin
const root = path.resolve(process.env.BS_STORE || 'data')
fs.mkdirSync(root, { recursive: true, mode: 0o700 })
const MiB = 1024 ** 2,
  quota = 16 * 1024 * MiB
const uploads = new Map()
const idPattern = /^[a-f0-9-]{36}$/
const file = (id, part) => path.join(root, id, part)
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
function save(f, value) {
  fs.writeFileSync(f + '.tmp', JSON.stringify(value), { mode: 0o600, flush: true })
  fs.renameSync(f + '.tmp', f)
}
function list() {
  return fs
    .readdirSync(root)
    .filter((n) => idPattern.test(n) && fs.existsSync(file(n, 'project.json')))
    .map((n) => read(file(n, 'project.json')))
    .sort((a, b) => b.updated - a.updated)
}
function used() {
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .reduce((s, f) => s + (f.isFile() ? fs.statSync(path.join(f.parentPath, f.name)).size : 0), 0)
}
function expire() {
  for (const f of fs.readdirSync(root)) {
    if (!/^[a-f0-9-]{36}\.part$/.test(f)) continue
    if (Date.now() - fs.statSync(path.join(root, f)).mtimeMs > 3600000) {
      fs.unlinkSync(path.join(root, f))
      uploads.delete(f.slice(0, -5))
    }
  }
}
expire()
setInterval(expire, 600000).unref()
const assert = (ok, status = 400, msg = 'Invalid request') => {
  if (!ok) throw Object.assign(Error(msg), { status })
}
async function body(req, limit) {
  const chunks = []
  let n = 0
  for await (const b of req) {
    n += b.length
    assert(n <= limit, 413)
    chunks.push(b)
  }
  return Buffer.concat(chunks)
}
async function json(req) {
  const raw = await body(req, 32768)
  try {
    return JSON.parse(raw)
  } catch {
    assert(false)
  }
}
function media(req, res, f) {
  const size = fs.statSync(f).size
  const range = req.headers.range
  let start = 0,
    end = size - 1
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range)
    assert(m && (m[1] || m[2]), 416)
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    end = m[1] && m[2] ? Math.min(end, Number(m[2])) : end
    assert(start <= end, 416)
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  res.writeHead(range ? 206 : 200, {
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Content-Type': 'video/mp4',
  })
  if (req.method === 'HEAD') return res.end()
  const s = fs.createReadStream(f, { start, end })
  res.on('close', () => s.destroy())
  s.on('error', () => res.destroy())
  s.pipe(res)
}
const assets = new Map([
  ['/', 'public/index.html'],
  ['/style.css', 'public/style.css'],
  ['/main.mjs', 'public/main.mjs'],
  ['/cut.mjs', 'public/cut.mjs'],
  ['/history.mjs', 'public/history.mjs'],
  ['/render.mjs', 'public/render.mjs'],
  ['/media.mjs', 'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs'],
])
async function handle(req, res) {
  const h = req.headers,
    method = req.method
  const send = (v, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(v))
  }
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self' http://127.0.0.1:17924; media-src 'self' blob:; img-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
  )
  try {
    assert(h.host === host && (!h.origin || h.origin === origin), 403)
    let email = owner
    if (!local) {
      const token = h['cf-access-jwt-assertion']
      assert(token, 403)
      const result = await jwtVerify(token, keys, {
        issuer,
        audience: AUD,
        algorithms: ['RS256'],
        requiredClaims: ['email', 'exp', 'iat'],
      }).catch(() => null)
      assert(result?.payload.type === 'app' && typeof result.payload.email === 'string', 403)
      email = result.payload.email.toLowerCase()
      assert(members.has(email), 403)
    }
    const url = new URL(req.url, origin),
      route = url.pathname
    if (method === 'GET' || method === 'HEAD') {
      if (assets.has(route)) {
        const f = assets.get(route)
        const mime = f.endsWith('.mjs')
          ? 'text/javascript'
          : f.endsWith('.css')
            ? 'text/css'
            : 'text/html'
        res.writeHead(200, { 'Content-Type': mime + '; charset=UTF-8' })
        return res.end(fs.readFileSync(f))
      }
      if (route === '/api/library')
        return send({
          email,
          local,
          canDelete: email === owner,
          projects: list(),
          used: used(),
          quota,
        })
      const hit = route.match(
        /^\/api\/([a-f0-9-]{36})\/(source\.mp4|edit\.json|v[1-9]\d{0,9}\.json|[a-f0-9-]{36}\.mp4)$/,
      )
      assert(hit && fs.existsSync(file(hit[1], 'project.json')), 404)
      const p = read(file(hit[1], 'project.json'))
      if (hit[2] === 'edit.json') return send(timeline(p))
      if (hit[2].startsWith('v')) {
        const rev = Number(hit[2].slice(1, -5))
        if (rev === p.rev) return send(timeline(p))
        const archived = file(p.id, hit[2])
        assert(rev < p.rev && fs.existsSync(archived), 404, 'Revision unavailable.')
        return send(read(archived))
      }
      assert(hit[2] === 'source.mp4' || p.renders.some((r) => r.id + '.mp4' === hit[2]), 404)
      return media(req, res, file(p.id, hit[2]))
    }
    assert(h.origin === origin && h['x-studio'] === '1', 403)
    if (method === 'POST' && route === '/api/start') {
      const { id, rev, bytes } = await json(req)
      assert(
        Number.isInteger(bytes) && bytes > 8 && bytes <= 2048 * MiB,
        413,
        'Maximum file size is 2 GiB.',
      )
      if (id !== undefined)
        assert(
          idPattern.test(id) && list().some((p) => p.id === id && p.rev === rev),
          409,
          'Project changed. Reload before rendering.',
        )
      assert(uploads.size < 12, 429, 'Too many uploads. Retry later.')
      const key = randomUUID(),
        tmp = path.join(root, key + '.part')
      fs.writeFileSync(tmp, '', { mode: 0o600, flag: 'wx' })
      uploads.set(key, { id, rev, tmp, email, bytes, offset: 0 })
      return send({ key })
    }
    const key = route.split('/').pop()
    if (method === 'PUT' && route === '/api/upload/' + key) {
      const data = await body(req, 8 * MiB),
        u = uploads.get(key)
      assert(u && u.email === email, 404, 'Upload expired.')
      assert(
        +url.searchParams.get('at') === u.offset &&
          data.length &&
          u.offset + data.length <= u.bytes,
        409,
        'Upload offset mismatch.',
      )
      if (!u.offset) assert(data.toString('ascii', 4, 8) === 'ftyp', 415, 'Choose an MP4 file.')
      const disk = fs.statfsSync(root)
      assert(
        used() + data.length <= quota && disk.bavail * disk.bsize > 256 * MiB + data.length,
        507,
        'Storage limit reached.',
      )
      fs.appendFileSync(u.tmp, data)
      u.offset += data.length
      return send({ offset: u.offset })
    }
    if (method === 'POST' && route === '/api/finish/' + key) {
      const data = await json(req),
        u = uploads.get(key)
      assert(u && u.email === email && u.offset === u.bytes)
      const id = u.id || randomUUID()
      let p
      if (!u.id) {
        assert(valid(data))
        const { name, size, length, cuts, mute } = data
        p = { id, name, size, length, cuts, mute, rev: 1, renders: [], editor: email }
        fs.mkdirSync(path.join(root, id))
        fs.renameSync(u.tmp, file(id, 'source.mp4'))
      } else {
        p = read(file(id, 'project.json'))
        assert(
          p.rev === u.rev,
          409,
          'The project changed during export. Save the local copy and reload.',
        )
        const render = {
          id: randomUUID(),
          rev: u.rev,
          bytes: u.bytes,
          by: email,
          created: Date.now(),
        }
        p.renders.unshift(render)
        fs.renameSync(u.tmp, file(id, render.id + '.mp4'))
      }
      uploads.delete(key)
      p.updated = Date.now()
      save(file(id, 'project.json'), p)
      return send(p)
    }
    if (method === 'PUT' && route === '/api/edit/' + key && idPattern.test(key)) {
      const data = await json(req),
        f = file(key, 'project.json')
      assert(fs.existsSync(f), 404)
      const p = read(f)
      assert(p.rev === data.rev, 409, 'Your teammate saved changes. Reload before editing again.')
      const next = {
        ...p,
        cuts: data.cuts,
        mute: data.mute,
        name: data.name,
        rev: p.rev + 1,
        editor: email,
        updated: Date.now(),
      }
      assert(valid(next))
      save(file(key, `v${p.rev}.json`), timeline(p))
      save(f, next)
      return send(next)
    }
    if (method === 'DELETE' && route === '/api/remove/' + key && idPattern.test(key)) {
      const { rev, updated } = await json(req)
      assert(email === owner, 403)
      assert(fs.existsSync(file(key, 'project.json')), 404)
      const p = read(file(key, 'project.json'))
      assert(p.rev === rev && updated === p.updated, 409, 'Project changed. Reload first.')
      fs.rmSync(path.join(root, key), { recursive: true })
      return send({ ok: true })
    }
    assert(false, 404)
  } catch (e) {
    if (res.headersSent) return res.destroy()
    if (!e.status) console.error(e.code || e.name)
    send({ error: e.status ? e.message : 'Storage operation failed.' }, e.status || 500)
  }
}
const server = http.createServer({ requestTimeout: 120000, headersTimeout: 15000 }, handle)
server.listen(port, process.argv.includes('--container') ? '0.0.0.0' : '127.0.0.1', () => {
  host = local ? '127.0.0.1:' + server.address().port : DOMAIN
  origin = (local ? 'http://' : 'https://') + host
  console.log(`Bloodshot Web: ${origin}`)
  process.send?.({ origin, port: server.address().port })
})
