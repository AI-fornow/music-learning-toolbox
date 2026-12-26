import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateDailyStats,
  calculateEarModeStats,
  calculateLevelStats,
  calculateModuleStats,
  calculateOverview,
  calculateWeaknesses,
} from './statistics.js'

let seq = 0
function makeRecord(overrides = {}) {
  seq += 1
  return {
    id: `r-${seq}`,
    questionId: `q-${seq}`,
    module: 'staff',
    level: 1,
    clef: 'treble',
    mode: null,
    expected: ['C'],
    actual: ['C'],
    correct: true,
    elapsedMs: 2000,
    timestamp: Date.now(),
    replayCount: null,
    ...overrides,
  }
}

function staffRecord(overrides = {}) {
  return makeRecord({ module: 'staff', clef: 'treble', mode: null, replayCount: null, ...overrides })
}

function earRecord(mode, expected, overrides = {}) {
  return makeRecord({
    module: 'ear',
    clef: null,
    mode,
    expected,
    actual: typeof expected[0] === 'number' ? [expected[0] + 1] : [expected[0]],
    replayCount: 1,
    ...overrides,
  })
}

function localTimestamp(daysAgo = 0, hour = 10) {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, 30, 0).getTime()
}

/* ---------------- 空数据 ---------------- */

test('空数据统计返回明确的空状态且不含 NaN / Infinity', () => {
  const overview = calculateOverview([])
  assert.deepEqual(overview, {
    hasData: false,
    total: 0,
    correctCount: 0,
    wrongCount: 0,
    accuracy: null,
    studyDays: 0,
    averageElapsedMs: null,
    lastStudiedAt: null,
  })
  for (const value of Object.values(overview)) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value))
  }

  const moduleStats = calculateModuleStats([])
  assert.equal(moduleStats.staff.hasData, false)
  assert.equal(moduleStats.staff.accuracy, null)
  assert.equal(moduleStats.ear.averageElapsedMs, null)

  const levelStats = calculateLevelStats([], 'staff')
  assert.equal(levelStats.length, 4)
  assert.ok(levelStats.every((item) => item.total === 0 && item.accuracy === null))

  const daily = calculateDailyStats([])
  assert.equal(daily.length, 7)
  assert.ok(daily.every((day) => day.total === 0 && day.accuracy === null && day.hasData === false))

  assert.deepEqual(calculateWeaknesses([]), [])

  const earModes = calculateEarModeStats([])
  assert.deepEqual(Object.keys(earModes), ['note', 'interval', 'direction'])
  assert.equal(earModes.note.accuracy, null)
})

/* ---------------- 总体与模块 ---------------- */

test('单条与多条记录总体统计正确', () => {
  const single = calculateOverview([
    staffRecord({ correct: true, elapsedMs: 3000, timestamp: 1797931945773 }),
  ])
  assert.equal(single.hasData, true)
  assert.equal(single.total, 1)
  assert.equal(single.correctCount, 1)
  assert.equal(single.wrongCount, 0)
  assert.equal(single.accuracy, 100)
  assert.equal(single.studyDays, 1)
  assert.equal(single.averageElapsedMs, 3000)
  assert.equal(single.lastStudiedAt, 1797931945773)

  const t1 = localTimestamp(2)
  const t2 = localTimestamp(1)
  const t3 = localTimestamp(0)
  const records = [
    staffRecord({ correct: true, elapsedMs: 1000, timestamp: t1 }),
    staffRecord({ correct: false, elapsedMs: 3000, timestamp: t2 }),
    earRecord('note', ['C'], { correct: true, elapsedMs: 2000, timestamp: t3 }),
    earRecord('interval', [4], { correct: false, elapsedMs: 4000, timestamp: t3 }),
  ]
  const overview = calculateOverview(records)
  assert.equal(overview.total, 4)
  assert.equal(overview.correctCount, 2)
  assert.equal(overview.wrongCount, 2)
  assert.equal(overview.accuracy, 50)
  assert.equal(overview.studyDays, 3)
  assert.equal(overview.averageElapsedMs, 2500)
  assert.equal(overview.lastStudiedAt, t3)
})

test('正确率与平均用时按公式计算并保留两位小数', () => {
  const records = [
    staffRecord({ correct: true, elapsedMs: 1000 }),
    staffRecord({ correct: false, elapsedMs: 1001 }),
    staffRecord({ correct: false, elapsedMs: 1002 }),
  ]
  const overview = calculateOverview(records)
  assert.equal(overview.accuracy, 33.33)
  assert.equal(overview.averageElapsedMs, 1001)
  assert.ok(Number.isInteger(overview.averageElapsedMs))
})

test('分模块统计与难度等级统计相互隔离', () => {
  const records = [
    staffRecord({ level: 1, correct: true, elapsedMs: 1000 }),
    staffRecord({ level: 1, correct: false, elapsedMs: 3000 }),
    staffRecord({ level: 3, correct: true, elapsedMs: 2000 }),
    earRecord('note', ['C'], { level: 2, correct: true, elapsedMs: 1500 }),
    earRecord('note', ['D'], { level: 2, correct: false, elapsedMs: 2500 }),
  ]

  const moduleStats = calculateModuleStats(records)
  assert.equal(moduleStats.staff.total, 3)
  assert.equal(moduleStats.staff.correctCount, 2)
  assert.equal(moduleStats.staff.accuracy, 66.67)
  assert.equal(moduleStats.staff.averageElapsedMs, 2000)
  assert.equal(moduleStats.ear.total, 2)
  assert.equal(moduleStats.ear.accuracy, 50)
  assert.equal(moduleStats.ear.averageElapsedMs, 2000)

  const staffLevels = calculateLevelStats(records, 'staff')
  assert.deepEqual(
    staffLevels.map((item) => item.level),
    [1, 2, 3, 4],
  )
  assert.equal(staffLevels[0].total, 2)
  assert.equal(staffLevels[0].accuracy, 50)
  assert.equal(staffLevels[2].total, 1)
  assert.equal(staffLevels[2].accuracy, 100)
  assert.equal(staffLevels[1].total, 0)
  assert.equal(staffLevels[1].accuracy, null)

  const earLevels = calculateLevelStats(records, 'ear')
  assert.equal(earLevels[1].total, 2)
  assert.equal(earLevels[1].accuracy, 50)
  assert.equal(earLevels[0].total, 0)
})

/* ---------------- 每日趋势 ---------------- */

test('每日趋势按本地日期分组并补齐空白日期', () => {
  const records = [
    staffRecord({ correct: true, timestamp: localTimestamp(0, 9) }),
    staffRecord({ correct: false, timestamp: localTimestamp(0, 11) }),
    earRecord('direction', ['up'], { correct: true, timestamp: localTimestamp(2) }),
  ]

  const daily = calculateDailyStats(records, 7)
  assert.equal(daily.length, 7)
  assert.equal(daily[6].date, daily[6].date)
  assert.equal(daily[6].hasData, true)
  assert.equal(daily[6].total, 2)
  assert.equal(daily[6].correctCount, 1)
  assert.equal(daily[6].accuracy, 50)
  assert.equal(daily[4].total, 1)
  assert.equal(daily[4].accuracy, 100)
  // 空白日期不产生虚假正确率
  assert.equal(daily[5].total, 0)
  assert.equal(daily[5].correctCount, 0)
  assert.equal(daily[5].accuracy, null)
  assert.equal(daily[5].hasData, false)
  assert.equal(daily[0].accuracy, null)
  assert.match(daily[0].date, /^\d{4}-\d{2}-\d{2}$/)
})

test('每日趋势支持自定义天数并忽略范围外记录', () => {
  const records = [
    staffRecord({ timestamp: localTimestamp(9) }),
    staffRecord({ timestamp: localTimestamp(1) }),
    staffRecord({ timestamp: localTimestamp(0) }),
  ]
  const daily = calculateDailyStats(records, 3)
  assert.equal(daily.length, 3)
  assert.deepEqual(
    daily.map((day) => day.total),
    [0, 1, 1],
  )
  assert.equal(daily[0].accuracy, null)
  assert.equal(daily[1].accuracy, 100)
  assert.equal(daily[2].accuracy, 100)
})

/* ---------------- 薄弱知识点 ---------------- */

test('双音题按位置分别统计音符表现', () => {
  const records = [
    // 第 1 位 C 对、第 2 位 E 错
    staffRecord({ level: 4, expected: ['C', 'E'], actual: ['C', 'D'], correct: false }),
    staffRecord({ level: 4, expected: ['C', 'E'], actual: ['C', 'E'], correct: true }),
    staffRecord({ level: 4, expected: ['C', 'E'], actual: ['C', 'E'], correct: true }),
  ]
  const notes = calculateWeaknesses(records, { module: 'staff', category: 'note' })

  const c = notes.find((item) => item.value === 'C')
  const e = notes.find((item) => item.value === 'E')
  assert.ok(c && e)
  assert.equal(c.total, 3)
  assert.equal(c.correctCount, 3)
  assert.equal(c.wrongCount, 0)
  assert.equal(e.total, 3)
  assert.equal(e.correctCount, 2)
  assert.equal(e.wrongCount, 1)
  assert.equal(e.accuracy, 66.67)
})

test('识谱知识点区分自然音、升音与降音', () => {
  const records = Array.from({ length: 3 }, () =>
    staffRecord({ expected: ['C'], actual: ['C'], correct: true }),
  )
  records.push(
    ...Array.from({ length: 3 }, () =>
      staffRecord({ expected: ['C#'], actual: ['C'], correct: false }),
    ),
    ...Array.from({ length: 3 }, () =>
      staffRecord({ expected: ['Db'], actual: ['C'], correct: false }),
    ),
  )
  const notes = calculateWeaknesses(records, { module: 'staff', category: 'note' })
  const kinds = Object.fromEntries(notes.map((item) => [item.value, item]))
  assert.equal(kinds.C.noteKind, 'natural')
  assert.equal(kinds['C#'].noteKind, 'sharp')
  assert.equal(kinds.Db.noteKind, 'flat')
  assert.equal(kinds.C.total, 3)
  assert.equal(kinds['C#'].total, 3)
  assert.equal(kinds.Db.total, 3)
  assert.equal(kinds['C#'].accuracy, 0)
})

test('不同听音模式的知识点相互隔离', () => {
  const records = [
    earRecord('note', ['C#'], { correct: false }),
    earRecord('note', ['C#'], { correct: true }),
    earRecord('note', ['C#'], { correct: true }),
    earRecord('interval', [4], { correct: false }),
    earRecord('interval', [4], { correct: true }),
    earRecord('interval', [4], { correct: true }),
    earRecord('direction', ['up'], { correct: true }),
    earRecord('direction', ['up'], { correct: true }),
    earRecord('direction', ['up'], { correct: true }),
  ]

  const all = calculateWeaknesses(records, { module: 'ear' })
  assert.equal(all.length, 3)
  const noteItem = all.find((item) => item.key === 'ear:note:C#')
  const intervalItem = all.find((item) => item.key === 'ear:interval:4')
  const directionItem = all.find((item) => item.key === 'ear:direction:up')
  assert.equal(noteItem.label, 'C#')
  assert.equal(noteItem.mode, 'note')
  assert.equal(noteItem.accuracy, 66.67)
  assert.equal(intervalItem.label, '大三度')
  assert.equal(intervalItem.value, 4)
  assert.equal(intervalItem.mode, 'interval')
  assert.equal(directionItem.label, '第二个音更高')
  assert.equal(directionItem.mode, 'direction')

  const directionOnly = calculateWeaknesses(records, { module: 'ear', mode: 'direction' })
  assert.equal(directionOnly.length, 1)
  assert.equal(directionOnly[0].key, 'ear:direction:up')

  const intervalModeStats = calculateEarModeStats(records)
  assert.equal(intervalModeStats.note.total, 3)
  assert.equal(intervalModeStats.interval.accuracy, 66.67)
  assert.equal(intervalModeStats.direction.accuracy, 100)
})

test('薄弱知识点排序：正确率升序，同率按错误次数降序，样本不足单独标记', () => {
  const records = []
  // B：6 次错 4 次（33.33%，错误 4）
  for (let i = 0; i < 6; i += 1) {
    const ok = i < 2
    records.push(staffRecord({ expected: ['B'], actual: [ok ? 'B' : 'C'], correct: ok }))
  }
  // A：3 次错 2 次（33.33%，错误 2）
  for (let i = 0; i < 3; i += 1) {
    const ok = i < 1
    records.push(staffRecord({ expected: ['A'], actual: [ok ? 'A' : 'C'], correct: ok }))
  }
  // G：3 次全对
  for (let i = 0; i < 3; i += 1) {
    records.push(staffRecord({ expected: ['G'], actual: ['G'], correct: true }))
  }
  // E：仅 2 次全错 → 样本不足
  records.push(staffRecord({ expected: ['E'], actual: ['F'], correct: false }))
  records.push(staffRecord({ expected: ['E'], actual: ['F'], correct: false }))

  const notes = calculateWeaknesses(records, { module: 'staff', category: 'note' })
  const order = notes.map((item) => item.value)
  // E 正确率 0% 排最前但标记样本不足
  assert.equal(order[0], 'E')
  const e = notes[0]
  assert.equal(e.insufficient, true)
  assert.equal(e.weak, false)
  assert.equal(e.total, 2)

  const rest = order.slice(1)
  assert.deepEqual(rest, ['B', 'A', 'G'])
  const b = notes.find((item) => item.value === 'B')
  const a = notes.find((item) => item.value === 'A')
  assert.equal(b.accuracy, a.accuracy)
  assert.ok(b.wrongCount > a.wrongCount)
  assert.equal(b.weak, true)
  assert.equal(a.weak, true)
  assert.equal(b.insufficient, false)

  const g = notes.find((item) => item.value === 'G')
  assert.equal(g.weak, false)
  assert.equal(g.insufficient, false)
})

test('薄弱知识点支持按谱号与分类过滤', () => {
  const records = [
    ...Array.from({ length: 3 }, () =>
      staffRecord({ clef: 'treble', level: 2, expected: ['C'], actual: ['D'], correct: false }),
    ),
    ...Array.from({ length: 3 }, () =>
      staffRecord({ clef: 'bass', level: 1, expected: ['G'], actual: ['G'], correct: true }),
    ),
  ]
  const clefs = calculateWeaknesses(records, { module: 'staff', category: 'clef' })
  assert.equal(clefs.length, 2)
  const treble = clefs.find((item) => item.value === 'treble')
  const bass = clefs.find((item) => item.value === 'bass')
  assert.equal(treble.label, '高音谱号')
  assert.equal(treble.accuracy, 0)
  assert.equal(bass.label, '低音谱号')
  assert.equal(bass.accuracy, 100)

  const bassNotes = calculateWeaknesses(records, { module: 'staff', clef: 'bass', category: 'note' })
  assert.equal(bassNotes.length, 1)
  assert.equal(bassNotes[0].value, 'G')

  const levels = calculateWeaknesses(records, { module: 'staff', category: 'level' })
  assert.equal(levels.length, 2)
})

/* ---------------- 非法参数 ---------------- */

test('听音单音等音异名判题正确时薄弱音符记录一致', () => {
  const records = [
    // 正确答案 C#，学习者回答 Db（等音异名），判题正确
    earRecord('note', ['C#'], { actual: ['Db'], correct: true }),
    earRecord('note', ['C#'], { actual: ['C#'], correct: true }),
    earRecord('note', ['C#'], { actual: ['D'], correct: false }),
  ]
  const notes = calculateWeaknesses(records, { module: 'ear', category: 'note' })
  assert.equal(notes.length, 1)
  assert.equal(notes[0].key, 'ear:note:C#')
  assert.equal(notes[0].total, 3)
  assert.equal(notes[0].correctCount, 2)
  assert.equal(notes[0].wrongCount, 1)
  assert.equal(notes[0].accuracy, 66.67)
  assert.equal(notes[0].weak, true)
})

test('音程答案保持整数类型且统计值不越界', () => {
  const records = [
    earRecord('interval', [4], { correct: true }),
    earRecord('interval', [4], { correct: false }),
    earRecord('interval', [12], { correct: true }),
    staffRecord({ expected: ['C', 'E'], actual: ['C', 'D'], correct: false }),
    staffRecord({ expected: ['C', 'E'], actual: ['C', 'E'], correct: true }),
  ]
  const items = calculateWeaknesses(records, { module: 'ear', category: 'interval' })
  for (const item of items) {
    assert.equal(typeof item.value, 'number')
    assert.ok(Number.isInteger(item.value))
    assert.ok(item.accuracy >= 0 && item.accuracy <= 100)
  }
  const intervalItem = items.find((item) => item.value === 4)
  assert.ok(Object.is(intervalItem.value, 4))
  assert.equal(intervalItem.label, '大三度')
  assert.equal(intervalItem.total, 2)

  const overview = calculateOverview(records)
  assert.ok(overview.accuracy >= 0 && overview.accuracy <= 100)
  assert.ok(Number.isFinite(overview.averageElapsedMs))
})

test('统计函数拒绝非法参数', () => {
  assert.throws(() => calculateOverview(null), TypeError)
  assert.throws(() => calculateModuleStats('records'), TypeError)
  assert.throws(() => calculateLevelStats([], 'stats'), RangeError)
  assert.throws(() => calculateDailyStats([], 0), RangeError)
  assert.throws(() => calculateDailyStats([], 2.5), RangeError)
  assert.throws(() => calculateWeaknesses(null), TypeError)
  assert.throws(() => calculateEarModeStats({}), TypeError)
})

test('大量历史记录下统计性能保持可用', () => {
  const sizes = [100, 1000, 10000]
  for (const size of sizes) {
    const records = []
    for (let i = 0; i < size; i += 1) {
      const isEar = i % 3 === 0
      if (isEar) {
        const modes = ['note', 'interval', 'direction']
        const earMode = modes[i % 3]
        const expected = earMode === 'note' ? ['C#'] : earMode === 'interval' ? [4] : ['up']
        records.push(
          earRecord(earMode, expected, {
            correct: i % 4 !== 0,
            elapsedMs: 1000 + (i % 5000),
            timestamp: localTimestamp(i % 10, 9),
          }),
        )
      } else {
        records.push(
          staffRecord({
            level: (i % 4) + 1,
            expected: i % 5 === 0 ? ['C', 'E'] : ['D'],
            actual: i % 5 === 0 ? ['C', 'F'] : ['D'],
            correct: i % 4 !== 0,
            elapsedMs: 1500 + (i % 4000),
            timestamp: localTimestamp(i % 10, 9),
          }),
        )
      }
    }

    const startedAt = performance.now()
    const overview = calculateOverview(records)
    calculateModuleStats(records)
    calculateLevelStats(records, 'staff')
    calculateDailyStats(records, 7)
    calculateWeaknesses(records, { module: 'staff', category: 'note' })
    calculateWeaknesses(records, { module: 'ear', category: 'note' })
    calculateEarModeStats(records)
    const cost = performance.now() - startedAt

    assert.equal(overview.total, size)
    assert.ok(overview.accuracy >= 0 && overview.accuracy <= 100)
    assert.ok(overview.averageElapsedMs > 0)
    assert.ok(cost < 1500, `${size} 条记录统计耗时过长：${cost.toFixed(1)}ms`)
  }
})
