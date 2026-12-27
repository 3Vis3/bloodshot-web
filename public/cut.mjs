// The portable edit is a Bloodshot v1 timeline, measured in 30 fps frames.
export const rate = 30
export const frames = (p) => p.cuts.reduce((n, [a, b]) => n + b - a, 0)
export function timeline(p) {
  let at = 0
  const clips = p.cuts.map(([start, end], i) => {
    const c = { id: `cut${i + 1}`, src: 'source', track: 0, at, in: start, duration: end - start }
    at += c.duration
    if (p.mute) c.audio = false
    return c
  })
  return { version: 1, size: p.size, rate: String(rate), media: { source: 'source.mp4' }, clips }
}
export function valid(p) {
  return (
    typeof p.name === 'string' &&
    p.name.trim().length > 0 &&
    p.name.length <= 120 &&
    Number.isInteger(p.length) &&
    p.length > 0 &&
    p.length <= 648000 &&
    Array.isArray(p.size) &&
    p.size.length === 2 &&
    p.size.every((v) => Number.isInteger(v) && v >= 16 && v % 2 === 0 && v <= 4096) &&
    typeof p.mute === 'boolean' &&
    Array.isArray(p.cuts) &&
    p.cuts.length > 0 &&
    p.cuts.length <= 256 &&
    p.cuts.every(
      (c) =>
        Array.isArray(c) &&
        c.length === 2 &&
        c.every(Number.isInteger) &&
        c[0] >= 0 &&
        c[0] < c[1] &&
        c[1] <= p.length,
    ) &&
    frames(p) <= 648000
  )
}
