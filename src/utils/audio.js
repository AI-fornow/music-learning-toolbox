/**
 * 音频播放引擎（原生 Web Audio API，无第三方音频库、无在线音源）。
 *
 * 设计要点：
 * - 全局单例 AudioContext，模块加载时不创建、不发声，需由 initAudio 显式初始化；
 * - 支持在用户点击回调中初始化/resume，兼容 Android WebView 自动播放限制；
 * - 新播放任务自动取消旧任务，被取消的旧任务不会影响新任务状态；
 * - 播放结束后断开节点并清理引用；disposeAudio 后可重新初始化。
 */
import { createNote } from './music.js'

const DEFAULT_DURATION = 0.8
const DEFAULT_GAP = 0.25
const DEFAULT_ATTACK = 0.015
const DEFAULT_RELEASE = 0.12
const DEFAULT_VOLUME = 0.25
const DEFAULT_TIMBRE = 'piano'

const SUPPORTED_TIMBRES = ['sine', 'piano']

/** 加法合成谐波权重（基频、2~5 次谐波），合成前归一化 */
const HARMONIC_WEIGHTS = [1, 0.35, 0.15, 0.08, 0.03]

const SCHEDULE_LEAD = 0.02
const STOP_TAIL = 0.02
const COMPLETION_MARGIN_MS = 40

let context = null
let masterGain = null
let currentTask = null
let masterVolume = DEFAULT_VOLUME

function resolveAudioContextCtor() {
  if (typeof globalThis === 'undefined') return null
  return globalThis.AudioContext || globalThis.webkitAudioContext || null
}

function assertMidi(midi, label = 'MIDI') {
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new RangeError(`${label} 必须是 0~127 的整数：${String(midi)}`)
  }
  return midi
}

/** MIDI 转十二平均律频率：440 × 2^((midi - 69) / 12) */
export function midiToFrequency(midi) {
  assertMidi(midi)
  return 440 * 2 ** ((midi - 69) / 12)
}

/** 音高参数归一化为 MIDI：支持音符对象或 MIDI 整数 */
function resolveMidi(note) {
  if (typeof note === 'number') {
    return assertMidi(note)
  }
  if (note && typeof note === 'object') {
    if (Number.isInteger(note.midi)) {
      return assertMidi(note.midi)
    }
    if (typeof note.step === 'string') {
      return createNote(note.step, note.octave, note.alter ?? 0).midi
    }
  }
  throw new TypeError(`无法识别的音符参数：${String(note)}`)
}

function normalizeOptions(options) {
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options 必须是对象')
  }

  const duration = options.duration ?? DEFAULT_DURATION
  const gap = options.gap ?? DEFAULT_GAP
  const timbre = options.timbre ?? DEFAULT_TIMBRE
  const volume = options.volume ?? masterVolume

  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    throw new RangeError(`duration 必须是正数：${String(duration)}`)
  }
  if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0) {
    throw new RangeError(`gap 必须是非负数：${String(gap)}`)
  }
  if (!SUPPORTED_TIMBRES.includes(timbre)) {
    throw new RangeError(`不支持的音色：${String(timbre)}`)
  }
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 1) {
    throw new RangeError(`volume 必须在 0~1 之间：${String(volume)}`)
  }

  return { duration, gap, timbre, volume }
}

/** 惰性初始化或恢复 AudioContext */
export async function initAudio() {
  const AudioContextCtor = resolveAudioContextCtor()
  if (!AudioContextCtor) {
    throw new Error('当前环境不支持 Web Audio API，无法播放音频')
  }

  if (!context || context.state === 'closed') {
    context = new AudioContextCtor()
    masterGain = context.createGain()
    masterGain.gain.value = masterVolume
    masterGain.connect(context.destination)
  }

  if (context.state === 'suspended') {
    await context.resume()
  }
  if (context.state !== 'running') {
    throw new Error(`音频上下文不可用（state=${context.state}）`)
  }

  return context
}

/** 构建单个音符的发声节点（谐波归一化 + 奈奎斯特过滤 + 包络） */
function createVoice(ctx, { midi, startTime, duration, timbre, peak }) {
  const frequency = midiToFrequency(midi)
  const envelope = ctx.createGain()
  envelope.connect(masterGain)

  const attack = Math.min(DEFAULT_ATTACK, duration * 0.25)
  const release = Math.min(DEFAULT_RELEASE, duration * 0.4)
  const gain = envelope.gain
  gain.setValueAtTime(0.0001, startTime)
  gain.linearRampToValueAtTime(peak, startTime + attack)
  const holdEnd = startTime + duration - release
  if (holdEnd > startTime + attack) {
    gain.setValueAtTime(peak, holdEnd)
  }
  gain.linearRampToValueAtTime(0.0001, startTime + duration)

  const weights = timbre === 'piano' ? HARMONIC_WEIGHTS : [1]
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  const nyquist = ctx.sampleRate / 2
  const stopTime = startTime + duration + STOP_TAIL

  const nodes = [envelope]
  const oscillators = []

  weights.forEach((weight, index) => {
    const harmonicFrequency = frequency * (index + 1)
    // 超过奈奎斯特频率的谐波不参与合成，避免混叠
    if (harmonicFrequency >= nyquist) return

    const harmonicGain = ctx.createGain()
    harmonicGain.gain.setValueAtTime(weight / totalWeight, startTime)
    harmonicGain.connect(envelope)

    const oscillator = ctx.createOscillator()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(harmonicFrequency, startTime)
    oscillator.connect(harmonicGain)
    oscillator.start(startTime)
    oscillator.stop(stopTime)

    nodes.push(harmonicGain, oscillator)
    oscillators.push(oscillator)
  })

  return { nodes, oscillators }
}

/** 排布发声节点；和弦时按声部数均衡总增益 */
function scheduleNotes(ctx, midis, config, isChord) {
  const startTime = ctx.currentTime + SCHEDULE_LEAD
  const peak = isChord ? config.volume / midis.length : config.volume
  const nodes = []
  const oscillators = []
  let endTime = startTime + config.duration

  midis.forEach((midi, index) => {
    const noteStart = isChord ? startTime : startTime + index * (config.duration + config.gap)
    const voice = createVoice(ctx, {
      midi,
      startTime: noteStart,
      duration: config.duration,
      timbre: config.timbre,
      peak,
    })
    nodes.push(...voice.nodes)
    oscillators.push(...voice.oscillators)
    endTime = Math.max(endTime, noteStart + config.duration)
  })

  return { nodes, oscillators, endTime }
}

function disconnectNodes(nodes) {
  for (const node of nodes) {
    if (node && typeof node.disconnect === 'function') {
      try {
        node.disconnect()
      } catch (error) {
        // 节点已断开或已释放，忽略
      }
    }
  }
}

/** 取消当前任务：停止振荡器、断连、以 cancelled 结束 Promise */
function cancelCurrentTask() {
  const task = currentTask
  if (!task) return

  currentTask = null
  if (task.timer) {
    clearTimeout(task.timer)
    task.timer = null
  }
  for (const oscillator of task.oscillators) {
    try {
      oscillator.stop(0)
    } catch (error) {
      // 已停止的振荡器再次 stop 可能抛出异常，忽略
    }
  }
  disconnectNodes(task.nodes)

  if (!task.settled) {
    task.settled = true
    task.resolve({ status: 'cancelled' })
  }
}

function startPlayback(ctx, scheduled) {
  return new Promise((resolve) => {
    const task = {
      nodes: scheduled.nodes,
      oscillators: scheduled.oscillators,
      settled: false,
      timer: null,
      resolve,
    }
    currentTask = task

    const delayMs = Math.max(0, (scheduled.endTime - ctx.currentTime) * 1000) + COMPLETION_MARGIN_MS
    task.timer = setTimeout(() => {
      if (task.settled) return
      task.settled = true
      task.timer = null
      disconnectNodes(task.nodes)
      if (currentTask === task) {
        currentTask = null
      }
      resolve({ status: 'completed' })
    }, delayMs)
  })
}

/**
 * 播放单个音符，正常结束返回 { status: 'completed' }，被取消返回 { status: 'cancelled' }
 * @param {{ step: string, octave: number, alter?: number }|number} note 音符对象或 MIDI 整数
 * @param {{ duration?: number, gap?: number, timbre?: 'sine'|'piano', volume?: number }} [options]
 */
export async function playNote(note, options = {}) {
  const midi = resolveMidi(note)
  const config = normalizeOptions(options)
  const ctx = await initAudio()
  cancelCurrentTask()

  return startPlayback(ctx, scheduleNotes(ctx, [midi], config, false))
}

/**
 * 依次播放多个音符
 * @param {Array<object|number>} notes
 */
export async function playSequence(notes, options = {}) {
  if (!Array.isArray(notes) || notes.length === 0) {
    throw new RangeError('音符列表不能为空')
  }
  const midis = notes.map((note) => resolveMidi(note))
  const config = normalizeOptions(options)
  const ctx = await initAudio()
  cancelCurrentTask()

  return startPlayback(ctx, scheduleNotes(ctx, midis, config, false))
}

/**
 * 同时播放多个音符（和声）
 * @param {Array<object|number>} notes
 */
export async function playChord(notes, options = {}) {
  if (!Array.isArray(notes) || notes.length === 0) {
    throw new RangeError('音符列表不能为空')
  }
  const midis = notes.map((note) => resolveMidi(note))
  const config = normalizeOptions(options)
  const ctx = await initAudio()
  cancelCurrentTask()

  return startPlayback(ctx, scheduleNotes(ctx, midis, config, true))
}

/** 立即停止当前播放，幂等 */
export function stopAudio() {
  cancelCurrentTask()
}

/** 设置全局音量（0~1），对当前播放立即生效 */
export function setVolume(volume) {
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 1) {
    throw new RangeError(`音量必须在 0~1 之间：${String(volume)}`)
  }
  masterVolume = volume

  if (masterGain && context) {
    const gainParam = masterGain.gain
    const now = context.currentTime
    try {
      gainParam.cancelScheduledValues(now)
      gainParam.setValueAtTime(gainParam.value, now)
      gainParam.linearRampToValueAtTime(volume, now + 0.05)
    } catch (error) {
      gainParam.value = volume
    }
  }
}

/** 是否存在播放任务 */
export function isPlaying() {
  return currentTask !== null
}

/** 释放 AudioContext 与相关资源，之后可再次 initAudio */
export async function disposeAudio() {
  cancelCurrentTask()
  const ctx = context
  context = null
  masterGain = null
  if (!ctx) return

  try {
    await ctx.close()
  } catch (error) {
    // 已关闭或关闭失败不阻塞释放流程
  }
}
