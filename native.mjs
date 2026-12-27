// Optional foreground renderer. Accept browser requests from one workspace origin.
// The request is raw MP4 bytes plus validated frame ranges; never accept commands or filenames.
import { timeline, valid, frames } from './public/cut.mjs'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { tmpdir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

const win = process.platform === 'win32'
const executable =
  process.argv[2] ||
  fileURLToPath(new URL(`./upstream/bloodshot/target/project${win ? '.exe' : ''}`, import.meta.url))
if (
  !executable ||
  !isAbsolute(executable) ||
  !existsSync(executable) ||
  (win && !executable.endsWith('.exe'))
) {
  console.error('Build the pinned Bloodshot project tool or pass its absolute path. See README.md.')
  process.exit(1)
}
const allowed = process.argv[3] || 'http://127.0.0.1:17923'
if (new URL(allowed).origin !== allowed || !/^https:\/\/|^http:\/\/127\.0\.0\.1:/.test(allowed))
  throw Error('Expected one HTTPS origin or the loopback editor URL')
const key = randomBytes(24).toString('hex')
let active = false
const server = createServer({ requestTimeout: 300000 }, async (req, res) => {
  const h = req.headers
  if (h.host !== '127.0.0.1:17924' || h.origin !== allowed) return res.writeHead(403).end()
  res.setHeader('Access-Control-Allow-Origin', allowed)
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST')
  res.setHeader('Access-Control-Allow-Headers', 'content-type,x-cut,x-pair')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  res.setHeader('Cache-Control', 'no-store')
  if (req.method === 'OPTIONS') return res.writeHead(204).end()
  if (req.method === 'GET' && req.url === '/ready') return res.end(key)
  if (req.url !== '/render' || req.method !== 'POST' || h['x-pair'] !== key)
    return res.writeHead(403).end()
  if (active) return res.writeHead(409).end('Already rendering a project.')
  let p
  try {
    p = JSON.parse(h['x-cut'])
  } catch {}
  const len = Number(h['content-length'])
  if (
    !p ||
    !valid(p) ||
    frames(p) > 108000 ||
    !(len >= 12 && len <= 2 ** 31) ||
    h['content-type'] !== 'video/mp4'
  )
    return res.writeHead(400).end('Invalid input or over one hour of output.')
  let dir, job
  active = true
  res.on('close', () => {
    if (job && job.exitCode === null) job.kill()
  })
  try {
    dir = mkdtempSync(join(tmpdir(), 'bloodshot-cut-'))
    const input = join(dir, 'source.mp4'),
      edit = join(dir, 'edit.json'),
      out = join(dir, 'render.mp4')
    await pipeline(
      req,
      async function* (chunks) {
        let checked = false,
          head = Buffer.alloc(0)
        for await (const part of chunks) {
          if (checked) {
            yield part
            continue
          }
          head = Buffer.concat([head, part])
          if (head.length < 12) continue
          if (head.toString('ascii', 4, 8) !== 'ftyp') throw Error('Expected MP4')
          checked = true
          yield head
        }
        if (!checked) throw Error('Missing MP4')
      },
      createWriteStream(input, { flags: 'wx' }),
    )
    if (res.destroyed) return
    writeFileSync(edit, JSON.stringify(timeline(p)))
    async function run(args) {
      job = spawn(executable, args, {
        cwd: dir,
        shell: false,
        windowsHide: true,
        timeout: 3600000,
        stdio: ['ignore', 'ignore', 'inherit'],
      })
      await new Promise((ok, fail) => {
        job.once('error', fail)
        job.once('close', (code) => (code === 0 ? ok() : fail(Error('Bloodshot exited ' + code))))
      })
    }
    // Bloodshot owns the project format. Let the installed build check every edit.
    try {
      await run(['validate', edit])
    } catch (error) {
      console.error(error.message)
      return res
        .writeHead(422)
        .end(
          'Bloodshot could not validate this timeline. Check the source and the project tool version.',
        )
    }
    if (res.destroyed) return
    const args = ['render', edit, '-o', out]
    if (process.platform === 'darwin')
      args.push('--engine', 'metal', '--codec', 'h264_videotoolbox')
    console.log(`Rendering ${frames(p)} frames in Bloodshot…`)
    await run(args)
    res.writeHead(200, { 'Content-Length': statSync(out).size, 'Content-Type': 'video/mp4' })
    await pipeline(createReadStream(out), res)
    console.log('Render complete.')
  } catch (e) {
    console.error(e.message)
    if (!res.headersSent)
      res.writeHead(500).end('Native render failed. Check the companion window.')
    else res.destroy()
  } finally {
    active = false
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  }
})
server.listen(17924, '127.0.0.1', () =>
  console.log(`Ready for ${allowed}. Choose Native Bloodshot in Export. Ctrl+C to stop.`),
)
