/**
 * 五线谱渲染几何层：把 music.js 的音符坐标转换为可直接绘制在 SVG 上的几何数据。
 * 所有定位计算集中在此，模板只做数据绑定。
 *
 * 局部坐标系：五线谱底线 y = 0，顶线 y = -80，线间距 20。
 */
import { createNote, getDiatonicIndex, getLedgerLines, getNoteY } from './music.js'
import { CLEF_BOXES, CLEF_PATHS } from './clefPaths.js'

export const STAFF_LINE_SPACING = 20
export const STAFF_LINE_COUNT = 5
export const STAFF_BOTTOM_Y = 0
export const STAFF_WIDTH = 320

export const HEAD_RX = 9.5
export const HEAD_RY = 6.8
export const HEAD_ROTATION = -20

export const STEM_LENGTH = 3.5 * STAFF_LINE_SPACING
export const STEM_OFFSET_X = 8.6
export const STEM_STROKE_WIDTH = 1.6

export const LEDGER_HALF_WIDTH = 14
export const ACCIDENTAL_OFFSET_X = 28
export const ACCIDENTAL_HALF_WIDTH = 8
export const ACCIDENTAL_HALF_HEIGHT = 15

/** 升降号字形（以音符位置为原点的本地路径，描边绘制） */
export const ACCIDENTAL_PATHS = {
  sharp: 'M -4 -13 V 13 M 4 -13 V 13 M -7 -4.5 L 7 -8 M -7 8 L 7 4.5',
  flat: 'M -1 -16 V 12 M -1 -1 C 6 0 8 5 4.5 8.5 C 2 11 0 11.5 -1 11.5',
}

const VIEW_PADDING = 14
const NOTE_SINGLE_X = 190
const NOTE_MULTI_X = 150
const NOTE_GAP_X = 88

/** 各谱号底线对应的音符（高音谱号 E4，低音谱号 G2） */
const BOTTOM_LINE_NOTE = {
  treble: { step: 'E', octave: 4 },
  bass: { step: 'G', octave: 2 },
}

/** 第三线（中间线）相对底线的自然音级偏移 */
const MIDDLE_LINE_OFFSET = 4

const round2 = (value) => Math.round(value * 100) / 100

function assertClef(clef) {
  const bottomNote = BOTTOM_LINE_NOTE[clef]
  if (!bottomNote || !CLEF_PATHS[clef]) {
    throw new RangeError(`不支持的谱号：${String(clef)}`)
  }
  return bottomNote
}

function buildNoteItem(note, index, clef, bottomDiatonic, startX) {
  const x = startX + index * NOTE_GAP_X
  const y = getNoteY(note, clef, STAFF_BOTTOM_Y, STAFF_LINE_SPACING)
  const diatonicIndex = getDiatonicIndex(note)
  const stemDown = diatonicIndex >= bottomDiatonic + MIDDLE_LINE_OFFSET
  const stemX = x + (stemDown ? -STEM_OFFSET_X : STEM_OFFSET_X)
  const stemEndY = stemDown ? y + STEM_LENGTH : y - STEM_LENGTH

  return {
    x,
    y,
    stemDirection: stemDown ? 'down' : 'up',
    stem: { x: stemX, y1: y, y2: stemEndY },
    ledgerLines: getLedgerLines(note, clef, STAFF_BOTTOM_Y, STAFF_LINE_SPACING),
    ledgerX1: x - LEDGER_HALF_WIDTH,
    ledgerX2: x + LEDGER_HALF_WIDTH,
    accidental:
      note.alter === 0
        ? null
        : {
            kind: note.alter > 0 ? 'sharp' : 'flat',
            path: note.alter > 0 ? ACCIDENTAL_PATHS.sharp : ACCIDENTAL_PATHS.flat,
            x: x - ACCIDENTAL_OFFSET_X,
            y,
          },
  }
}

/**
 * 构建一道识谱题目的绘制几何。
 * @param {{ clef: 'treble'|'bass', notes: Array<object> }} question
 * @returns {{
 *   viewBox: string,
 *   width: number,
 *   height: number,
 *   staffLines: number[],
 *   staffX1: number,
 *   staffX2: number,
 *   clefPath: string,
 *   noteItems: Array<object>
 * }}
 */
export function buildStaffGeometry(question) {
  if (!question || typeof question !== 'object') {
    throw new TypeError('题目必须是对象')
  }
  const { clef, notes } = question
  const bottomNote = assertClef(clef)
  if (!Array.isArray(notes) || notes.length === 0) {
    throw new TypeError('题目 notes 必须是非空数组')
  }

  const bottomDiatonic = getDiatonicIndex(createNote(bottomNote.step, bottomNote.octave))
  const startX = notes.length === 1 ? NOTE_SINGLE_X : NOTE_MULTI_X
  const noteItems = notes.map((note, index) => buildNoteItem(note, index, clef, bottomDiatonic, startX))

  const staffTopY = STAFF_BOTTOM_Y - (STAFF_LINE_COUNT - 1) * STAFF_LINE_SPACING
  const staffLines = Array.from(
    { length: STAFF_LINE_COUNT },
    (_, index) => STAFF_BOTTOM_Y - index * STAFF_LINE_SPACING,
  )

  const clefBox = CLEF_BOXES[clef]
  const yCandidates = [STAFF_BOTTOM_Y, staffTopY, clefBox.minY, clefBox.maxY]
  for (const item of noteItems) {
    yCandidates.push(item.y - HEAD_RY, item.y + HEAD_RY, item.stem.y2)
    yCandidates.push(...item.ledgerLines)
    if (item.accidental) {
      yCandidates.push(
        item.accidental.y - ACCIDENTAL_HALF_HEIGHT,
        item.accidental.y + ACCIDENTAL_HALF_HEIGHT,
      )
    }
  }

  const minY = scoreMin(yCandidates) - VIEW_PADDING
  const maxY = scoreMax(yCandidates) + VIEW_PADDING

  return {
    viewBox: `0 ${round2(minY)} ${STAFF_WIDTH} ${round2(maxY - minY)}`,
    width: STAFF_WIDTH,
    height: round2(maxY - minY),
    staffLines,
    staffX1: 0,
    staffX2: STAFF_WIDTH,
    clefPath: CLEF_PATHS[clef],
    noteItems,
  }
}

function scoreMin(values) {
  return Math.min(...values)
}

function scoreMax(values) {
  return Math.max(...values)
}
