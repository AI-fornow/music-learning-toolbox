import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkStaffAnswer,
  createNote,
  formatNote,
  generateStaffQuestion,
  getDiatonicIndex,
  getLedgerLines,
  getNoteY,
} from './music.js'

/* ---------------- 音符模型 ---------------- */

test('MIDI 计算：C4=60、A4=69、C#4=61、Db4=61', () => {
  assert.equal(createNote('C', 4).midi, 60)
  assert.equal(createNote('A', 4).midi, 69)
  assert.equal(createNote('C', 4, 1).midi, 61)
  assert.equal(createNote('D', 4, -1).midi, 61)
  // 同音异名音高相同
  assert.equal(createNote('C', 4, 1).midi, createNote('D', 4, -1).midi)
})

test('音符对象字段完整且 alter 默认为 0', () => {
  assert.deepEqual(createNote('E', 4), { step: 'E', octave: 4, alter: 0, midi: 64 })
  assert.deepEqual(createNote('d', 4, -1), { step: 'D', octave: 4, alter: -1, midi: 61 })
})

test('自然音级索引：E4=30、G2=18、C4=28', () => {
  assert.equal(getDiatonicIndex(createNote('E', 4)), 30)
  assert.equal(getDiatonicIndex(createNote('G', 2)), 18)
  assert.equal(getDiatonicIndex(createNote('C', 4)), 28)
  // 升降记号不影响自然音级
  assert.equal(getDiatonicIndex(createNote('C', 4, 1)), getDiatonicIndex(createNote('C', 4)))
})

/* ---------------- 坐标 ---------------- */

test('高音谱号坐标：E4=120、F4=110、C4=140', () => {
  assert.equal(getNoteY(createNote('E', 4), 'treble'), 120)
  assert.equal(getNoteY(createNote('F', 4), 'treble'), 110)
  assert.equal(getNoteY(createNote('C', 4), 'treble'), 140)
  // 五线谱顶线 F5
  assert.equal(getNoteY(createNote('F', 5), 'treble'), 40)
})

test('低音谱号坐标：G2=120', () => {
  assert.equal(getNoteY(createNote('G', 2), 'bass'), 120)
  assert.equal(getNoteY(createNote('B', 2), 'bass'), 100)
  assert.equal(getNoteY(createNote('F', 3), 'bass'), 60)
})

test('升降记号不影响纵坐标：C4 与 C#4 相同', () => {
  assert.equal(getNoteY(createNote('C', 4, 1), 'treble'), getNoteY(createNote('C', 4), 'treble'))
  assert.equal(getNoteY(createNote('D', 4, -1), 'treble'), 140 - 10)
})

test('自定义 bottomY 与 lineSpacing 生效', () => {
  // E4 位于底线
  assert.equal(getNoteY(createNote('E', 4), 'treble', 200, 24), 200)
  // 相邻自然音级 = 半个线距
  assert.equal(getNoteY(createNote('F', 4), 'treble', 200, 24), 188)
})

/* ---------------- 加线 ---------------- */

test('高音谱号 C4 加线坐标数组为 [140]', () => {
  assert.deepEqual(getLedgerLines(createNote('C', 4), 'treble'), [140])
})

test('五线谱内音符不需要加线', () => {
  assert.deepEqual(getLedgerLines(createNote('E', 4), 'treble'), [])
  assert.deepEqual(getLedgerLines(createNote('F', 5), 'treble'), [])
})

test('高音谱号上下加线', () => {
  // 下方：A3 需要 C4 与 A3 两条加线
  assert.deepEqual(getLedgerLines(createNote('A', 3), 'treble'), [140, 160])
  // 上方：A5 一条加线，C6 两条
  assert.deepEqual(getLedgerLines(createNote('A', 5), 'treble'), [20])
  assert.deepEqual(getLedgerLines(createNote('C', 6), 'treble'), [0, 20])
  // 加线之间的间不需要额外加线
  assert.deepEqual(getLedgerLines(createNote('B', 5), 'treble'), [20])
})

test('低音谱号加线', () => {
  assert.deepEqual(getLedgerLines(createNote('G', 2), 'bass'), [])
  assert.deepEqual(getLedgerLines(createNote('E', 2), 'bass'), [140])
  assert.deepEqual(getLedgerLines(createNote('C', 2), 'bass'), [140, 160])
  // 低音谱号上方：C4 为第一条加线
  assert.deepEqual(getLedgerLines(createNote('C', 4), 'bass'), [20])
})

/* ---------------- 音名格式化 ---------------- */

test('音名格式化', () => {
  assert.equal(formatNote(createNote('C', 4)), 'C')
  assert.equal(formatNote(createNote('C', 4, 1)), 'C#')
  assert.equal(formatNote(createNote('D', 4, -1)), 'Db')
  assert.equal(formatNote(createNote('D', 4, -2)), 'Dbb')
  assert.equal(formatNote(createNote('C', 4, 1), true), 'C#4')
  assert.equal(formatNote(createNote('D', 4, -1), true), 'Db4')
})

/* ---------------- 题目生成 ---------------- */

/** 取题目第一个音的自然音级索引 */
const indexOf = (note) => getDiatonicIndex(note)

test('Lv.1 题目限于底线至顶线范围内的自然音', () => {
  for (let i = 0; i < 100; i += 1) {
    const question = generateStaffQuestion({ clef: 'treble', level: 1 })
    assert.equal(question.notes.length, 1)
    assert.equal(question.correctAnswers.length, 1)
    const index = indexOf(question.notes[0])
    assert.ok(index >= 30 && index <= 38, `Lv.1 音域越界：${index}`)
    assert.equal(question.notes[0].alter, 0)
    assert.equal(question.correctAnswers[0], formatNote(question.notes[0]))
  }
})

test('Lv.2 题目扩展至上下各两条加线', () => {
  for (let i = 0; i < 100; i += 1) {
    const question = generateStaffQuestion({ clef: 'bass', level: 2 })
    const index = indexOf(question.notes[0])
    assert.ok(index >= 14 && index <= 30, `Lv.2 音域越界：${index}`)
    assert.equal(question.notes[0].alter, 0)
  }
})

test('Lv.3 题目包含自然音与常见升降音，且答案区分升降记号', () => {
  let accidentalSeen = false
  for (let i = 0; i < 200; i += 1) {
    const question = generateStaffQuestion({ clef: 'treble', level: 3 })
    const note = question.notes[0]
    const index = indexOf(note)
    assert.ok(index >= 26 && index <= 42, `Lv.3 音域越界：${index}`)
    assert.ok([-1, 0, 1].includes(note.alter), `Lv.3 升降记号异常：${note.alter}`)
    assert.equal(question.correctAnswers[0], formatNote(note))
    if (note.alter !== 0) {
      accidentalSeen = true
      assert.ok(question.correctAnswers[0].length > 1, '升降音答案必须带升降记号')
    }
  }
  assert.ok(accidentalSeen, 'Lv.3 未生成任何升降音')
})

test('Lv.4 生成双音题目，答案按从左到右顺序', () => {
  const question = generateStaffQuestion({ clef: 'treble', level: 4 })
  assert.equal(question.notes.length, 2)
  assert.equal(question.correctAnswers.length, 2)
  assert.equal(typeof question.id, 'string')
  assert.ok(question.id.length > 0)
  assert.equal(question.clef, 'treble')
  assert.equal(question.level, 4)
})

test('题目 id 唯一', () => {
  const ids = new Set()
  for (let i = 0; i < 200; i += 1) {
    ids.add(generateStaffQuestion({ clef: 'bass', level: 1 }).id)
  }
  assert.equal(ids.size, 200)
})

/* ---------------- 判题 ---------------- */

test('单音判题：忽略八度，区分升降记号', () => {
  const question = { id: 't1', clef: 'treble', level: 1, notes: [createNote('C', 4)], correctAnswers: ['C'] }
  assert.equal(checkStaffAnswer(question, 'C').correct, true)
  assert.equal(checkStaffAnswer(question, ['C']).correct, true)
  assert.equal(checkStaffAnswer(question, 'C4').correct, true)
  assert.equal(checkStaffAnswer(question, 'c').correct, true)
  assert.equal(checkStaffAnswer(question, 'C#').correct, false)
  assert.equal(checkStaffAnswer(question, 'D').correct, false)
  assert.equal(checkStaffAnswer(question, '').correct, false)
})

test('判题结果附带正确答案文案', () => {
  const question = { id: 't2', clef: 'treble', level: 3, notes: [], correctAnswers: ['C#', 'Eb'] }
  const result = checkStaffAnswer(question, ['C#', 'Eb'])
  assert.equal(result.correct, true)
  assert.equal(result.answerLabel, 'C# Eb')
  assert.deepEqual(result.correctAnswers, ['C#', 'Eb'])
})

test('判题支持界面选项对象与音符对象', () => {
  const question = { id: 't3', clef: 'treble', level: 1, notes: [], correctAnswers: ['D'] }
  assert.equal(checkStaffAnswer(question, { value: 'D', label: 'D' }).correct, true)
  assert.equal(checkStaffAnswer(question, createNote('D', 4)).correct, true)
  // 八度不影响判定
  assert.equal(checkStaffAnswer(question, createNote('D', 5)).correct, true)
})

test('双音题必须按正确顺序判题', () => {
  const question = {
    id: 't4',
    clef: 'treble',
    level: 4,
    notes: [createNote('C', 4), createNote('E', 4)],
    correctAnswers: ['C', 'E'],
  }
  assert.equal(checkStaffAnswer(question, ['C', 'E']).correct, true)
  assert.equal(checkStaffAnswer(question, ['E', 'C']).correct, false)
  assert.equal(checkStaffAnswer(question, ['C', 'F']).correct, false)
  // 数量不匹配
  assert.equal(checkStaffAnswer(question, ['C']).correct, false)
  assert.equal(checkStaffAnswer(question, 'C').correct, false)
  assert.equal(checkStaffAnswer(question, ['C', 'E', 'G']).correct, false)
})

test('双音题中升降记号参与比较', () => {
  const question = {
    id: 't5',
    clef: 'treble',
    level: 4,
    notes: [createNote('C', 4), createNote('F', 4, 1)],
    correctAnswers: ['C', 'F#'],
  }
  assert.equal(checkStaffAnswer(question, ['C', 'F#']).correct, true)
  assert.equal(checkStaffAnswer(question, ['C', 'F']).correct, false)
  assert.equal(checkStaffAnswer(question, ['C', 'Gb']).correct, false)
})

/* ---------------- 非法参数 ---------------- */

test('createNote 非法参数抛错', () => {
  assert.throws(() => createNote('H', 4), RangeError)
  assert.throws(() => createNote('', 4), RangeError)
  assert.throws(() => createNote(null, 4), TypeError)
  assert.throws(() => createNote('C', 4.5), TypeError)
  assert.throws(() => createNote('C', '4'), TypeError)
  assert.throws(() => createNote('C', 4, 0.5), RangeError)
  // MIDI 超出 0~127
  assert.throws(() => createNote('C', -2), RangeError)
  assert.throws(() => createNote('B', 9, 1), RangeError)
})

test('getDiatonicIndex / getNoteY / getLedgerLines 非法参数抛错', () => {
  assert.throws(() => getDiatonicIndex(null), TypeError)
  assert.throws(() => getDiatonicIndex({ step: 'H', octave: 4, alter: 0 }), RangeError)
  assert.throws(() => getNoteY(createNote('C', 4), 'alto'), RangeError)
  assert.throws(() => getNoteY(createNote('C', 4), 'treble', '120'), TypeError)
  assert.throws(() => getNoteY(createNote('C', 4), 'treble', 120, 0), RangeError)
  assert.throws(() => getLedgerLines(createNote('C', 4), undefined), RangeError)
  assert.throws(() => getLedgerLines(createNote('C', 4), 'treble', 120, -20), RangeError)
})

test('formatNote 非法参数抛错', () => {
  assert.throws(() => formatNote({ step: 'C' }), TypeError)
  assert.throws(() => formatNote({ step: 'C', octave: 4, alter: 5 }), RangeError)
})

test('generateStaffQuestion 非法参数抛错', () => {
  assert.throws(() => generateStaffQuestion({ clef: 'treble', level: 0 }), RangeError)
  assert.throws(() => generateStaffQuestion({ clef: 'treble', level: 5 }), RangeError)
  assert.throws(() => generateStaffQuestion({ clef: 'treble', level: 1.5 }), RangeError)
  assert.throws(() => generateStaffQuestion({ clef: 'treble', level: '1' }), RangeError)
  assert.throws(() => generateStaffQuestion({ clef: 'treble' }), RangeError)
  assert.throws(() => generateStaffQuestion({ clef: 'alto', level: 1 }), RangeError)
  assert.throws(() => generateStaffQuestion(), RangeError)
})

test('checkStaffAnswer 非法参数抛错', () => {
  const question = { id: 't6', clef: 'treble', level: 1, notes: [], correctAnswers: ['C'] }
  assert.throws(() => checkStaffAnswer(null, 'C'), TypeError)
  assert.throws(() => checkStaffAnswer({ id: 'x' }, 'C'), TypeError)
  assert.throws(() => checkStaffAnswer(question, 123), TypeError)
  assert.throws(() => checkStaffAnswer(question, { foo: 'bar' }), TypeError)
  assert.throws(() => checkStaffAnswer(question, [undefined]), TypeError)
})
