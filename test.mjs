import test from 'node:test'
import { EditHistory, split } from './public/history.mjs'
import assert from 'node:assert/strict'
import { timeline, valid } from './public/cut.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const data = {
  name: 'Fixture',
  length: 300,
  cuts: [
    [30, 90],
    [0, 30],
  ],
  size: [640, 360],
  mute: false,
}
test('timeline uses only fixed local media and consecutive frame offsets', () => {
  const t = timeline({ ...data, media: { source: '/arbitrary/file' } })
  assert.deepEqual(t.media, { source: 'source.mp4' })
  assert.deepEqual(
    t.clips.map((c) => [c.at, c.in, c.duration]),
    [
      [0, 30, 60],
      [60, 0, 30],
    ],
  )
  for (const cuts of [[], [[30, 30]], [[10, 301]], [[0.5, 1]], [[-1, 30]], [[1, '2']]])
    assert.equal(valid({ ...data, cuts }), false)
})

test('isolated library: origin, chunk order, byte ranges, conflicts and delete', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bloodshot-test-'))
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('.', import.meta.url),
    env: { BS_STORE: root, BS_PORT: '0' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  let origin
  const api = (path, method = 'GET', body, from = origin) =>
    fetch(origin + '/api/' + path, { method, body, headers: { origin: from, 'x-studio': '1' } })
  try {
    ;[{ origin }] = await once(child, 'message', { signal: AbortSignal.timeout(5000) })
    assert.equal(child.exitCode, null)
    assert.equal((await api('start', 'POST', '{}', 'https://example.org')).status, 403)
    const { key } = await (await api('start', 'POST', '{"bytes":16}')).json()
    const chunk = '0000ftyp12345678'
    assert.equal((await api(`upload/${key}?at=1`, 'PUT', chunk)).status, 409)
    assert.equal((await api(`upload/${key}?at=0`, 'PUT', chunk)).status, 200)
    const p = await (await api('finish/' + key, 'POST', JSON.stringify(data))).json()
    assert.equal(p.rev, 1)
    const part = await fetch(`${origin}/api/${p.id}/source.mp4`, {
      headers: { range: 'bytes=4-7' },
    })
    assert.equal(part.status, 206)
    assert.equal(await part.text(), 'ftyp')
    const update = () => api('edit/' + p.id, 'PUT', JSON.stringify({ ...p, mute: true }))
    const render = await api('start', 'POST', JSON.stringify({ id: p.id, rev: 1, bytes: 16 })).then(
      (r) => r.json(),
    )
    assert.equal((await api(`upload/${render.key}?at=0`, 'PUT', chunk)).status, 200)
    assert.equal((await update()).status, 200)
    assert.equal((await api(`finish/${render.key}`, 'POST', '{}')).status, 409)
    assert.equal((await update()).status, 409)
    const lib = await (await api('library')).json()
    assert.equal(lib.projects[0].rev, 2)
    assert.deepEqual(await api(`${p.id}/v1.json`).then((r) => r.json()), timeline(data))
    assert.deepEqual(
      await api(`${p.id}/v2.json`).then((r) => r.json()),
      timeline({ ...data, mute: true }),
    )
    assert.equal((await api(`${p.id}/v3.json`)).status, 404)
    assert.equal(
      (await api('remove/' + p.id, 'DELETE', JSON.stringify(lib.projects[0]))).status,
      200,
    )
    assert.equal((await api('library').then((r) => r.json())).projects.length, 0)
  } finally {
    if (child.exitCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
    rmSync(root, { recursive: true, force: true })
  }
})

test('partial team settings fail closed', async () => {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('.', import.meta.url),
    env: { BS_DOMAIN: 'studio.example.org', BS_PORT: '0' },
    timeout: 5000,
    stdio: 'ignore',
  })
  assert.equal((await once(child, 'exit'))[0], 1)
})

test('team mode requires signed identity even on the origin', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bloodshot-team-'))
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('.', import.meta.url),
    env: {
      BS_STORE: root,
      BS_PORT: '0',
      BS_TEAM: 'example',
      BS_AUD: 'test',
      BS_DOMAIN: 'studio.example.org',
      BS_OWNER: 'editor@example.org',
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  try {
    const [{ origin, port }] = await once(child, 'message', { signal: AbortSignal.timeout(5000) })
    assert.equal(origin, 'https://studio.example.org')
    const { request } = await import('node:http')
    const req = request(`http://127.0.0.1:${port}/api/library`, {
      headers: { host: 'studio.example.org' },
    })
    const response = once(req, 'response')
    req.end()
    assert.equal((await response)[0].statusCode, 403)
  } finally {
    if (child.exitCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
    rmSync(root, { recursive: true, force: true })
  }
})
test('splitting preserves the frame count and excludes both endpoints', () => {
  const cuts = [[12, 72]]
  for (const frame of [0, 12, 12.5, 72, 73]) assert.equal(split(cuts, 0, frame), false)
  assert.equal(split(cuts, 0, 37), true)
  assert.deepEqual(cuts, [
    [12, 37],
    [37, 72],
  ])
})
test('undo restores selections without rewinding server revisions', () => {
  const p = { cuts: [[1, 40]], name: 'Example', mute: false, rev: 4 }
  const h = new EditHistory(p)
  split(p.cuts, 0, 12)
  h.record(p, 1)
  p.rev++
  Object.assign(p, h.move(-1).project)
  assert.deepEqual(p.cuts, [[1, 40]])
  assert.equal(p.rev, 5)
  assert.equal(h.move(1).selected, 1)
  h.move(-1)
  h.record({ ...p, mute: true }, 0)
  assert.equal(h.canRedo, false)
})
