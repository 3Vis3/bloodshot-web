import {
  Input,
  ALL_FORMATS,
  UrlSource,
  CanvasSink,
  CanvasSource,
  AudioBufferSource,
  AudioBufferSink,
  Output,
  Mp4OutputFormat,
  BufferTarget,
  canEncodeAudio,
} from './media.mjs'
import { frames, rate } from './cut.mjs'

// A single MP4 and a list of source ranges. Encode on the device running this tab.
export async function render(p, progress, signal) {
  if (!globalThis.VideoEncoder)
    throw Error('Rendering needs WebCodecs. Try current Chrome or Edge.')
  const input = new Input({
    formats: ALL_FORMATS,
    source: new UrlSource(new URL(`/api/${p.id}/source.mp4`, location.href)),
  })
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) throw Error('This computer cannot decode this video.')
    const audio = p.mute ? null : await input.getPrimaryAudioTrack()
    const canvas = document.createElement('canvas')
    ;[canvas.width, canvas.height] = p.size
    const ctx = canvas.getContext('2d', { alpha: false })
    const src = new CanvasSource(canvas, { codec: 'avc', bitrate: 8_000_000 })
    output.addVideoTrack(src, { frameRate: rate })
    const sink = new CanvasSink(track, { poolSize: 3 })
    let audioIn, audioOut, sr, channels
    if (audio) {
      if (!(await audio.canDecode()))
        throw Error('Audio cannot be decoded here. Use native export or mute the track.')
      sr = await audio.getSampleRate()
      channels = await audio.getNumberOfChannels()
      const codec = (await canEncodeAudio('aac', { sampleRate: sr, numberOfChannels: channels }))
        ? 'aac'
        : 'opus'
      audioOut = new AudioBufferSource({ codec, bitrate: 160000 })
      audioIn = new AudioBufferSink(audio)
      output.addAudioTrack(audioOut)
    }
    const zero = Math.min(0, await input.getFirstTimestamp())
    const total = frames(p)
    let done = 0
    await output.start()
    for (const [a, b] of p.cuts) {
      // Interleave tracks in short windows, with exact silence for gaps in the source.
      for (let i = a; i < b; i += rate * 3) {
        const end = Math.min(b, i + rate * 3)
        signal.throwIfAborted()
        if (audioIn) {
          const t0 = zero + i / rate,
            t1 = zero + end / rate
          const length = Math.round(((done + end - i) * sr) / rate) - Math.round((done * sr) / rate)
          const block = new AudioBuffer({ length, numberOfChannels: channels, sampleRate: sr })
          for await (const { buffer, timestamp } of audioIn.buffers(t0, t1)) {
            const offset = Math.round((timestamp - t0) * sr),
              start = Math.max(0, -offset),
              stop = Math.min(buffer.length, length - offset)
            if (stop > start)
              for (let c = 0; c < channels; c++)
                block.copyToChannel(
                  buffer.getChannelData(c).subarray(start, stop),
                  c,
                  Math.max(0, offset),
                )
          }
          await audioOut.add(block)
        }
        const times = Array.from({ length: end - i }, (_, j) => zero + (i + j) / rate)
        for await (const frame of sink.canvasesAtTimestamps(times)) {
          signal.throwIfAborted()
          if (frame) ctx.drawImage(frame.canvas, 0, 0, canvas.width, canvas.height)
          await src.add(done / rate, 1 / rate)
          progress(++done / total)
        }
      }
    }
    src.close()
    audioOut?.close()
    await output.finalize()
    return new Blob([target.buffer], { type: 'video/mp4' })
  } catch (e) {
    if (output.state === 'started') await output.cancel().catch(() => {})
    throw e
  } finally {
    input.dispose()
  }
}
