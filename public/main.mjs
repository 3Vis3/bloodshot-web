import { frames, rate, valid, timeline } from './cut.mjs'
import { EditHistory, snapshot, split } from './history.mjs'
let edits, saved
const $ = (s) => document.getElementById(s)
const video = $('player')
const size = (n) =>
  n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GiB' : (n / 2 ** 20).toFixed(1) + ' MiB'
const time = (n) =>
  [Math.floor(n / 108000), Math.floor(n / 1800) % 60, Math.floor(n / 30) % 60, n % 30]
    .map((x) => String(x).padStart(2, '0'))
    .join(':')
let projects = [],
  current,
  selected = 0,
  dirty = false,
  playing = -1,
  busy = false,
  controller,
  localCopy,
  previewID = 0
function notify(text, progress) {
  $('status').hidden = false
  $('msg').textContent = text
  $('bar').hidden = progress === undefined
  $('bar').value = progress || 0
  $('cancel').hidden = !controller || controller.signal.aborted
  $('close').hidden = busy
}
function action(fn) {
  return async (...args) => {
    if (busy) return
    busy = true
    $('status').hidden = true
    $('rescue').hidden = true
    $('edit').inert = $('deliver').inert = $('list').inert = true
    try {
      await fn(...args)
    } catch (err) {
      notify(err.name === 'AbortError' ? 'Cancelled.' : err.message)
    } finally {
      controller = null
      busy = false
      $('edit').inert = $('deliver').inert = $('list').inert = false
      $('bar').hidden = $('cancel').hidden = true
      $('close').hidden = false
    }
  }
}
async function ask(title, detail) {
  const d = $('confirm')
  $('question').textContent = title
  $('detail').textContent = detail
  d.returnValue = 'cancel'
  d.showModal()
  return new Promise((resolve) => (d.onclose = () => resolve(d.returnValue === 'yes')))
}
const discard = () =>
  !dirty || ask('Discard unsaved edits?', 'Only the last saved cut will remain.')
async function api(route, method = 'GET', data, signal) {
  const res = await fetch('/api/' + route, {
    method,
    signal,
    redirect: 'error',
    headers: { 'X-Studio': '1' },
    body: data instanceof Blob ? data : JSON.stringify(data),
  })
  const v = await res
    .json()
    .catch(() => ({ error: 'Session expired or service unavailable. Reload to sign in.' }))
  if (!res.ok || v.error) throw Error(v.error || `Request failed (${res.status})`)
  return v
}
async function upload(file, data, id, rev) {
  const signal = controller.signal
  const { key } = await api('start', 'POST', { id, rev, bytes: file.size }, signal)
  for (let at = 0; at < file.size;) {
    notify('Saving to library · ' + Math.floor((100 * at) / file.size) + '%', at / file.size)
    const chunk = file.slice(at, at + 8 * 1024 ** 2)
    const x = await api(`upload/${key}?at=${at}`, 'PUT', chunk, signal)
    at = x.offset
  }
  return api('finish/' + key, 'POST', data, signal)
}
function button(label, title, fn) {
  const b = document.createElement('button')
  b.textContent = label
  b.title = title
  b.setAttribute('aria-label', title)
  b.onclick = fn
  return b
}
async function load(id = location.hash.slice(1), keepHistory = false) {
  const data = await api('library')
  projects = data.projects
  $('who').textContent = data.email
  $('disk').value = data.used / data.quota
  $('usage').textContent = `${size(data.used)} of ${size(data.quota)}`
  $('remove').hidden = !data.canDelete
  $('logout').hidden = data.local
  $('location').textContent = data.local
    ? 'Your files stay on this computer.'
    : 'Everyone in this workspace can access the files you upload.'
  $('command').textContent =
    `npm run renderer -- ${/Win/.test(navigator.platform) ? 'C:\\bloodshot\\target\\project.exe' : '/path/to/bloodshot/target/project'} ${location.origin}`
  $('list').replaceChildren()
  for (const p of projects) {
    const b = button(
      p.name,
      p.name,
      action(async () => {
        if (await discard()) openProject(p)
      }),
    )
    const meta = document.createElement('small')
    meta.textContent = `${time(frames(p))} · v${p.rev}`
    b.append(meta)
    b.dataset.id = p.id
    $('list').append(b)
  }
  openProject(projects.find((p) => p.id === id) || projects[0], keepHistory)
}
function openProject(p, keepHistory = false) {
  stop()
  const keep = keepHistory && p && current?.id === p.id && snapshot(p) === snapshot(current)
  if (!keep) selected = 0
  dirty = false
  if (!keep) previewID++
  current = p ? structuredClone(p) : null
  $('edit').hidden = $('deliver').hidden = !p
  $('empty').hidden = !!p
  for (const b of $('list').children) b.setAttribute('aria-current', String(b.dataset.id === p?.id))
  history.replaceState(null, '', p ? '#' + p.id : '/')
  if (!p) {
    video.removeAttribute('src')
    video.load()
    return
  }
  if (!keep) edits = new EditHistory(p)
  saved = snapshot(p)
  $('name').value = p.name
  $('mute').checked = video.muted = p.mute
  $('rev').textContent = `v${p.rev}`
  $('rev').title = 'Last edit: ' + p.editor
  $('source').href = `/api/${p.id}/source.mp4`
  $('timeline').href = `/api/${p.id}/edit.json`
  $('seek').max = p.length - 1
  $('dimensions').textContent = `${p.size.join(' × ')} · ${rate} fps timeline`
  $('versions').textContent = p.renders.length ? '' : 'No renders yet.'
  for (const r of p.renders) {
    const a = document.createElement('a')
    a.href = `/api/${p.id}/${r.id}.mp4`
    a.download = `${p.name}-v${r.rev}.mp4`
    a.textContent = `v${r.rev} · ${size(r.bytes)} ↓`
    const info = document.createElement('small')
    info.textContent = new Date(r.created).toLocaleString()
    a.title = r.by
    a.append(info)
    const row = document.createElement('div')
    row.className = 'row'
    const preview = button('Watch', `Watch version ${r.rev}`, () => {
      stop()
      $('reviewTitle').textContent = `${p.name} · v${r.rev}`
      $('exportPlayer').src = a.href
      $('review').showModal()
      $('exportPlayer')
        .play()
        .catch(() => {})
    })
    row.append(a, preview)
    const restore = button(
      'Restore',
      `Restore cuts and audio from v${r.rev}`,
      action(async () => {
        applyTimeline(await api(`${p.id}/v${r.rev}.json`))
        notify(`Loaded v${r.rev}. Undo to go back, or save to keep these cuts.`)
      }),
    )
    row.append(restore)
    $('versions').append(row)
  }
  update(false)
  if (keep) return
  const strip = $('strip')
  strip.getContext('2d').clearRect(0, 0, strip.width, strip.height)
  video.onloadedmetadata = () => {
    video.currentTime = p.cuts[0][0] / rate
    drawStrip(video.src, previewID)
  }
  video.src = $('source').href
}
$('back').onclick = () => $('review').close()
$('review').onclose = () => {
  $('exportPlayer').removeAttribute('src')
  $('exportPlayer').load()
}
async function drawStrip(src, id) {
  const v = document.createElement('video'),
    c = $('strip')
  v.muted = true
  v.src = src
  try {
    await new Promise((r, j) => {
      v.onloadeddata = r
      v.onerror = j
    })
    for (let i = 0; i < 10 && id === previewID; i++) {
      const t = (v.duration * (i + 0.5)) / 10
      await new Promise((r, j) => {
        v.onseeked = r
        v.onerror = j
        v.currentTime = t
      })
      if (id === previewID) c.getContext('2d').drawImage(v, i * 96, 0, 96, 54)
    }
  } catch {
  } finally {
    v.removeAttribute('src')
    v.load()
  }
}
function updateControls() {
  dirty = snapshot(current) !== saved
  $('undo').disabled = !edits.canUndo
  $('redo').disabled = !edits.canRedo
  $('save').disabled = !dirty
  $('save').textContent = dirty ? 'Save' : 'Saved'
  $('timeline').hidden = dirty
}
function update(change = true) {
  if (change) edits.record(current, selected)
  edits.select(selected)
  updateControls()
  const p = current,
    [a, b] = p.cuts[selected]
  $('duration').textContent = time(frames(p)) + ' · 30 fps'
  $('selection').style.left = (100 * a) / p.length + '%'
  $('selection').style.width = (100 * (b - a)) / p.length + '%'
  $('cuts').replaceChildren()
  $('sequence').replaceChildren()
  p.cuts.forEach(([start, end], i) => {
    const row = document.createElement('div')
    row.className = 'cut' + (i === selected ? ' active' : '')
    const select = button(
      `${i + 1}    ${time(start)} → ${time(end)}`,
      `Select cut ${i + 1}`,
      () => {
        stop()
        selected = i
        video.currentTime = start / rate
        update(false)
      },
    )
    const block = button(String(i + 1), `Jump to cut ${i + 1}`, select.onclick)
    block.style.flex = `${end - start} 1 0`
    block.setAttribute('aria-pressed', String(i === selected))
    $('sequence').append(block)
    const duration = document.createElement('span')
    duration.textContent = ((end - start) / rate).toFixed(2) + 's'
    row.append(select, duration)
    for (const [k, icon] of [
      [-1, '↑'],
      [1, '↓'],
      [0, '×'],
    ]) {
      const b = button(
        icon,
        k ? `Move cut ${i + 1} ${k < 0 ? 'up' : 'down'}` : `Remove cut ${i + 1}`,
        () => {
          stop()
          const [c] = p.cuts.splice(i, 1)
          if (k) p.cuts.splice(i + k, 0, c)
          selected = Math.min(i + k, p.cuts.length - 1)
          update()
        },
      )
      b.disabled = k ? i + k < 0 || i + k >= p.cuts.length : p.cuts.length === 1
      row.append(b)
    }
    $('cuts').append(row)
  })
}
function stop() {
  playing = -1
  video.pause()
  $('play').textContent = 'Play cut'
}
function at() {
  return Math.min(current.length - 1, Math.round(video.currentTime * rate))
}
function advance() {
  if (playing < 0) return
  if (++playing >= current.cuts.length) return stop()
  selected = playing
  update(false)
  video.currentTime = current.cuts[playing][0] / rate
  video.play().catch(() => stop())
}
function tick() {
  if (current) {
    $('clock').textContent = time(at())
    $('seek').value = at()
    if (playing >= 0 && !video.paused && video.currentTime * rate >= current.cuts[playing][1])
      advance()
  }
  requestAnimationFrame(tick)
}
tick()
video.onended = advance
video.onerror = () => {
  if (current)
    notify(
      'Source unavailable. Reload to renew sign-in or check that your browser supports the MP4.',
    )
}
$('play').onclick = () => {
  if (playing >= 0) return stop()
  playing = -1
  selected = 0
  update(false)
  video.currentTime = current.cuts[0][0] / rate
  playing = 0
  $('play').textContent = 'Stop'
  video.play().catch(() => stop())
}
$('seek').oninput = (e) => {
  stop()
  video.currentTime = +e.target.value / rate
}
$('in').onclick = () => {
  stop()
  const c = current.cuts[selected]
  if (at() >= c[1]) return notify('Choose a start before the out point.')
  c[0] = at()
  update()
}
$('out').onclick = () => {
  stop()
  const c = current.cuts[selected]
  if (at() <= c[0]) return notify('Choose an end after the in point.')
  c[1] = at() === current.length - 1 ? current.length : at()
  update()
}
$('insert').onclick = () => {
  stop()
  if (current.cuts.length >= 256) return notify('Maximum 256 cuts.')
  current.cuts.splice(++selected, 0, [at(), current.length])
  update()
}
$('name').oninput = () => {
  current.name = $('name').value
  updateControls()
}
$('name').onchange = () => {
  edits.record(current, selected)
  updateControls()
}
$('mute').onchange = () => {
  current.mute = video.muted = $('mute').checked
  update()
}
function restore(step) {
  const entry = edits.move(step)
  if (!entry) return
  stop()
  Object.assign(current, entry.project)
  selected = entry.selected
  $('name').value = current.name
  $('mute').checked = video.muted = current.mute
  video.currentTime = current.cuts[selected][0] / rate
  update(false)
}
$('undo').onclick = () => restore(-1)
$('redo').onclick = () => restore(1)
$('split').onclick = () => {
  stop()
  if (current.cuts.length >= 256) return notify('Maximum 256 cuts.')
  if (!split(current.cuts, selected, at()))
    return notify('Move the playhead inside the selected cut.')
  selected++
  update()
}
$('duplicate').onclick = () => {
  stop()
  if (current.cuts.length >= 256) return notify('Maximum 256 cuts.')
  const copy = [...current.cuts[selected]]
  current.cuts.splice(++selected, 0, copy)
  video.currentTime = copy[0] / rate
  update()
}
function step(n) {
  stop()
  video.currentTime = Math.min(current.length - 1, Math.max(0, at() + n)) / rate
}
$('prev').onclick = () => step(-1)
$('next').onclick = () => step(1)
document.addEventListener('keydown', (e) => {
  if (
    !current ||
    busy ||
    e.altKey ||
    document.querySelector('dialog[open]') ||
    e.target.matches('input:not([type=range]),select,textarea,video,[contenteditable]')
  )
    return
  const key = e.key.toLowerCase()
  const id =
    e.ctrlKey || e.metaKey
      ? { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', d: 'duplicate' }[key]
      : { s: 'split', i: 'in', o: 'out', arrowleft: 'prev', arrowright: 'next' }[key]
  if (!id) return
  e.preventDefault()
  if (!e.repeat || id === 'prev' || id === 'next') $(id).click()
})
async function save() {
  if (!valid(current)) throw Error('Check the project name and cut lengths (maximum 6 hours).')
  if (dirty) {
    const { id, rev, cuts, mute, name } = current
    await api('edit/' + id, 'PUT', { rev, cuts, mute, name })
    dirty = false
    await load(id, true)
  }
}
$('save').onclick = action(save)
$('refresh').onclick = action(async () => {
  if (await discard()) await load()
})
$('add').onclick = $('choose').onclick = () => {
  if (!busy) $('file').click()
}
const create = action(async (file) => {
  if (!file || !(await discard())) return
  if (file.size > 2 ** 31 || !file.name.toLowerCase().endsWith('.mp4'))
    throw Error('Choose an MP4 up to 2 GiB.')
  const v = document.createElement('video')
  v.preload = 'metadata'
  v.src = URL.createObjectURL(file)
  try {
    await new Promise((r, j) => {
      v.onloadedmetadata = r
      v.onerror = () => j(Error('This browser cannot open the selected video.'))
    })
    const length = Math.ceil(v.duration * rate),
      size = [v.videoWidth, v.videoHeight].map((n) => n + (n % 2))
    const data = {
      name: file.name.slice(0, -4).slice(0, 120),
      size,
      length,
      mute: false,
      cuts: [[0, length]],
    }
    if (!valid(data)) throw Error('Choose a playable MP4 up to 6 hours, maximum 4096 px per side.')
    const message = $('logout').hidden
      ? 'A copy will be saved on this computer.'
      : 'Everyone in this workspace can download it.'
    if (!(await ask('Import this recording?', `${file.name}: ${message}`))) return
    controller = new AbortController()
    const p = await upload(file, data)
    await load(p.id)
    $('status').hidden = true
  } finally {
    URL.revokeObjectURL(v.src)
  }
})
$('file').onchange = (e) => {
  create(e.target.files[0])
  e.target.value = ''
}
document.ondragover = (e) => e.preventDefault()
document.ondrop = (e) => {
  e.preventDefault()
  create(e.dataTransfer.files[0])
}
$('replace').onclick = () => $('json').click()
$('json').onchange = action(async (e) => {
  const f = e.target.files[0]
  e.target.value = ''
  if (!f || f.size > 100000) throw Error('Choose a timeline up to 100 KB.')
  applyTimeline(JSON.parse(await f.text()))
})
function applyTimeline(x) {
  const p = {
    ...current,
    cuts: x.clips.map((c) => [c.in, c.in + c.duration]),
    mute: x.clips[0]?.audio === false,
  }
  const ref = valid(p) && timeline(p)
  if (
    !ref ||
    x.version !== 1 ||
    Number(x.rate) !== rate ||
    String(x.size) !== String(p.size) ||
    x.media?.source !== 'source.mp4' ||
    Object.keys(x).some((k) => !(k in ref)) ||
    Object.keys(x.media).length !== 1 ||
    x.clips.some(
      (c, i) =>
        Object.keys(c).some(
          (k) => !['id', 'in', 'at', 'duration', 'track', 'src', 'audio'].includes(k),
        ) ||
        c.at !== ref.clips[i].at ||
        c.track !== 0 ||
        c.src !== 'source' ||
        (c.audio ?? true) !== !p.mute,
    )
  )
    throw Error(
      'Use a single-source Bloodshot timeline with straight cuts and matching dimensions. Complex edits need native Bloodshot.',
    )
  stop()
  current = p
  selected = 0
  video.currentTime = p.cuts[0][0] / rate
  video.muted = $('mute').checked = p.mute
  update()
}
async function nativeRender(p, signal) {
  const url = 'http://127.0.0.1:17924'
  let pair
  try {
    notify('Connecting to Bloodshot… Allow local network access in this browser.')
    const res = await fetch(url + '/ready', {
      signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
      credentials: 'omit',
      redirect: 'error',
    })
    if (!res.ok) throw Error()
    pair = await res.text()
    if (!/^[0-9a-f]{48}$/.test(pair)) throw Error()
  } catch {
    signal.throwIfAborted()
    $('setup').open = true
    throw Error(
      'Companion unavailable. Start it on this device and allow local network access, or use Browser.',
    )
  }
  notify('Loading source video…')
  const source = await fetch(`/api/${p.id}/source.mp4`, { signal, redirect: 'error' })
  if (!source.ok || !source.headers.get('Content-Type')?.startsWith('video/mp4'))
    throw Error('Could not fetch the source.')
  const blob = await source.blob()
  notify('Rendering with native Bloodshot on this computer…')
  const { cuts, size, length, mute } = p
  const res = await fetch(url + '/render', {
    method: 'POST',
    signal,
    body: blob,
    credentials: 'omit',
    redirect: 'error',
    headers: {
      'X-Pair': pair,
      'X-Cut': JSON.stringify({ name: 'render', cuts, size, length, mute }),
      'Content-Type': 'video/mp4',
    },
  })
  if (!res.ok) throw Error(await res.text())
  return res.blob()
}
$('render').onclick = action(async () => {
  stop()
  await save()
  const p = current
  const native = $('engine').value === 'native'
  if (!native && frames(p) > rate * 900)
    throw Error(
      'Browser renders are limited to 15 minutes per cut sequence. Shorten the sequence or use native Bloodshot.',
    )
  controller = new AbortController()
  notify('Preparing local encoder…', 0)
  const out = native
    ? await nativeRender(p, controller.signal)
    : await (
        await import('./render.mjs')
      ).render(
        p,
        (t) => notify(`Rendering locally · ${Math.floor(t * 100)}%`, t),
        controller.signal,
      )
  if (localCopy) URL.revokeObjectURL(localCopy)
  $('rescue').href = localCopy = URL.createObjectURL(out)
  $('rescue').hidden = false
  await upload(out, {}, p.id, p.rev)
  await load(p.id, true)
  notify('Export saved to Versions.')
})
$('remove').onclick = action(async () => {
  if (
    !(await ask(
      'Delete this project permanently?',
      `This removes ${current.name}, its source file and all saved edits and exports from this library.`,
    ))
  )
    return
  await api('remove/' + current.id, 'DELETE', { rev: current.rev, updated: current.updated })
  await load('')
})
$('cancel').onclick = () => controller?.abort()
$('close').onclick = () => {
  $('status').hidden = true
  if (localCopy) {
    URL.revokeObjectURL(localCopy)
    localCopy = null
    $('rescue').hidden = true
  }
}
$('device').textContent =
  `${/Win/.test(navigator.platform) ? 'Windows' : /Mac/.test(navigator.platform) ? 'Mac' : 'Local'} · ${window.VideoEncoder ? 'Browser encoder' : 'WebCodecs unavailable'}`
window.onbeforeunload = (e) => {
  if (dirty || busy) {
    e.preventDefault()
    e.returnValue = true
  }
}
action(load)()
