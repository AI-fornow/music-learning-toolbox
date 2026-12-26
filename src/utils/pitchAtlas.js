/**
 * 音高图鉴数据层：复用 music.js 的音符模型与五线谱坐标算法、staffLayout.js 的谱面几何。
 * 仅提供查询数据，不产生任何答题记录或统计写入。
 */
import {
  createNote,
  formatNote,
  getDiatonicIndex,
  getLedgerLines,
  getNoteY,
} from './music.js'
import {
  STAFF_BOTTOM_Y,
  STAFF_LINE_SPACING,
  buildStaffGeometry,
} from './staffLayout.js'
import { midiToFrequency } from './audio.js'

export const ATLAS_CLEFS = ['treble', 'bass']

/** 各谱号默认展示音域（音高从低到高） */
export const ATLAS_RANGES = {
  treble: {
    min: { step: 'A', octave: 3 },
    max: { step: 'C', octave: 6 },
  },
  bass: {
    min: { step: 'C', octave: 2 },
    max: { step: 'E', octave: 4 },
  },
}

export const ATLAS_STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
export const ATLAS_OCTAVES = [1, 2, 3, 4, 5, 6, 7]

export const ATLAS_ALTER_OPTIONS = [
  { value: -1, label: '降音', symbol: '♭' },
  { value: 0, label: '自然音', symbol: '' },
  { value: 1, label: '升音', symbol: '♯' },
]

export const ATLAS_GROUPS = [
  { id: 'below', label: '五线谱下方' },
  { id: 'inside', label: '五线谱内部' },
  { id: 'above', label: '五线谱上方' },
]

const SOLFEGE = {
  C: 'Do',
  D: 'Re',
  E: 'Mi',
  F: 'Fa',
  G: 'Sol',
  A: 'La',
  B: 'Si',
}

const CLEF_BOTTOM_NOTES = {
  treble: { step: 'E', octave: 4 },
  bass: { step: 'G', octave: 2 },
}

/** 五线谱覆盖的自然音级跨度：底线到顶线为 8 个自然音级 */
const STAFF_DIATONIC_SPAN = 8

function assertClef(clef) {
  if (!ATLAS_CLEFS.includes(clef)) {
    throw new RangeError(`不支持的谱号：${String(clef)}`)
  }
  return clef
}

function normalizeNote(note) {
  if (!note || typeof note !== 'object') {
    throw new TypeError('音符必须是对象')
  }
  return createNote(note.step, note.octave, note.alter ?? 0)
}

function getClefBottomDiatonic(clef) {
  const bottom = CLEF_BOTTOM_NOTES[clef]
  return getDiatonicIndex(createNote(bottom.step, bottom.octave, 0))
}

/** 按谱面位置把音符分为五线谱下方、内部、上方 */
export function getAtlasGroup(noteInput, clef) {
  assertClef(clef)
  const note = normalizeNote(noteInput)
  const diatonic = getDiatonicIndex(note)
  const bottom = getClefBottomDiatonic(clef)
  if (diatonic < bottom) return 'below'
  if (diatonic > bottom + STAFF_DIATONIC_SPAN) return 'above'
  return 'inside'
}

/** 唱名：自然音 Do / Re / Mi / Fa / Sol / La / Si，升降音带前缀 */
export function getSolfeggio(noteInput) {
  const note = normalizeNote(noteInput)
  const base = SOLFEGE[note.step]
  if (note.alter > 0) return `${'升'.repeat(note.alter)}${base}`
  if (note.alter < 0) return `${'降'.repeat(-note.alter)}${base}`
  return base
}

/** 实际频率（Hz），按 MIDI 音高十二平均律计算，升降音使用各自 MIDI */
export function getNoteFrequency(noteInput) {
  const note = normalizeNote(noteInput)
  return midiToFrequency(note.midi)
}

/** 频率显示文本，最多两位小数，例如 261.63 Hz / 440 Hz */
export function formatFrequency(noteInput) {
  const frequency = getNoteFrequency(noteInput)
  return `${Number(frequency.toFixed(2))} Hz`
}

export function getAccidentalLabel(alter) {
  if (alter > 0) return alter === 1 ? '升号' : '重升号'
  if (alter < 0) return alter === -1 ? '降号' : '重降号'
  return '自然音'
}

export function getAccidentalKind(alter) {
  if (alter > 0) return 'sharp'
  if (alter < 0) return 'flat'
  return 'natural'
}

/** 默认音域文本，例如 A3～C6 */
export function getAtlasRangeLabel(clef) {
  assertClef(clef)
  const { min, max } = ATLAS_RANGES[clef]
  return `${min.step}${min.octave}～${max.step}${max.octave}`
}

/** 构建小型五线谱几何（复用 staffLayout，自动扩展 viewBox 不裁切） */
export function buildAtlasGeometry(noteInput, clef) {
  assertClef(clef)
  const note = normalizeNote(noteInput)
  return buildStaffGeometry({ clef, notes: [note] })
}

/**
 * 构建单个音符的图鉴条目：音名、唱名、MIDI、频率、谱面几何与加线。
 * 升降音 MIDI / 频率不同，但纵坐标与加线仍按自然音级计算。
 */
export function buildAtlasCard(noteInput, clef) {
  assertClef(clef)
  const note = normalizeNote(noteInput)
  const name = formatNote(note, true)
  const y = getNoteY(note, clef, STAFF_BOTTOM_Y, STAFF_LINE_SPACING)
  const ledgerLines = getLedgerLines(note, clef, STAFF_BOTTOM_Y, STAFF_LINE_SPACING)
  const geometry = buildStaffGeometry({ clef, notes: [note] })

  return {
    id: `${clef}-${name}`,
    clef,
    note,
    name,
    pitchName: formatNote(note),
    solfege: getSolfeggio(note),
    midi: note.midi,
    frequency: getNoteFrequency(note),
    frequencyLabel: formatFrequency(note),
    accidentalLabel: getAccidentalLabel(note.alter),
    accidentalKind: getAccidentalKind(note.alter),
    y,
    ledgerLines,
    ledgerCount: ledgerLines.length,
    group: getAtlasGroup(note, clef),
    geometry,
  }
}

/**
 * 按默认音域生成分组音符卡片：下方 / 内部 / 上方，组内按音高从低到高排列。
 */
export function buildAtlasGroups(clef) {
  assertClef(clef)
  const { min, max } = ATLAS_RANGES[clef]
  const start = getDiatonicIndex(createNote(min.step, min.octave, 0))
  const end = getDiatonicIndex(createNote(max.step, max.octave, 0))

  const cards = []
  for (let diatonic = start; diatonic <= end; diatonic += 1) {
    const step = ATLAS_STEPS[((diatonic % 7) + 7) % 7]
    const octave = Math.floor(diatonic / 7)
    cards.push(buildAtlasCard(createNote(step, octave, 0), clef))
  }

  return ATLAS_GROUPS.map((group) => ({
    ...group,
    notes: cards.filter((card) => card.group === group.id),
  }))
}

/**
 * 音高查询：校验音名、八度、变化音与谱号，返回完整展示数据。
 * 超出默认图鉴音域时标记 isFar 并给出提示，几何仍会自动扩展避免裁切。
 */
export function buildAtlasQuery({ step, octave, alter = 0, clef } = {}) {
  assertClef(clef)

  if (typeof step !== 'string' || !ATLAS_STEPS.includes(step.trim().toUpperCase())) {
    throw new RangeError(`非法音名：${String(step)}`)
  }
  if (!Number.isInteger(octave) || octave < 1 || octave > 7) {
    throw new RangeError(`八度必须是 1~7 的整数：${String(octave)}`)
  }
  if (!Number.isInteger(alter) || Math.abs(alter) > 1) {
    throw new RangeError(`变化音必须是 -1、0 或 1：${String(alter)}`)
  }

  const normalizedStep = step.trim().toUpperCase()
  const note = createNote(normalizedStep, octave, alter)
  const card = buildAtlasCard(note, clef)

  const { min, max } = ATLAS_RANGES[clef]
  const minDiatonic = getDiatonicIndex(createNote(min.step, min.octave, 0))
  const maxDiatonic = getDiatonicIndex(createNote(max.step, max.octave, 0))
  const diatonic = getDiatonicIndex(note)
  const isFar = diatonic < minDiatonic || diatonic > maxDiatonic
  const rangeLabel = getAtlasRangeLabel(clef)

  return {
    ...card,
    rangeLabel,
    isFar,
    warning: isFar
      ? `音符位置较远：超出默认图鉴音域（${rangeLabel}），五线谱已自动扩展显示。`
      : '',
  }
}
