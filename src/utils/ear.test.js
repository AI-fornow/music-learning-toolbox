import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createNote } from './music.js'
import {
  checkEarAnswer,
  generateEarQuestion,
  getEarAnswerOptions,
  getIntervalName,
  getPitchDirection,
} from './ear.js'

const MODES = ['note', 'interval', 'direction']
const LEVELS = [1, 2, 3, 4]

const optionValues = (mode, level) => getEarAnswerOptions(mode, level).map((option) => option.value)

/* ---------------- 基础映射 ---------------- */

test('音程半音距离与名称映射完整', () => {
  const expected = [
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
  expected.forEach((name, distance) => {
    assert.equal(getIntervalName(distance), name)
  })
  // 绝对半音距离
  assert.equal(getIntervalName(-4), '大三度')
  assert.throws(() => getIntervalName(13), RangeError)
  assert.throws(() => getIntervalName(2.5), TypeError)
})

test('音高方向三种结果', () => {
  assert.equal(getPitchDirection(60, 72), 'up')
  assert.equal(getPitchDirection(72, 60), 'down')
  assert.equal(getPitchDirection(60, 60), 'same')
  assert.throws(() => getPitchDirection(128, 60), RangeError)
  assert.throws(() => getPitchDirection(60, -1), RangeError)
  assert.throws(() => getPitchDirection(60.5, 60), RangeError)
})

/* ---------------- 单音听辨 ---------------- */

test('单音题 Lv.1 仅生成 C4 D4 E4 G4 A4', () => {
  const allowed = new Set([60, 62, 64, 67, 69])
  for (let i = 0; i < 100; i += 1) {
    const question = generateEarQuestion({ mode: 'note', level: 1 })
    assert.equal(question.notes.length, 1)
    assert.ok(allowed.has(question.notes[0].midi), `越界音高：${question.notes[0].midi}`)
    assert.match(question.correctAnswer, /^[A-G]#?$/, '单音答案不应包含八度')
    assert.equal(question.correctAnswer, optionValues('note', 1).find((v) => v === question.correctAnswer))
  }
})

test('单音题 Lv.2 为 C4 大调七个自然音', () => {
  const naturals = new Set([0, 2, 4, 5, 7, 9, 11])
  const naturalNames = { 0: 'C', 2: 'D', 4: 'E', 5: 'F', 7: 'G', 9: 'A', 11: 'B' }
  for (let i = 0; i < 100; i += 1) {
    const { notes, correctAnswer } = generateEarQuestion({ mode: 'note', level: 2 })
    const midi = notes[0].midi
    assert.ok(midi >= 60 && midi <= 71, `越界音高：${midi}`)
    assert.ok(naturals.has(midi % 12))
    assert.equal(correctAnswer, naturalNames[midi % 12])
  }
})

test('单音题 Lv.3 覆盖 C4~B4 十二个半音', () => {
  for (let i = 0; i < 200; i += 1) {
    const { notes, correctAnswer } = generateEarQuestion({ mode: 'note', level: 3 })
    const midi = notes[0].midi
    assert.ok(midi >= 60 && midi <= 71, `越界音高：${midi}`)
    assert.ok(optionValues('note', 3).includes(correctAnswer))
  }
})

test('单音题 Lv.4 覆盖 C3~B5 且答案不带八度', () => {
  for (let i = 0; i < 300; i += 1) {
    const { notes, correctAnswer } = generateEarQuestion({ mode: 'note', level: 4 })
    const midi = notes[0].midi
    assert.ok(midi >= 48 && midi <= 83, `越界音高：${midi}`)
    assert.match(correctAnswer, /^[A-G]#?$/)
    assert.ok(optionValues('note', 4).includes(correctAnswer))
  }
})

/* ---------------- 音程辨别 ---------------- */

test('音程题各等级半音距离符合规范', () => {
  const expectedDistances = {
    1: [2, 4, 5, 7, 12],
    2: [1, 2, 3, 4, 5, 7, 8, 9, 12],
    3: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    4: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  }

  for (const level of LEVELS) {
    const allowed = new Set(expectedDistances[level])
    for (let i = 0; i < 120; i += 1) {
      const { notes, correctAnswer } = generateEarQuestion({ mode: 'interval', level })
      const [first, second] = notes
      assert.ok(allowed.has(correctAnswer), `Lv.${level} 距离越界：${correctAnswer}`)
      assert.equal(Math.abs(second.midi - first.midi), correctAnswer)
      assert.ok(first.midi >= 48 && first.midi <= 83)
      assert.ok(second.midi >= 48 && second.midi <= 83)
      assert.ok(optionValues('interval', level).includes(correctAnswer))
    }
  }
})

test('音程题 Lv.1~Lv.3 上行，Lv.4 上下行随机', () => {
  for (const level of [1, 2, 3]) {
    for (let i = 0; i < 60; i += 1) {
      const { notes } = generateEarQuestion({ mode: 'interval', level })
      assert.ok(notes[1].midi >= notes[0].midi, `Lv.${level} 应为上行`)
    }
  }

  let descending = 0
  let ascending = 0
  for (let i = 0; i < 300; i += 1) {
    const { notes } = generateEarQuestion({ mode: 'interval', level: 4 })
    if (notes[1].midi > notes[0].midi) ascending += 1
    if (notes[1].midi < notes[0].midi) descending += 1
  }
  assert.ok(ascending > 0, 'Lv.4 应出现上行')
  assert.ok(descending > 0, 'Lv.4 应出现下行')
})

/* ---------------- 音高方向 ---------------- */

test('方向题距离范围与高低关系', () => {
  const ranges = { 1: [5, 12], 2: [3, 12], 3: [1, 12], 4: [1, 3] }

  for (const level of LEVELS) {
    const [minDistance, maxDistance] = ranges[level]
    for (let i = 0; i < 150; i += 1) {
      const { notes, correctAnswer } = generateEarQuestion({ mode: 'direction', level })
      const [first, second] = notes
      assert.ok(first.midi >= 48 && first.midi <= 83)
      assert.ok(second.midi >= 48 && second.midi <= 83)
      assert.equal(getPitchDirection(first.midi, second.midi), correctAnswer)

      const distance = Math.abs(second.midi - first.midi)
      if (correctAnswer === 'same') {
        assert.equal(distance, 0)
      } else {
        assert.ok(
          distance >= minDistance && distance <= maxDistance,
          `Lv.${level} 距离 ${distance} 不在 ${minDistance}~${maxDistance}`,
        )
      }
      assert.ok(optionValues('direction', level).includes(correctAnswer))
    }
  }
})

test('方向题高、低、相同三类答案大致等概率', () => {
  const counts = { up: 0, down: 0, same: 0 }
  const total = 300
  for (let i = 0; i < total; i += 1) {
    const { correctAnswer } = generateEarQuestion({ mode: 'direction', level: 3 })
    counts[correctAnswer] += 1
  }
  for (const [key, value] of Object.entries(counts)) {
    assert.ok(value > total * 0.2 && value < total * 0.47, `${key} 分布异常：${value}`)
  }
})

/* ---------------- 选项一致性 ---------------- */

test('所有模式与等级的正确答案均在选项内', () => {
  for (const mode of MODES) {
    for (const level of LEVELS) {
      const values = optionValues(mode, level)
      assert.ok(values.length >= 3, `${mode} Lv.${level} 选项过少`)
      for (let i = 0; i < 30; i += 1) {
        const question = generateEarQuestion({ mode, level })
        assert.ok(
          values.includes(question.correctAnswer),
          `${mode} Lv.${level} 正确答案 ${question.correctAnswer} 不在选项中`,
        )
      }
    }
  }
})

test('答案选项结构为 { value, label }', () => {
  for (const mode of MODES) {
    for (const level of LEVELS) {
      for (const option of getEarAnswerOptions(mode, level)) {
        assert.ok('value' in option)
        assert.equal(typeof option.label, 'string')
        assert.ok(option.label.length > 0)
      }
    }
  }
  assert.deepEqual(
    optionValues('interval', 1),
    [2, 4, 5, 7, 12],
  )
  assert.equal(getEarAnswerOptions('interval', 1)[0].label, '大二度')
})

/* ---------------- 判题 ---------------- */

test('单音判题接受等音异名', () => {
  const question = { id: 'q', mode: 'note', level: 3, notes: [], correctAnswer: 'C#' }
  assert.equal(checkEarAnswer(question, 'C#').correct, true)
  assert.equal(checkEarAnswer(question, 'Db').correct, true)
  assert.equal(checkEarAnswer(question, 'c#').correct, true)
  assert.equal(checkEarAnswer(question, 'C#4').correct, true)
  assert.equal(checkEarAnswer(question, 'Dbb').correct, false)
  assert.equal(checkEarAnswer({ id: 'q2', mode: 'note', level: 3, notes: [], correctAnswer: 'C' }, 'Dbb').correct, true)
  assert.equal(checkEarAnswer(question, 'D').correct, false)
  assert.equal(checkEarAnswer(question, 'C').correct, false)
  assert.equal(checkEarAnswer(question, '').correct, false)
})

test('单音判题支持界面选项对象与音符对象', () => {
  const question = { id: 'q', mode: 'note', level: 2, notes: [], correctAnswer: 'D' }
  assert.equal(checkEarAnswer(question, { value: 'D', label: 'D' }).correct, true)
  assert.equal(checkEarAnswer(question, createNote('D', 4)).correct, true)
  assert.equal(checkEarAnswer(question, createNote('D', 5)).correct, true)
  assert.equal(checkEarAnswer(question, createNote('E', 4)).correct, false)
})

test('音程判题与答案文案', () => {
  const question = { id: 'q', mode: 'interval', level: 2, notes: [], correctAnswer: 4 }
  const result = checkEarAnswer(question, 4)
  assert.equal(result.correct, true)
  assert.equal(result.answerLabel, '大三度')
  assert.equal(result.correctAnswer, 4)
  assert.equal(checkEarAnswer(question, '4').correct, true)
  assert.equal(checkEarAnswer(question, { value: 4 }).correct, true)
  assert.equal(checkEarAnswer(question, 5).correct, false)
  assert.equal(checkEarAnswer(question, '').correct, false)

  const unison = { id: 'q2', mode: 'interval', level: 3, notes: [], correctAnswer: 0 }
  assert.equal(checkEarAnswer(unison, 0).correct, true)
  assert.equal(checkEarAnswer(unison, 0).answerLabel, '纯一度')
})

test('方向判题与答案文案', () => {
  const question = { id: 'q', mode: 'direction', level: 1, notes: [], correctAnswer: 'down' }
  assert.equal(checkEarAnswer(question, 'down').correct, true)
  assert.equal(checkEarAnswer(question, 'DOWN').correct, true)
  assert.equal(checkEarAnswer(question, { value: 'down', label: '第二个音更低' }).correct, true)
  const wrong = checkEarAnswer(question, 'up')
  assert.equal(wrong.correct, false)
  assert.equal(wrong.answerLabel, '第二个音更低')
})

/* ---------------- 非法参数 ---------------- */

test('非法模式与等级抛错', () => {
  assert.throws(() => generateEarQuestion({ mode: 'melody', level: 1 }), RangeError)
  assert.throws(() => generateEarQuestion({ mode: 'note', level: 0 }), RangeError)
  assert.throws(() => generateEarQuestion({ mode: 'note', level: 5 }), RangeError)
  assert.throws(() => generateEarQuestion({ mode: 'note', level: '2' }), RangeError)
  assert.throws(() => generateEarQuestion({ mode: 'note', level: 1.5 }), RangeError)
  assert.throws(() => generateEarQuestion(), RangeError)
  assert.throws(() => getEarAnswerOptions('note', 6), RangeError)
  assert.throws(() => getEarAnswerOptions('x', 1), RangeError)
})

test('非法题目与答案抛错', () => {
  assert.throws(() => checkEarAnswer(null, 'C'), TypeError)
  assert.throws(() => checkEarAnswer({ id: 'x' }, 'C'), RangeError)
  assert.throws(() => checkEarAnswer({ mode: 'note', correctAnswer: 'C' }, null), TypeError)
  assert.throws(() => checkEarAnswer({ mode: 'note', correctAnswer: 12 }, 'C'), TypeError)
  assert.throws(() => checkEarAnswer({ mode: 'interval', correctAnswer: '4' }, 4), TypeError)
  assert.throws(() => checkEarAnswer({ mode: 'direction', correctAnswer: 'left' }, 'up'), TypeError)
})

test('大量生成不出现越界音符', () => {
  const pools = { note: [48, 83] }
  for (const mode of MODES) {
    for (const level of LEVELS) {
      for (let i = 0; i < 80; i += 1) {
        const { notes, id, level: questionLevel, mode: questionMode } = generateEarQuestion({ mode, level })
        assert.equal(questionMode, mode)
        assert.equal(questionLevel, level)
        assert.equal(typeof id, 'string')
        assert.ok(id.length > 0)
        for (const note of notes) {
          const [low, high] = mode === 'note' && level === 1 ? [60, 69] : pools.note
          assert.ok(note.midi >= low && note.midi <= high, `${mode} Lv.${level} 越界：${note.midi}`)
          assert.equal(note.midi, (note.octave + 1) * 12 + [0, 2, 4, 5, 7, 9, 11][
            ['C', 'D', 'E', 'F', 'G', 'A', 'B'].indexOf(note.step)
          ] + note.alter)
        }
      }
    }
  }
})
