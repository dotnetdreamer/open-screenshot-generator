// Run node scripts/score-prism.cjs in promo. All cue times are in seconds.
const {spawnSync} = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const rate = 48000
const beat = 60 / 120
const bar = 4 * beat
const frames = 32 * bar * rate
const stereo = () => new Float32Array(frames * 2)
const drums = stereo(), synths = stereo(), keys = stereo(), effects = stereo()
const duck = new Float32Array(frames)
const tau = 2 * Math.PI
const {sin, exp, tanh, min, max, sqrt, round} = Math
const hz = note => 440 * 2 ** ((note - 69) / 12)
const fade = x => max(0, min(1, x))
let seed = 724529
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2147483648 - 1
}

function play(bus, start, duration, level, pan, wave) {
  const offset = round(rate * start)
  const length = min(frames - offset, round(rate * duration))
  const left = level * sqrt(1 - pan), right = level * sqrt(1 + pan)
  for (let i = 0; i < length; i++) {
    const sample = wave(i / rate) * min(1, (length - i) / 180)
    const pos = (offset + i) * 2
    bus[pos] += left * sample
    bus[pos + 1] += right * sample
  }
}

function kick(at, volume) {
  play(drums, at, .47, volume, 0, t => {
    const p = tau * (49 * t - 1.65 * exp(-29 * t) - .55 * exp(-165 * t))
    const body = tanh(1.7 * sin(p) + .21 * sin(2 * p)) * exp(-10.6 * t)
    return fade(t * 1500) * (body + .19 * noise() * exp(-365 * t))
  })
  const start = round(rate * at)
  for (let i = -280; i < rate * .34; i++) {
    const d = i < 0 ? 1 + i / 280 : exp(-i / 4400)
    if (start + i >= 0) duck[start + i] = max(duck[start + i], d * volume)
  }
}

function clap(at, volume) {
  play(drums, at, .18, volume * .68, 0, t =>
    sin(tau * (188 * t - .72 * exp(-100 * t))) * exp(-28 * t) * fade(t * 820))
  for (const pan of [-.54, .54]) {
    let low = 0, high = 0
    play(drums, at + .002 + pan * .003, .42, volume, pan, t => {
      low += .53 * (noise() - low)
      high += .14 * (low - high)
      const burst = t < .026 ? .9 * exp(-182 * (t % .009)) : .84 * exp(-17 * (t - .026))
      return (low - high) * burst * 1.32
    })
  }
}

function hat(at, volume, decay, pan) {
  let prev = 0
  play(drums, at, 6 * decay, volume, pan, t => {
    const n = noise()
    const hiss = n - prev
    prev = n
    return (.65 * hiss + .18 * sin(38400 * t) * sin(17550 * t)) * exp(-t / decay) * fade(t * 1300)
  })
}

function bass(at, note, duration, volume) {
  const w = tau * hz(note)
  play(synths, at, duration, volume, 0, t => {
    const p = w * t - .32 * exp(-36 * t)
    const attack = exp(-14 * t)
    const weight = sin(p) + .34 * sin(2 * p) + (.16 + .14 * attack) * sin(3 * p)
    const edge = attack * (.21 * sin(5 * p) + .085 * sin(7 * p))
    return tanh(weight * 1.26 + edge) * fade(t / .009) * fade((duration - t) / .064)
      * (.64 + .36 * exp(-3 * t))
  })
}

// The outer voices drift in opposite directions. The middle voice anchors the chord in mono.
function pad(at, notes, length, volume, swell) {
  notes.forEach((note, j) => {
    for (const side of [-1, 0, 1]) {
      const w = tau * hz(note + side * (.049 + .016 * noise()))
      const phase = tau * noise()
      const speed = 1.2 + .75 * noise()
      play(synths, at + .007 * j, length, volume * (side ? .58 : .85), side * .83, t => {
        const p = w * t + phase + .34 * sin(speed * t + phase)
        const glow = .6 + .4 * sin(3.1 * t + phase)
        const saw = sin(p) + .39 * sin(2 * p) + .27 * sin(3 * p) +
          glow * (.18 * sin(4 * p) + .12 * sin(5 * p) + .093 * sin(6 * p) + .09 * sin(8 * p))
        return saw * fade(t / swell) * fade((length - t) / .42) * (.8 + .2 * glow)
      })
    }
  })
}

function pluck(at, note, volume, decay, pan = 0) {
  const w = tau * hz(note)
  play(keys, at, 6 * decay, volume, pan, t => {
    const p = w * t - .25 * exp(-80 * t)
    const shine = exp(-13 * t)
    const mallet = sin(p + (.26 + 1.38 * shine) * sin(2 * p))
    const body = .42 * sin(1.003 * p) + .25 * sin(2.001 * p) + .14 * sin(3 * p)
    const tine = .28 * sin(4.012 * p) + .17 * sin(6.88 * p) + .055 * noise()
    return (mallet + body + shine * tine) * fade(t / .0027) * exp(-t / decay)
  })
}

function lead(at, note, volume, decay) {
  pluck(at, note, volume, decay)
  for (const pan of [-.73, .73]) {
    const w = tau * hz(note - 12 + pan * .055)
    play(keys, at + .009, 5 * decay, volume * .55, pan, t => {
      const p = w * t - .72 * exp(-29 * t) + .094 * sin(31 * t)
      return (sin(p) + .34 * sin(2 * p) + .19 * sin(3 * p) + .08 * sin(5 * p))
        * fade(t / .025) * exp(-t / (decay * 1.22))
    })
  }
}

function air(at, rise, tail, volume, drift = 0) {
  for (const side of [-1, 1]) {
    let a = 0, b = 0, c = 0
    play(effects, at - rise, rise + tail, volume, side * .82, t => {
      const x = t - rise
      const env = x < 0 ? (t / rise) ** 2 : exp(-5 * x / tail)
      const edge = .024 + .49 * env
      a += edge * (noise() - a)
      b += edge * (a - b)
      c += edge * .26 * (b - c)
      return (b - c) * env * (1 + drift * side * sin(7 * x))
    })
  }
}

const harmony = {
  Bm: [35, 54, 57, 62, 64, 71],
  G:  [31, 50, 59, 62, 66, 69],
  D:  [38, 54, 57, 62, 64, 69],
  F:  [30, 50, 57, 62, 64, 69],
  A:  [33, 52, 57, 61, 64, 71],
  E:  [28, 52, 55, 59, 62, 66],
  C:  [37, 52, 57, 61, 64, 69],
  S:  [33, 52, 55, 62, 64, 69],
}
const changes = [
  'Bm', 'G',
  'D', 'A', 'Bm', 'G', 'F', 'A', 'G', 'S',
  'Bm', 'A', 'G', 'F', 'E',
  'G', 'A', 'Bm', 'D', 'C', 'G',
  'E', 'F', 'G', 'A', 'Bm', 'F', 'G',
  'E', 'S', 'D',
]
const energy = [
  .45, .81,
  .92, .84, .89, 1, .95, .98, 1, .83,
  .54, .58, .69, .74, .82,
  .92, .97, .87, 1, .99, .9,
  .61, .7, .83, .95, 1, 1, 1,
  1, 1, 1,
]
const riffs = [
  [[0, 78], [3, 81], [6, 76, 2.2], [12, 74], [14, 76]],
  [[0, 78, 2.2], [7, 74], [10, 71, 2.1]],
  [[2, 78], [5, 81], [8, 83, 1.65], [12, 81], [15, 78]],
  [[0, 76, 1.8], [6, 73], [10, 69, 2.2]],
  [[0, 83, 2.3], [6, 81], [9, 78], [12, 74, 1.6]],
  [[0, 76], [3, 78], [6, 74, 2.3], [14, 69]],
  [[0, 71, 1.8], [7, 66], [10, 69], [14, 71]],
  [[2, 73], [6, 76, 2.4], [12, 69]],
  [[0, 74, 2.8], [6, 78], [10, 81, 2.2]],
  [[2, 76], [5, 78], [8, 81, 1.5], [12, 83], [14, 85]],
  [[0, 86, 2.3], [6, 81], [9, 78], [12, 76, 1.6]],
  [[0, 71, 1.8], [6, 74], [9, 76], [12, 78]],
  [[0, 76], [3, 81], [6, 74, 2.6]],
]
const tune = [
  0, 1,
  0, 3, 2, 1, 0, 3, 4, 5,
  6, 7, 6, 8, 11,
  0, 3, 2, 10, 3, 1,
  6, 5, 8, 7, 4, 0, 1,
  11, 12,
]
const lift = new Set([4, 5, 6, 7, 8, 15, 16, 17, 18, 19, 20, 24, 25, 26, 27, 28, 29])
const cut = new Map([[0, 12], [1, 14], [9, 12], [14, 14], [17, 12], [20, 13], [29, 11]])

for (let i = 0; i < changes.length; i++) {
  const at = i * bar, level = energy[i]
  const [root, ...notes] = harmony[changes[i]]
  const full = lift.has(i)
  const halfTime = i >= 10 && i < 15 || i === 21 || i === 22
  const stop = cut.get(i) ?? 16
  const step = n => at + n * beat / 4
  if (i === 30) {
    kick(at, .98)
    bass(at + .032, root, 2.4, .4)
    pad(at, notes, 3.45, .079, .095)
    lead(at, 78, .23, .55)
    lead(at + .1875, 81, .21, .5)
    lead(at + .375, 86, .24, .7)
    break
  }
  pad(at, notes, stop * .125 + .29, .065 * level, full ? .085 : .36)

  const kicks = full ? [0, 4, 8, 12] : halfTime ? [0, 6, 11] : i < 2 ? [0] : [0, 6, 8, 14]
  for (const n of kicks) {
    if (n < stop && !(i === 10 && n === 6)) kick(step(n), (.58 + .28 * level) * (n ? .86 : 1))
  }
  const hits = i < 2 ? [] : halfTime ? [8] : [4, 12]
  for (const n of hits) if (n < stop) clap(step(n) + .008, .46 * level)
  if (i > 0) {
    for (let n = 0; n < stop; n++) {
      if (n % 2 && (!full || noise() < .08)) continue
      const open = n % 4 === 2
      const v = open ? .128 : n % 2 ? .049 : .074
      hat(step(n) + (n % 2 ? .012 : .003), v * level * (1 + .15 * noise()),
        open ? .042 + .011 * noise() : .013, open ? .25 : -.32)
    }
  }

  const groove = full ? [[0, 5], [6, 2], [8, 3], [11, 1, 12], [13, 3]]
    : halfTime ? [[0, 5], [6, 3], [11, 4]] : i < 2 ? [[0, 12]] : [[0, 5], [6, 2], [8, 5], [14, 2]]
  for (const [n, length, octave = 0] of groove) {
    if (n < stop) bass(step(n), root + octave, min(stop - n, length) * .125, (.25 + .15 * level) * (octave ? .64 : 1))
  }

  if (i > 0) {
    const sequence = i % 2 ? [0, 2, 3, 2, 1, 3, 4, 3] : [1, 3, 4, 2, 0, 2, 3, 4]
    const rhythm = full ? [0, 2, 3, 6, 8, 10, 13, 15] : [0, 3, 7, 10, 14]
    rhythm.forEach((n, k) => {
      if (n >= stop) return
      const note = notes[sequence[k]]
      pluck(step(n) + (n % 2 ? .011 : .004), note, (.09 + .016 * noise()) * level,
        full ? .102 : .16, k % 2 ? .58 : -.58)
    })
  }
  for (const [n, pitch, hold = 1] of riffs[tune[i]]) {
    if (n >= stop) continue
    lead(step(n), pitch, (i === 0 ? .26 : .136 + level * .056) * (n === 0 ? 1 : .86), .147 * hold)
  }
}

// Fan, spin, translations, upload, and the final montage.
for (const [at, rise, tail, level] of [
  [2, 1.19, .85, .23], [4, .59, 1.28, .17], [10, .49, 1.52, .21],
  [16, .44, .7, .14], [18, .42, .6, .13], [20, 1, 1.67, .18],
  [26, .36, .86, .115], [30, 1.75, 1.5, .2], [36, 1.98, 2, .27],
  [42, .73, 1.2, .19], [48, .94, 1.22, .155], [56, 1.38, 1.75, .215],
  [60, 1.44, 2.8, .26],
]) air(at, rise, tail, level, at === 10 ? 1 : .28)

for (const [at, pitches, spacing] of [
  [1.85, [50, 57, 62, 66, 69, 74], .05],
  [9.78, [59, 62, 66, 69, 74, 78, 81, 78, 74], .064],
  [16, [71, 74, 78, 81], .0625],
  [18.25, [69, 74, 76], .125],
  [24, [62, 66, 69], .125],
  [29.5, [59, 62, 66, 71, 74], .125],
  [36, [74, 81, 86], .125],
  [42, [64, 71, 76], .125],
  [55.5, [62, 66, 71, 74], .125],
  [59.125, [57, 62, 64, 69, 74, 76], .09375],
]) {
  pitches.forEach((note, i) => {
    const pan = i * 1.64 / (pitches.length - 1) - .82
    pluck(at + spacing * i, note, .098, spacing * 1.35, pan)
    hat(at + spacing * i, .065, .011, pan)
  })
}

for (const [at, note] of [[2, 31], [10, 31], [20, 35], [30, 31], [36, 38], [42, 28], [56, 28], [60, 38]]) {
  const w = tau * hz(note)
  play(effects, at, 1.2, .26, 0, t => {
    const p = w * t - 21 * exp(-12 * t)
    return (sin(p) + .24 * sin(2 * p)) * fade(t / .008) * exp(-5 * t)
  })
  for (const side of [-1, 1]) {
    play(effects, at - .78, .8, .053, side * .78, t => {
      const p = w * (8 + .026 * side) * t
      return (sin(p) + .55 * sin(p * 1.5) + .4 * sin(p * 2)) * (t / .8) ** 3 * fade((.8 - t) / .05)
    })
  }
}

const mix = stereo()
const echo = new Float32Array(2 * rate * beat * .75)
const room = [1427, 1741, 2027, 2357, 2551, 2857, 3061, 3271].map(n => new Float32Array(n))
const damp = new Float32Array(8)
let sub = 0, feedback = 0, lowL = 0, lowR = 0
for (let i = 0; i < frames; i++) {
  const pos = i * 2
  const p = pos % echo.length
  const delayL = echo[p + 1], delayR = echo[p]
  echo[p] = keys[pos] + delayL * .33
  echo[p + 1] = keys[pos + 1] + delayR * .33
  const left = keys[pos] + .24 * delayL
  const right = keys[pos + 1] + .24 * delayR
  const send = .55 * (left + right) + .21 * (synths[pos] + synths[pos + 1]) +
    .38 * (effects[pos] + effects[pos + 1]) + .085 * (drums[pos] + drums[pos + 1])
  sub += .024 * (send - sub)

  // Each delay feeds the other seven through a Householder reflection.
  let roomL = 0, roomR = 0
  for (let k = 0; k < room.length; k++) {
    const line = room[k]
    const slot = i % line.length
    const old = damp[k]
    damp[k] += .49 * (line[slot] - old)
    line[slot] = send - sub + .807 * (old - feedback)
    if (k % 2) roomR += damp[k]
    else roomL += damp[k]
  }
  feedback = (roomL + roomR) / 4
  const fadeOut = fade((frames - i) / rate / 1.15)
  const bed = 1 - duck[i] * .92
  const melody = 1 - duck[i] * .26
  const l = drums[pos] + synths[pos] * bed + left * melody + effects[pos] + .18 * roomL
  const r = drums[pos + 1] + synths[pos + 1] * bed + right * melody + effects[pos + 1] + .18 * roomR
  lowL += .24 * (l - lowL)
  lowR += .24 * (r - lowR)
  const width = .34 * (l - r)
  mix[pos] = fadeOut * tanh(.81 * (l + width + .38 * (l - lowL)))
  mix[pos + 1] = fadeOut * tanh(.81 * (r - width + .38 * (r - lowR)))
}

const root = path.resolve(__dirname, '..')
const target = path.join(root, 'public/prism/score.m4a')
const bundle = path.join(root, 'node_modules/@remotion', 'compositor-' + process.platform + '-' + process.arch)
const bundled = fs.existsSync(path.join(bundle, 'ffmpeg'))
const ffmpeg = bundled ? path.join(bundle, 'ffmpeg') : 'ffmpeg'
const raw = ['-f', 'f32le', '-ar', String(rate), '-ac', '2', '-i', 'pipe:0']
function run(args, input) {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-nostats', ...args], {
    cwd: bundled ? bundle : root,
    input,
    encoding: 'utf8',
  })
  if (result.status !== 0) throw result.error || new Error(result.stderr)
  return result.stderr
}
function measure(input) {
  const source = input ? raw : ['-i', target]
  const log = run([...source, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], input)
  const data = JSON.parse(log.match(/\{[\s\S]*?\}/)[0])
  console.log(data.input_i, 'LUFS,', data.input_tp, 'dBTP,', data.input_lra, 'LU range')
  return Number(data.input_i)
}

const pcm = Buffer.from(mix.buffer)
const gain = 10 ** ((-15 - measure(pcm)) / 20)
const ceiling = .78
for (let i = 0; i < mix.length; i++) {
  const x = mix[i] * gain
  const v = Math.abs(x)
  mix[i] = v < .66 ? x : Math.sign(x) * (.66 + (ceiling - .66) * tanh((v - .66) / (ceiling - .66)))
}
fs.mkdirSync(path.dirname(target), {recursive: true})
run(['-y', '-v', 'error', ...raw, '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', '-f', 'mp4', target], pcm)
measure()
