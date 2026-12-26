import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createNote } from './music.js'
import {
  ACCIDENTAL_HALF_WIDTH,
  HEAD_RX,
  STAFF_LINE_SPACING,
  STEM_LENGTH,
  buildStaffGeometry,
} from './staffLayout.js'

const trebleQuestion = (notes) => ({ id: 'q', clef: 'treble', level: 1, notes, correctAnswers: [] })

test('五条谱线线间距为 20', () => {
  const geometry = buildStaffGeometry(trebleQuestion([createNote('C', 4)]))
  assert.equal(geometry.staffLines.length, 5)
  assert.deepEqual(geometry.staffLines, [0, -20, -40, -60, -80])
  assert.equal(STAFF_LINE_SPACING, 20)
})

test('高音谱号 C4 纵坐标为 140 折算到局部坐标 20，并带一条加线', () => {
  const geometry = buildStaffGeometry(trebleQuestion([createNote('C', 4)]))
  const [note] = geometry.noteItems
  // 局部坐标底线为 0，故 140 - 120 = 20
  assert.equal(note.y, 20)
  assert.deepEqual(note.ledgerLines, [20])
  assert.equal(note.ledgerX1, note.x - 14)
  assert.equal(note.stemDirection, 'up')
})

test('高音谱号 A5 位于上方加线，符干向下', () => {
  const geometry = buildStaffGeometry(trebleQuestion([createNote('A', 5)]))
  const [note] = geometry.noteItems
  assert.equal(note.y, -100)
  assert.deepEqual(note.ledgerLines, [-100])
  assert.equal(note.stemDirection, 'down')
  assert.equal(note.stem.y2, -100 + STEM_LENGTH)
})

test('符干方向：第三线及以上向下，否则向上', () => {
  const cases = [
    ['E', 4, 'up'],
    ['A', 4, 'up'],
    ['B', 4, 'down'],
    ['C', 5, 'down'],
  ]
  for (const [step, octave, expected] of cases) {
    const geometry = buildStaffGeometry(trebleQuestion([createNote(step, octave)]))
    assert.equal(
      geometry.noteItems[0].stemDirection,
      expected,
      `${step}${octave} 符干方向应为 ${expected}`,
    )
  }
})

test('上方音符符干起点为音头中心，终点向上延伸', () => {
  const geometry = buildStaffGeometry(trebleQuestion([createNote('E', 4)]))
  const [note] = geometry.noteItems
  assert.equal(note.stem.y1, note.y)
  assert.equal(note.stem.y2, note.y - STEM_LENGTH)
  assert.equal(note.stem.x, note.x + 8.6)
})

test('升降号绘制在音头左侧且不与音头重叠', () => {
  const sharpGeometry = buildStaffGeometry(trebleQuestion([createNote('C', 4, 1)]))
  const sharp = sharpGeometry.noteItems[0]
  assert.equal(sharp.accidental.kind, 'sharp')
  assert.ok(sharp.accidental.x + ACCIDENTAL_HALF_WIDTH < sharp.x - HEAD_RX)
  assert.equal(sharp.accidental.y, sharp.y)

  const flatGeometry = buildStaffGeometry(trebleQuestion([createNote('D', 4, -1)]))
  const flat = flatGeometry.noteItems[0]
  assert.equal(flat.accidental.kind, 'flat')
  assert.ok(flat.accidental.x + ACCIDENTAL_HALF_WIDTH < flat.x - HEAD_RX)

  // 升降号不影响纵坐标
  assert.equal(sharp.y, buildStaffGeometry(trebleQuestion([createNote('C', 4)])).noteItems[0].y)
})

test('自然音不绘制升降号', () => {
  const geometry = buildStaffGeometry(trebleQuestion([createNote('C', 4)]))
  assert.equal(geometry.noteItems[0].accidental, null)
})

test('双音按 notes 顺序从左到右排列', () => {
  const geometry = buildStaffGeometry(
    trebleQuestion([createNote('C', 4), createNote('E', 4, -1)]),
  )
  assert.equal(geometry.noteItems.length, 2)
  const [first, second] = geometry.noteItems
  assert.ok(first.x < second.x)
  assert.equal(second.x - first.x, 88)
  assert.deepEqual(
    geometry.noteItems.map((item) => item.y),
    [20, 0],
  )
})

test('低音谱号坐标基于 G2 底线', () => {
  const geometry = buildStaffGeometry({
    id: 'q',
    clef: 'bass',
    level: 1,
    notes: [createNote('G', 2)],
    correctAnswers: [],
  })
  assert.equal(geometry.noteItems[0].y, 0)
  assert.equal(geometry.noteItems[0].stemDirection, 'up')
  assert.match(geometry.clefPath, /^M 12\.00/)
})

test('viewBox 覆盖谱号、加线与符干', () => {
  const geometry = buildStaffGeometry(trebleQuestion([createNote('C', 6)]))
  const [minY, , height] = geometry.viewBox.split(' ').map(Number).slice(1)
  assert.equal(height, geometry.height)
  assert.ok(minY <= -80, 'viewBox 上边界需覆盖顶线')
  assert.ok(minY + height >= 0, 'viewBox 下边界需覆盖底线')

  for (const item of geometry.noteItems) {
    assert.ok(item.y >= minY && item.y <= minY + height)
    assert.ok(item.stem.y2 >= minY && item.stem.y2 <= minY + height)
    for (const ledgerY of item.ledgerLines) {
      assert.ok(ledgerY >= minY && ledgerY <= minY + height)
    }
  }
})

test('非法题目抛错', () => {
  assert.throws(() => buildStaffGeometry(null), TypeError)
  assert.throws(() => buildStaffGeometry({ clef: 'treble' }), TypeError)
  assert.throws(() => buildStaffGeometry({ clef: 'treble', notes: [] }), TypeError)
  assert.throws(() => buildStaffGeometry({ clef: 'alto', notes: [createNote('C', 4)] }), RangeError)
})
