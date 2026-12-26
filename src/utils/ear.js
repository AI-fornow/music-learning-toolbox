/**
 * 听音训练核心引擎：题目生成与统一判题。
 *
 * 复用 music.js 的音符模型（createNote / formatNote），不重复定义音符结构。
 * 三种模式：note（单音听辨）、interval（音程辨别）、direction（音高方向辨别）。
 */
import { createNote, formatNote } from './music.js'

const MODES = ['note', 'interval', 'direction']
const LEVELS = [1, 2, 3, 4]

/** 音程与方向题优先使用的 MIDI 音域 */
const LOW_MIDI = 48
const HIGH_MIDI = 83

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const STEP_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

const INTERVAL_NAMES = [
  '纯一度',
  '小二度',
  '大二度',
  '小三度',
  '大三度',
  '纯四度',
  '三全音',
  '纯五度',
  '小六度',
  '大六度',
  '小七度',
  '大七度',
  '纯八度',
]

const DIRECTION_LABELS = {
  up: '第二个音更高',
  down: '第二个音更低',
  same: '两个音相同',
}

const DIRECTION_VALUES = ['up', 'down', 'same']

function range(start, end) {
  const values = []
  for (let value = start; value <= end; value += 1) values.push(value)
  return values
}

/** 单音听辨各等级音高池 */
const NOTE_POOLS = {
  1: [60, 62, 64, 67, 69], // C4 D4 E4 G4 A4
  2: [60, 62, 64, 65, 67, 69, 71], // C4 大调七个自然音
  3: range(60, 71), // C4~B4 十二个半音
  4: range(48, 83), // C3~B5 全部半音
}

/** 单音听辨各等级答案选项（不带八度的标准升号音名） */
const NOTE_OPTIONS = {
  1: ['C', 'D', 'E', 'G', 'A'],
  2: ['C', 'D', 'E', 'F', 'G', 'A', 'B'],
  3: SHARP_NAMES,
  4: SHARP_NAMES,
}

/** 音程辨别各等级可选半音距离 */
const INTERVAL_DISTANCES = {
  1: [2, 4, 5, 7, 12],
  2: [1, 2, 3, 4, 5, 7, 8, 9, 12],
  3: range(0, 12),
  4: range(0, 12),
}

/** 方向辨别各等级非同一音时的半音距离范围 */
const DIRECTION_DISTANCE_RANGES = {
  1: [5, 12],
  2: [3, 12],
  3: [1, 12],
  4: [1, 3],
}

let questionSequence = 0

function assertMode(mode) {
  if (!MODES.includes(mode)) {
    throw new RangeError(`不支持的听音模式：${String(mode)}`)
  }
  return mode
}

function assertLevel(level) {
  if (!Number.isInteger(level) || !LEVELS.includes(level)) {
    throw new RangeError(`非法难度等级：${String(level)}`)
  }
  return level
}

function assertMidi(midi, label) {
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new RangeError(`${label} 必须是 0~127 的整数：${String(midi)}`)
  }
  return midi
}

function randomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1))
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)]
}

/** MIDI 对应的标准升号音名，如 61 → C# */
function noteNameFromMidi(midi) {
  return SHARP_NAMES[((midi % 12) + 12) % 12]
}

/** MIDI 转音乐音符对象（复用 music.js 模型） */
function noteFromMidi(midi) {
  const octave = Math.floor(midi / 12) - 1
  const name = noteNameFromMidi(midi)
  return createNote(name[0], octave, name.length > 1 ? 1 : 0)
}

function buildQuestionId(mode, level) {
  questionSequence += 1
  return `ear-${mode}-lv${level}-${Date.now().toString(36)}-${questionSequence}`
}

/** 根据绝对半音距离返回音程名称 */
export function getIntervalName(semitones) {
  if (!Number.isInteger(semitones)) {
    throw new TypeError(`半音距离必须是整数：${String(semitones)}`)
  }
  const distance = Math.abs(semitones)
  if (distance > 12) {
    throw new RangeError(`半音距离超出 0~12：${String(semitones)}`)
  }
  return INTERVAL_NAMES[distance]
}

/** 判断两个音高的相对方向 */
export function getPitchDirection(firstMidi, secondMidi) {
  assertMidi(firstMidi, '第一个音 MIDI')
  assertMidi(secondMidi, '第二个音 MIDI')
  if (secondMidi > firstMidi) return 'up'
  if (secondMidi < firstMidi) return 'down'
  return 'same'
}

/** 获取当前模式与等级可用的答案选项 */
export function getEarAnswerOptions(mode, level) {
  assertMode(mode)
  assertLevel(level)

  if (mode === 'note') {
    return NOTE_OPTIONS[level].map((name) => ({ value: name, label: name }))
  }
  if (mode === 'interval') {
    return INTERVAL_DISTANCES[level].map((distance) => ({
      value: distance,
      label: getIntervalName(distance),
    }))
  }
  return DIRECTION_VALUES.map((value) => ({ value, label: DIRECTION_LABELS[value] }))
}

function generateNoteQuestion(level) {
  const midi = pick(NOTE_POOLS[level])
  return {
    id: buildQuestionId('note', level),
    mode: 'note',
    level,
    notes: [noteFromMidi(midi)],
    correctAnswer: noteNameFromMidi(midi),
  }
}

function generateIntervalQuestion(level) {
  const distance = pick(INTERVAL_DISTANCES[level])
  // Lv.1~Lv.3 原则上上行，Lv.4 随机上行或下行；纯一度不区分方向
  const descend = level === 4 && distance > 0 && Math.random() < 0.5

  let firstMidi
  let secondMidi
  if (distance === 0) {
    firstMidi = randomInt(LOW_MIDI, HIGH_MIDI)
    secondMidi = firstMidi
  } else if (descend) {
    firstMidi = randomInt(LOW_MIDI + distance, HIGH_MIDI)
    secondMidi = firstMidi - distance
  } else {
    firstMidi = randomInt(LOW_MIDI, HIGH_MIDI - distance)
    secondMidi = firstMidi + distance
  }

  return {
    id: buildQuestionId('interval', level),
    mode: 'interval',
    level,
    notes: [noteFromMidi(firstMidi), noteFromMidi(secondMidi)],
    correctAnswer: distance,
  }
}

function generateDirectionQuestion(level) {
  const [minDistance, maxDistance] = DIRECTION_DISTANCE_RANGES[level]
  // 先随机答案类别，保证高、低、相同等概率
  const category = pick(DIRECTION_VALUES)

  let firstMidi
  let secondMidi
  if (category === 'same') {
    firstMidi = randomInt(LOW_MIDI, HIGH_MIDI)
    secondMidi = firstMidi
  } else {
    const distance = randomInt(minDistance, maxDistance)
    if (category === 'up') {
      firstMidi = randomInt(LOW_MIDI, HIGH_MIDI - distance)
      secondMidi = firstMidi + distance
    } else {
      firstMidi = randomInt(LOW_MIDI + distance, HIGH_MIDI)
      secondMidi = firstMidi - distance
    }
  }

  return {
    id: buildQuestionId('direction', level),
    mode: 'direction',
    level,
    notes: [noteFromMidi(firstMidi), noteFromMidi(secondMidi)],
    correctAnswer: category,
  }
}

/**
 * 生成听音题目
 * @param {{ mode: 'note'|'interval'|'direction', level: 1|2|3|4 }} options
 * @returns {{
 *   id: string,
 *   mode: string,
 *   level: number,
 *   notes: Array<{ step: string, octave: number, alter: number, midi: number }>,
 *   correctAnswer: string|number
 * }}
 */
export function generateEarQuestion({ mode, level } = {}) {
  assertMode(mode)
  assertLevel(level)

  if (mode === 'note') return generateNoteQuestion(level)
  if (mode === 'interval') return generateIntervalQuestion(level)
  return generateDirectionQuestion(level)
}

/** 从答案中取出可比较的值：支持基础类型、界面选项对象与音符对象 */
function extractAnswerValue(answer) {
  if (answer && typeof answer === 'object') {
    if ('value' in answer) return answer.value
    if (typeof answer.step === 'string') return formatNote(answer)
    if ('label' in answer) return answer.label
  }
  return answer
}

/** 解析音名到音级（0~11），支持等音异名与可选八度 */
function parseNoteName(text) {
  if (typeof text !== 'string') return null
  const match = /^([A-Ga-g])([#b♯♭]{0,2})(-?\d+)?$/.exec(text.trim())
  if (!match) return null

  let pitchClass = STEP_SEMITONES[match[1].toUpperCase()]
  for (const symbol of match[2]) {
    pitchClass += symbol === '#' || symbol === '♯' ? 1 : -1
  }
  return ((pitchClass % 12) + 12) % 12
}

/**
 * 统一判题
 * @param {{ mode: string, correctAnswer: string|number }} question
 * @param {string|number|object} answer
 * @returns {{ correct: boolean, correctAnswer: string|number, answerLabel: string }}
 */
export function checkEarAnswer(question, answer) {
  if (!question || typeof question !== 'object') {
    throw new TypeError('题目必须是对象')
  }
  const mode = assertMode(question.mode)
  const correctAnswer = question.correctAnswer
  const given = extractAnswerValue(answer)

  if (given === undefined || given === null) {
    throw new TypeError('答案不能为空')
  }

  if (mode === 'note') {
    if (typeof correctAnswer !== 'string') {
      throw new TypeError('单音题 correctAnswer 必须是音名')
    }
    const expected = parseNoteName(correctAnswer)
    const actual = parseNoteName(typeof given === 'string' ? given : '')
    return {
      correct: expected !== null && actual !== null && expected === actual,
      correctAnswer,
      answerLabel: correctAnswer,
    }
  }

  if (mode === 'interval') {
    if (!Number.isInteger(correctAnswer)) {
      throw new TypeError('音程题 correctAnswer 必须是整数半音距离')
    }
    const raw = typeof given === 'number' ? given : String(given).trim()
    const value = raw === '' ? Number.NaN : Number(raw)
    return {
      correct: Number.isInteger(value) && value === correctAnswer,
      correctAnswer,
      answerLabel: getIntervalName(correctAnswer),
    }
  }

  if (!DIRECTION_VALUES.includes(correctAnswer)) {
    throw new TypeError('方向题 correctAnswer 必须是 up、down 或 same')
  }
  const value = typeof given === 'string' ? given.trim().toLowerCase() : given
  return {
    correct: value === correctAnswer,
    correctAnswer,
    answerLabel: DIRECTION_LABELS[correctAnswer],
  }
}
