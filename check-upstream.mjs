import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { frames, timeline } from './public/cut.mjs'

const suffix = process.platform === 'win32' ? '.exe' : ''
const tool =
  process.argv[2] ||
  fileURLToPath(new URL(`./upstream/bloodshot/target/project${suffix}`, import.meta.url))
const cwd = mkdtempSync(join(tmpdir(), 'bloodshot-compat-'))
try {
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=30',
      '-t',
      '3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      'source.mp4',
    ],
    { cwd, timeout: 30000 },
  )
  for (const mute of [false, true]) {
    const edit = {
      size: [320, 180],
      cuts: [
        [32, 57],
        [0, 10],
        [32, 57],
      ],
      mute,
    }
    const filename = join(cwd, 'edit.json')
    writeFileSync(filename, JSON.stringify(timeline(edit)))
    const result = JSON.parse(
      execFileSync(tool, ['validate', filename], { cwd, timeout: 90000, encoding: 'utf8' }),
    )
    assert.equal(result.ok, true)
    assert.equal(result.frames, frames(edit))
    assert.equal(result.clips, edit.cuts.length)
    assert.deepEqual(result.size, edit.size)
    assert.equal(Number(result.rate), 30)
    console.log(
      `Bloodshot accepted ${result.frames} frames across ${result.clips} cuts (mute: ${mute}).`,
    )
  }
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
