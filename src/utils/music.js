/**
 * 乐理与五线谱坐标核心模块。
 *
 * 音符模型：{ step, octave, alter, midi }
 * - 自然音顺序：C D E F G A B，对应半音偏移 [0, 2, 4, 5, 7, 9, 11]
 * - midi = (octave + 1) * 12 + 半音偏移 + alter
 * - 自然音级索引 diatonicIndex = octave * 7 + stepIndex
 * - 纵坐标 Y = bottomY - (diatonicIndex - 底线索引) * lineSpacing / 2
 *   高音谱号底线 E4（索引 30），低音谱号底线 G2（索引 18）
 */

const NATURAL_STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
const SEMITONE_OFFSETS = [0, 2, 4, 5, 7, 9, 11]
const MAX_ALTER = 2

/** 谱号配置：底线自然音级索引 */
const CLEF_CONFIG = {
  treble: { bottomDiatonic: 30 }, // E4 = 4 * 7 + 2
  bass: { bottomDiatonic: 18 }, // G2 = 2 * 7 + 4
}

/**
 * 难度规则（偏移量以底线自然音级为 0）：
 * - Lv.1 底线至顶线（0 ~ 8）
 * - Lv.2 上下各两条加线（-4 ~ 12）
 * - Lv.3 扩展音域 + 常见升降音
 * - Lv.4 扩展音域，双音，按从左到右顺序作答
 */
const LEVEL_RULES = {
  1: { lowOffset: 0, highOffset: 8, withAccidentals: false, noteCount: 1 },
  2: { lowOffset: -4, highOffset: 12, withAccidentals: false, noteCount: 1 },
  3: { lowOffset: -4, highOffset: 12, withAccidentals: true, noteCount: 1 },
  4: { lowOffset: -4, highOffset: 12, withAccidentals: false, noteCount: 2 },
}

/** 单音题可选的升降变化（自然音、升号、降号） */
const ALTER_CHOICES = [0, 1, -1]

function stepIndexOf(step) {
  const normalized = typeof step === 'string' ? step.trim().toUpperCase() : ''
  return NATURAL_STEPS.indexOf(normalized)
}

function assertClef(clef) {
  const config = CLEF_CONFIG[clef]
  if (!config) {
    throw new RangeError(`不支持的谱号：${String(clef)}`)
  }
  return config
}

function assertLayout(bottomY, lineSpacing) {
  if (typeof bottomY !== 'number' || !Number.isFinite(bottomY)) {
    throw new TypeError(`bottomY 必须是有限数值：${String(bottomY)}`)
  }
  if (typeof lineSpacing !== 'number' || !Number.isFinite(lineSpacing) || lineSpacing <= 0) {
    throw new RangeError(`lineSpacing 必须是正数：${String(lineSpacing)}`)
  }
}

/** 校验传入的音符对象，返回规范化后的字段与自然音级序号 */
function assertNote(note) {
  if (!note || typeof note !== 'object') {
    throw new TypeError('音符必须是对象')
  }
  const stepIndex = stepIndexOf(note.step)
  if (stepIndex === -1) {
    throw new RangeError(`非法音名：${String(note.step)}`)
  }
  if (!Number.isInteger(note.octave)) {
    throw new TypeError(`非法八度：${String(note.octave)}`)
  }
  if (!Number.isInteger(note.alter) || Math.abs(note.alter) > MAX_ALTER) {
    throw new RangeError(`非法升降记号：${String(note.alter)}`)
  }
  return {
    step: NATURAL_STEPS[stepIndex],
    stepIndex,
    octave: note.octave,
    alter: note.alter,
  }
}

/**
 * 构造并校验音符对象。
 * @param {string} step 音名 C~B
 * @param {number} octave 八度（整数）
 * @param {number} [alter=0] 升降记号，正数升号、负数降号
 * @returns {{ step: string, octave: number, alter: number, midi: number }}
 */
export function createNote(step, octave, alter = 0) {
  if (typeof step !== 'string') {
    throw new TypeError(`音名必须是字符串：${String(step)}`)
  }
  const normalizedStep = step.trim().toUpperCase()
  const stepIndex = stepIndexOf(normalizedStep)
  if (stepIndex === -1) {
    throw new RangeError(`非法音名：${step}`)
  }
  if (!Number.isInteger(octave)) {
    throw new TypeError(`非法八度：${String(octave)}`)
  }
  if (!Number.isInteger(alter) || Math.abs(alter) > MAX_ALTER) {
    throw new RangeError(`非法升降记号：${String(alter)}`)
  }

  const midi = (octave + 1) * 12 + SEMITONE_OFFSETS[stepIndex] + alter
  if (midi < 0 || midi > 127) {
    throw new RangeError(`MIDI 超出 0~127 范围：${midi}`)
  }

  return { step: normalizedStep, octave, alter, midi }
}

/**
 * 自然音级索引：octave * 7 + stepIndex（升降记号不影响）。
 * @param {{ step: string, octave: number, alter: number }} note
 * @returns {number}
 */
export function getDiatonicIndex(note) {
  const { octave, stepIndex } = assertNote(note)
  return octave * 7 + stepIndex
}

/**
 * 计算音符在 SVG 中的纵坐标。
 * Y = bottomY - (diatonicIndex - 底线索引) * lineSpacing / 2
 * @param {{ step: string, octave: number, alter: number }} note
 * @param {'treble'|'bass'} clef
 * @param {number} [bottomY=120] 五线谱底线纵坐标
 * @param {number} [lineSpacing=20] 线间距
 * @returns {number}
 */
export function getNoteY(note, clef, bottomY = 120, lineSpacing = 20) {
  const { bottomDiatonic } = assertClef(clef)
  assertLayout(bottomY, lineSpacing)
  const diatonicIndex = getDiatonicIndex(note)
  return bottomY - ((diatonicIndex - bottomDiatonic) * lineSpacing) / 2
}

/**
 * 返回目标音符所需的全部加线纵坐标。
 * 从五线谱最外侧的线开始，每隔两个自然音级判断一次，直到覆盖音符位置。
 * 返回数组按纵坐标升序（画布从上到下）排列。
 * @param {{ step: string, octave: number, alter: number }} note
 * @param {'treble'|'bass'} clef
 * @param {number} [bottomY=120]
 * @param {number} [lineSpacing=20]
 * @returns {number[]}
 */
export function getLedgerLines(note, clef, bottomY = 120, lineSpacing = 20) {
  const { bottomDiatonic } = assertClef(clef)
  assertLayout(bottomY, lineSpacing)
  const diatonicIndex = getDiatonicIndex(note)

  const lineIndices = []
  // 上方加线：从底线上方第 10 个自然音级（第一条加线）开始
  for (let index = bottomDiatonic + 10; index <= diatonicIndex; index += 2) {
    lineIndices.push(index)
  }
  // 下方加线：从底线下方第 2 个自然音级（第一条加线）开始
  for (let index = bottomDiatonic - 2; index >= diatonicIndex; index -= 2) {
    lineIndices.push(index)
  }

  return lineIndices
    .map((index) => bottomY - ((index - bottomDiatonic) * lineSpacing) / 2)
    .sort((a, b) => a - b)
}

/**
 * 格式化音名，如 C、C#、Db；includeOctave 为 true 时附带八度（C#4）。
 * @param {{ step: string, octave: number, alter: number }} note
 * @param {boolean} [includeOctave=false]
 * @returns {string}
 */
export function formatNote(note, includeOctave = false) {
  const { step, octave, alter } = assertNote(note)
  const accidental = alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter)
  return includeOctave ? `${step}${accidental}${octave}` : `${step}${accidental}`
}

/** 由自然音级索引反推音名与八度 */
function diatonicToNoteParts(diatonicIndex) {
  const stepIndex = ((diatonicIndex % 7) + 7) % 7
  const octave = Math.floor(diatonicIndex / 7)
  return { step: NATURAL_STEPS[stepIndex], octave }
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)]
}

let questionSequence = 0

function buildQuestionId(clef, level) {
  questionSequence += 1
  return `staff-${clef}-lv${level}-${Date.now().toString(36)}-${questionSequence}`
}

/**
 * 生成识谱题目。
 * @param {{ clef: 'treble'|'bass', level: 1|2|3|4 }} options
 * @returns {{
 *   id: string,
 *   clef: 'treble'|'bass',
 *   level: number,
 *   notes: Array<{ step: string, octave: number, alter: number, midi: number }>,
 *   correctAnswers: string[]
 * }}
 */
export function generateStaffQuestion({ clef, level } = {}) {
  const { bottomDiatonic } = assertClef(clef)
  if (!Number.isInteger(level) || !LEVEL_RULES[level]) {
    throw new RangeError(`非法难度等级：${String(level)}`)
  }

  const rule = LEVEL_RULES[level]
  const notes = []
  for (let count = 0; count < rule.noteCount; count += 1) {
    const offset = rule.lowOffset + Math.floor(Math.random() * (rule.highOffset - rule.lowOffset + 1))
    const { step, octave } = diatonicToNoteParts(bottomDiatonic + offset)
    const alter = rule.withAccidentals ? pickRandom(ALTER_CHOICES) : 0
    notes.push(createNote(step, octave, alter))
  }

  return {
    id: buildQuestionId(clef, level),
    clef,
    level,
    notes,
    // 答案不要求八度，但保留升降记号
    correctAnswers: notes.map((note) => formatNote(note)),
  }
}

/** 归一化答案文本：去掉八度、统一升降记号符号与首字母大小写 */
function normalizeAnswerText(text) {
  const compact = String(text)
    .trim()
    .replace(/[♯＃]/g, '#')
    .replace(/[♭ｂ]/g, 'b')
    .replace(/-?\d+$/, '')
    .trim()
  if (!compact) return ''
  return compact.charAt(0).toUpperCase() + compact.slice(1)
}

/** 归一化单个答案：字符串、音符对象、界面选项对象 */
function normalizeAnswer(answer) {
  if (typeof answer === 'string') return normalizeAnswerText(answer)
  if (answer && typeof answer === 'object') {
    if (typeof answer.step === 'string') return normalizeAnswerText(formatNote(answer))
    if (typeof answer.value === 'string') return normalizeAnswerText(answer.value)
    if (typeof answer.label === 'string') return normalizeAnswerText(answer.label)
  }
  throw new TypeError(`无法识别的答案：${JSON.stringify(answer)}`)
}

/** 归一化答案列表：单值按一个答案处理，数组按顺序逐项处理 */
function normalizeAnswerList(answers) {
  if (Array.isArray(answers)) {
    return answers.map(normalizeAnswer)
  }
  if (typeof answers === 'string' || (answers && typeof answers === 'object')) {
    return [normalizeAnswer(answers)]
  }
  throw new TypeError(`答案必须是字符串、音符对象或它们的数组：${String(answers)}`)
}

/**
 * 判断答案是否正确（逐项按顺序比较，忽略八度，区分升降记号）。
 * @param {{ correctAnswers: string[] }} question
 * @param {string|Array<string|object>|object} answers 单音题可传单个答案，双音题需按顺序传数组
 * @returns {{ correct: boolean, answerLabel: string, correctAnswers: string[] }}
 */
export function checkStaffAnswer(question, answers) {
  if (!question || !Array.isArray(question.correctAnswers)) {
    throw new TypeError('题目对象缺少 correctAnswers 数组')
  }

  const expected = question.correctAnswers.map((answer) => normalizeAnswerText(answer))
  const given = normalizeAnswerList(answers)
  const correct = given.length === expected.length && given.every((value, index) => value === expected[index])

  return {
    correct,
    answerLabel: question.correctAnswers.join(' '),
    correctAnswers: [...question.correctAnswers],
  }
}

/* ------------------------------------------------------------------------- *
 * 界面层使用的选项文案
 * ------------------------------------------------------------------------- */

/** 谱号选项（界面文案） */
export const CLEF_OPTIONS = [
  { value: 'treble', label: '高音谱号' },
  { value: 'bass', label: '低音谱号' },
]
