import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import * as audio from './audio.js'

/* ---------------- 可控 AudioContext Mock ---------------- */

class MockParam {
  constructor(value) {
    this.value = value
    this.events = []
  }

  setValueAtTime(value, time) {
    this.events.push({ type: 'set', value, time })
    this.value = value
    return this
  }

  linearRampToValueAtTime(value, time) {
    this.events.push({ type: 'ramp', value, time })
    this.value = value
    return this
  }

  cancelScheduledValues(time) {
    this.events.push({ type: 'cancel', time })
    return this
  }
}

class MockGainNode {
  constructor(context) {
    this.context = context
    this.gain = new MockParam(1)
    this.connections = []
    this.disconnectCount = 0
  }

  connect(node) {
    this.connections.push(node)
    return node
  }

  disconnect() {
    this.disconnectCount += 1
  }
}

class MockOscillator {
  constructor(context) {
    this.context = context
    this.type = 'sine'
    this.frequency = new MockParam(440)
    this.startedAt = null
    this.stopCalls = []
    this.disconnectCount = 0
  }

  connect(node) {
    this.connections = node
    return node
  }

  start(time) {
    this.startedAt = time
  }

  stop(time) {
    this.stopCalls.push(time)
  }

  disconnect() {
    this.disconnectCount += 1
  }
}

class MockAudioContext {
  constructor() {
    this.state = 'running'
    this.sampleRate = 48000
    this.currentTime = 0
    this.destination = { name: 'destination' }
    this.gains = []
    this.oscillators = []
    this.resumeCount = 0
    this.closed = false
  }

  createGain() {
    const node = new MockGainNode(this)
    this.gains.push(node)
    return node
  }

  createOscillator() {
    const oscillator = new MockOscillator(this)
    this.oscillators.push(oscillator)
    return oscillator
  }

  async resume() {
    this.resumeCount += 1
    this.state = 'running'
  }

  async close() {
    this.closed = true
    this.state = 'closed'
  }
}

const createdContexts = []

class TrackedAudioContext extends MockAudioContext {
  constructor() {
    super()
    createdContexts.push(this)
  }
}

globalThis.AudioContext = TrackedAudioContext

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const envelopeGains = (context) =>
  context.gains.filter((node) =>
    node.gain.events.some((event) => event.type === 'set' && event.value === 0.0001),
  )

const harmonicGains = (context) =>
  context.gains.filter(
    (node) => node.gain.events.length === 1 && node.gain.events[0].type === 'set',
  )

async function withAudioCtor(ctor, run) {
  const original = globalThis.AudioContext
  globalThis.AudioContext = ctor
  try {
    await run()
  } finally {
    globalThis.AudioContext = original
  }
}

afterEach(async () => {
  await audio.disposeAudio()
})

/* ---------------- 基础 ---------------- */

test('模块加载时不创建 AudioContext 且不处于播放状态', () => {
  assert.equal(createdContexts.length, 0)
  assert.equal(audio.isPlaying(), false)
})

test('MIDI 转频率精度', () => {
  assert.equal(audio.midiToFrequency(69), 440)
  assert.equal(audio.midiToFrequency(81), 880)
  assert.equal(audio.midiToFrequency(57), 220)
  assert.ok(Math.abs(audio.midiToFrequency(60) - 261.6255653) < 1e-6)
  assert.ok(Math.abs(audio.midiToFrequency(21) - 27.5) < 1e-9)
})

test('MIDI 与参数校验', () => {
  assert.throws(() => audio.midiToFrequency(-1), RangeError)
  assert.throws(() => audio.midiToFrequency(128), RangeError)
  assert.throws(() => audio.midiToFrequency(60.5), RangeError)
  assert.throws(() => audio.midiToFrequency('60'), RangeError)
  assert.throws(() => audio.setVolume(-0.1), RangeError)
  assert.throws(() => audio.setVolume(1.1), RangeError)
  assert.throws(() => audio.setVolume('0.5'), RangeError)
})

test('initAudio 惰性创建且复用同一个 AudioContext', async () => {
  const before = createdContexts.length
  const first = await audio.initAudio()
  assert.equal(createdContexts.length, before + 1)
  const second = await audio.initAudio()
  assert.equal(second, first)
  assert.equal(createdContexts.length, before + 1)
})

test('setVolume 作用于主增益', async () => {
  const context = await audio.initAudio()
  const masterGain = context.gains[0]
  audio.setVolume(0.5)
  assert.ok(masterGain.gain.events.some((event) => event.type === 'ramp' && event.value === 0.5))
})

/* ---------------- 单音 ---------------- */

test('playNote 正常结束并清理节点', async () => {
  const context = await audio.initAudio()
  const result = await audio.playNote(69, { duration: 0.02, timbre: 'sine' })

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(context.oscillators.length, 1)
  assert.equal(context.oscillators[0].frequency.value, 440)
  assert.equal(context.oscillators[0].stopCalls.length, 1)
  assert.equal(context.oscillators[0].disconnectCount, 1)

  const [envelope] = envelopeGains(context)
  assert.ok(envelope)
  assert.equal(envelope.disconnectCount, 1)
  assert.ok(envelope.gain.events.length >= 3, '包络应包含起音、保持与释放')
  assert.equal(envelope.gain.events.at(-1).value, 0.0001)
  assert.equal(audio.isPlaying(), false)
})

test('playNote 支持音符对象', async () => {
  const context = await audio.initAudio()
  const result = await audio.playNote(
    { step: 'A', octave: 4, alter: 0, midi: 69 },
    { duration: 0.02, timbre: 'sine' },
  )
  assert.deepEqual(result, { status: 'completed' })
  assert.equal(context.oscillators[0].frequency.value, 440)
})

test('piano 音色为归一化加法合成，正弦音色为单振荡器', async () => {
  const pianoContext = await audio.initAudio()
  await audio.playNote(69, { duration: 0.02, timbre: 'piano' })
  assert.equal(pianoContext.oscillators.length, 5)
  const frequencies = pianoContext.oscillators.map((oscillator) => oscillator.frequency.value)
  assert.deepEqual(frequencies, [440, 880, 1320, 1760, 2200])
  const weights = harmonicGains(pianoContext).map((node) => node.gain.events[0].value)
  assert.equal(weights.length, 5)
  assert.ok(Math.abs(weights.reduce((sum, value) => sum + value, 0) - 1) < 1e-9, '谐波权重需归一化')
  assert.ok(weights[0] > weights[1] && weights[1] > weights[2])

  await audio.disposeAudio()

  const sineContext = await audio.initAudio()
  await audio.playNote(69, { duration: 0.02, timbre: 'sine' })
  assert.equal(sineContext.oscillators.length, 1)
  assert.equal(harmonicGains(sineContext)[0].gain.events[0].value, 1)
})

test('超过奈奎斯特频率的谐波不参与合成', async () => {
  const context = await audio.initAudio()
  // 1200 Hz 基频：二次谐波 25088 Hz 超过 24000 Hz 的奈奎斯特频率
  await audio.playNote(120, { duration: 0.02, timbre: 'piano' })
  assert.equal(context.oscillators.length, 2)
  assert.ok(Math.abs(context.oscillators[0].frequency.value - 8372.018) < 0.01)
  assert.ok(context.oscillators[1].frequency.value < 24000)
})

/* ---------------- 序列与和弦 ---------------- */

test('playSequence 按间隔依次播放', async () => {
  const context = await audio.initAudio()
  const result = await audio.playSequence([60, 64, 67], {
    duration: 0.02,
    gap: 0.01,
    timbre: 'sine',
  })

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(context.oscillators.length, 3)
  const starts = context.oscillators.map((oscillator) => oscillator.startedAt)
  assert.ok(Math.abs(starts[1] - starts[0] - 0.03) < 1e-9)
  assert.ok(Math.abs(starts[2] - starts[1] - 0.03) < 1e-9)
})

test('playChord 同时播放并均衡总增益', async () => {
  const context = await audio.initAudio()
  const result = await audio.playChord([60, 64, 67], {
    duration: 0.02,
    timbre: 'sine',
    volume: 0.6,
  })

  assert.deepEqual(result, { status: 'completed' })
  const starts = new Set(context.oscillators.map((oscillator) => oscillator.startedAt))
  assert.equal(starts.size, 1, '和弦各声部应同时开始')

  const peaks = envelopeGains(context).map(
    (node) => node.gain.events.find((event) => event.type === 'ramp').value,
  )
  assert.equal(peaks.length, 3)
  for (const peak of peaks) {
    assert.ok(Math.abs(peak - 0.2) < 1e-9, '三声部和弦每个声部应均衡为 volume/3')
  }
})

/* ---------------- 取消与生命周期 ---------------- */

test('stopAudio 取消播放且幂等', async () => {
  const context = await audio.initAudio()
  const pending = audio.playNote(69, { duration: 0.5 })
  await sleep(20)

  assert.equal(audio.isPlaying(), true)
  audio.stopAudio()
  assert.equal(audio.isPlaying(), false)
  assert.deepEqual(await pending, { status: 'cancelled' })

  audio.stopAudio()
  assert.equal(audio.isPlaying(), false)
  assert.equal(context.oscillators[0].stopCalls.length, 2)
  assert.equal(context.oscillators[0].disconnectCount, 1)
})

test('新播放任务取消旧任务且不影响新任务状态', async () => {
  await audio.initAudio()
  const first = audio.playNote(60, { duration: 0.4, timbre: 'sine' })
  await sleep(20)

  const second = audio.playNote(72, { duration: 0.03, timbre: 'sine' })
  assert.equal(audio.isPlaying(), true)

  assert.deepEqual(await first, { status: 'cancelled' })
  assert.equal(audio.isPlaying(), true, '旧任务取消不应清理新任务状态')

  assert.deepEqual(await second, { status: 'completed' })
  assert.equal(audio.isPlaying(), false)
})

test('disposeAudio 释放资源且允许重新初始化', async () => {
  const first = await audio.initAudio()
  await audio.disposeAudio()
  assert.equal(first.closed, true)
  assert.equal(audio.isPlaying(), false)

  const second = await audio.initAudio()
  assert.notEqual(second, first)
  assert.equal(second.state, 'running')
})

test('AudioContext 初始化失败时报明确错误', async () => {
  const original = globalThis.AudioContext
  delete globalThis.AudioContext
  try {
    await assert.rejects(audio.initAudio(), /Web Audio API/)
    await assert.rejects(audio.playNote(60), /Web Audio API/)
  } finally {
    globalThis.AudioContext = original
  }
})

test('resume 后仍未 running 时报错', async () => {
  class SuspendedContext extends MockAudioContext {
    constructor() {
      super()
      this.state = 'suspended'
    }

    async resume() {
      this.resumeCount += 1
    }
  }

  await withAudioCtor(SuspendedContext, async () => {
    await assert.rejects(audio.initAudio(), /音频上下文不可用/)
  })
})

test('resume 失败时错误向上传递', async () => {
  class RejectingContext extends MockAudioContext {
    constructor() {
      super()
      this.state = 'suspended'
    }

    async resume() {
      throw new Error('resume 被拒绝')
    }
  }

  await withAudioCtor(RejectingContext, async () => {
    await assert.rejects(audio.initAudio(), /resume 被拒绝/)
  })
})

/* ---------------- 非法参数 ---------------- */

test('非法音高与选项被拒绝', async () => {
  await assert.rejects(audio.playNote(128), RangeError)
  await assert.rejects(audio.playNote(-1), RangeError)
  await assert.rejects(audio.playNote('C4'), TypeError)
  await assert.rejects(audio.playNote({ step: 'H', octave: 4 }), RangeError)
  await assert.rejects(audio.playSequence([]), RangeError)
  await assert.rejects(audio.playChord([]), RangeError)
  await assert.rejects(audio.playSequence('C4'), RangeError)

  await assert.rejects(audio.playNote(60, { duration: 0 }), RangeError)
  await assert.rejects(audio.playNote(60, { duration: -1 }), RangeError)
  await assert.rejects(audio.playNote(60, { gap: -0.1 }), RangeError)
  await assert.rejects(audio.playNote(60, { timbre: 'organ' }), RangeError)
  await assert.rejects(audio.playNote(60, { volume: 1.5 }), RangeError)
  await assert.rejects(audio.playNote(60, 'options'), TypeError)
})
