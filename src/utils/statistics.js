/**
 * 学习统计纯函数模块。
 * 不访问 DOM、Vue 状态或本地存储，仅依赖传入的 AttemptRecord 数组。
 */
import { getIntervalName } from './ear.js'

const MIN_SAMPLE = 3
const LEVELS = [1, 2, 3, 4]
const MODULES = ['staff', 'ear']
const CLEF_LABELS = { treble: '高音谱号', bass: '低音谱号' }
const DIRECTION_LABELS = {
  up: '第二个音更高',
  down: '第二个音更低',
  same: '两个音相同',
}

function assertRecords(records) {
  if (!Array.isArray(records)) {
    throw new TypeError('records 必须是数组')
  }
  return records
}

/** 计算百分比，保留两位小数；无样本返回 null */
function toPercent(correctCount, total) {
  if (!total) return null
  return Math.round((correctCount / total) * 10000) / 100
}

function summarize(list) {
  const total = list.length
  if (!total) {
    return {
      hasData: false,
      total: 0,
      correctCount: 0,
      wrongCount: 0,
      accuracy: null,
      averageElapsedMs: null,
    }
  }
  const correctCount = list.filter((record) => record.correct).length
  const elapsedSum = list.reduce((sum, record) => sum + record.elapsedMs, 0)
  return {
    hasData: true,
    total,
    correctCount,
    wrongCount: total - correctCount,
    accuracy: toPercent(correctCount, total),
    averageElapsedMs: Math.round(elapsedSum / total),
  }
}

/** 本地日期键：YYYY-MM-DD */
function localDateKey(timestamp) {
  const date = new Date(timestamp)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 规范化音名答案：首字母大写、统一升降记号、去掉八度 */
function normalizeNoteAnswer(value) {
  if (typeof value !== 'string') return ''
  return value
    .trim()
    .replace(/[♯＃]/g, '#')
    .replace(/[♭ｂ]/g, 'b')
    .replace(/[0-9]+$/, '')
    .replace(/^[a-g]/, (char) => char.toUpperCase())
}

/** 判断音名类型：升音、降音或自然音 */
function getNoteKind(normalizedName) {
  if (normalizedName.includes('#')) return 'sharp'
  if (normalizedName.slice(1).includes('b')) return 'flat'
  return 'natural'
}

/**
 * 总体统计。
 * 无记录时 accuracy / averageElapsedMs / lastStudiedAt 返回 null，不产生 NaN / Infinity。
 */
export function calculateOverview(records) {
  const list = assertRecords(records)
  const total = list.length
  if (!total) {
    return {
      hasData: false,
      total: 0,
      correctCount: 0,
      wrongCount: 0,
      accuracy: null,
      studyDays: 0,
      averageElapsedMs: null,
      lastStudiedAt: null,
    }
  }
  const summary = summarize(list)
  const dates = new Set(list.map((record) => localDateKey(record.timestamp)))
  return {
    hasData: true,
    total,
    correctCount: summary.correctCount,
    wrongCount: summary.wrongCount,
    accuracy: summary.accuracy,
    studyDays: dates.size,
    averageElapsedMs: summary.averageElapsedMs,
    lastStudiedAt: Math.max(...list.map((record) => record.timestamp)),
  }
}

/** 分模块统计 */
export function calculateModuleStats(records) {
  const list = assertRecords(records)
  const result = {}
  for (const module of MODULES) {
    result[module] = summarize(list.filter((record) => record.module === module))
  }
  return result
}

/** 指定模块的难度等级统计（Lv.1 ~ Lv.4） */
export function calculateLevelStats(records, module) {
  const list = assertRecords(records)
  if (!MODULES.includes(module)) {
    throw new RangeError(`非法模块：${String(module)}`)
  }
  return LEVELS.map((level) => ({
    level,
    ...summarize(list.filter((record) => record.module === module && record.level === level)),
  }))
}

/** 最近 days 天每日学习趋势（按手机本地日期分组，补齐空白日期） */
export function calculateDailyStats(records, days = 7) {
  const list = assertRecords(records)
  if (!Number.isInteger(days) || days <= 0) {
    throw new RangeError(`days 必须是正整数：${String(days)}`)
  }

  const buckets = new Map()
  for (const record of list) {
    const key = localDateKey(record.timestamp)
    if (!buckets.has(key)) {
      buckets.set(key, { total: 0, correctCount: 0 })
    }
    const bucket = buckets.get(key)
    bucket.total += 1
    if (record.correct) bucket.correctCount += 1
  }

  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const result = []
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset)
    const date = localDateKey(day.getTime())
    const bucket = buckets.get(date) ?? { total: 0, correctCount: 0 }
    result.push({
      date,
      label: `${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`,
      total: bucket.total,
      correctCount: bucket.correctCount,
      wrongCount: bucket.total - bucket.correctCount,
      accuracy: bucket.total ? toPercent(bucket.correctCount, bucket.total) : null,
      hasData: bucket.total > 0,
    })
  }
  return result
}

function createBucket(meta) {
  return {
    ...meta,
    total: 0,
    correctCount: 0,
    wrongCount: 0,
    accuracy: null,
    insufficient: true,
    weak: false,
  }
}

/**
 * 薄弱知识点分析。
 * filters 支持 { module, clef, mode, category }。
 * 样本数少于 3 次标记 insufficient，不认定为薄弱项。
 * 排序：正确率升序，正确率相同按错误次数降序。
 */
export function calculateWeaknesses(records, filters = {}) {
  const list = assertRecords(records)
  const { module, clef, mode, category } = filters ?? {}

  const buckets = new Map()
  const addResult = (meta, isCorrect) => {
    if (!buckets.has(meta.key)) {
      buckets.set(meta.key, createBucket(meta))
    }
    const bucket = buckets.get(meta.key)
    bucket.total += 1
    if (isCorrect) bucket.correctCount += 1
  }

  for (const record of list) {
    if (module && record.module !== module) continue
    if (clef && record.clef !== clef) continue
    if (mode && record.mode !== mode) continue

    if (record.module === 'staff') {
      const clefValue = record.clef
      addResult(
        {
          key: `staff:clef:${clefValue}`,
          module: 'staff',
          category: 'clef',
          value: clefValue,
          label: CLEF_LABELS[clefValue] ?? String(clefValue),
          clef: clefValue,
          mode: null,
          level: null,
        },
        record.correct,
      )

      addResult(
        {
          key: `staff:level:${record.level}`,
          module: 'staff',
          category: 'level',
          value: record.level,
          label: `Lv.${record.level}`,
          clef: null,
          mode: null,
          level: record.level,
        },
        record.correct,
      )

      // 逐位置判定：双音题分别比较每个位置的预期与实际作答
      record.expected.forEach((expectedValue, index) => {
        const normalizedExpected = normalizeNoteAnswer(expectedValue)
        if (!normalizedExpected) return
        const normalizedActual = normalizeNoteAnswer(record.actual[index] ?? '')
        const positionCorrect = normalizedActual === normalizedExpected
        addResult(
          {
            key: `staff:note:${normalizedExpected}`,
            module: 'staff',
            category: 'note',
            value: normalizedExpected,
            label: normalizedExpected,
            noteKind: getNoteKind(normalizedExpected),
            clef: null,
            mode: null,
            level: null,
          },
          positionCorrect,
        )
      })
      continue
    }

    // 听音模块：按模式隔离知识点
    const expectedValue = record.expected[0]
    if (record.mode === 'note') {
      const normalized = normalizeNoteAnswer(expectedValue)
      if (!normalized) continue
      addResult(
        {
          key: `ear:note:${normalized}`,
          module: 'ear',
          category: 'note',
          value: normalized,
          label: normalized,
          clef: null,
          mode: 'note',
          level: null,
        },
        record.correct,
      )
    } else if (record.mode === 'interval') {
      const distance = Number(expectedValue)
      if (!Number.isInteger(distance) || distance < 0 || distance > 12) continue
      addResult(
        {
          key: `ear:interval:${distance}`,
          module: 'ear',
          category: 'interval',
          value: distance,
          label: getIntervalName(distance),
          clef: null,
          mode: 'interval',
          level: null,
        },
        record.correct,
      )
    } else if (record.mode === 'direction') {
      const direction = String(expectedValue)
      addResult(
        {
          key: `ear:direction:${direction}`,
          module: 'ear',
          category: 'direction',
          value: direction,
          label: DIRECTION_LABELS[direction] ?? direction,
          clef: null,
          mode: 'direction',
          level: null,
        },
        record.correct,
      )
    }
  }

  const items = [...buckets.values()]
    .filter((bucket) => !category || bucket.category === category)
    .map((bucket) => ({
      ...bucket,
      wrongCount: bucket.total - bucket.correctCount,
      accuracy: toPercent(bucket.correctCount, bucket.total),
      insufficient: bucket.total < MIN_SAMPLE,
      weak: bucket.total >= MIN_SAMPLE && bucket.correctCount < bucket.total,
    }))

  items.sort(
    (a, b) =>
      a.accuracy - b.accuracy ||
      b.wrongCount - a.wrongCount ||
      b.total - a.total ||
      a.key.localeCompare(b.key),
  )
  return items
}

/** 听音模式统计（note / interval / direction） */
export function calculateEarModeStats(records) {
  const list = assertRecords(records)
  const earRecords = list.filter((record) => record.module === 'ear')
  const result = {}
  for (const mode of ['note', 'interval', 'direction']) {
    result[mode] = {
      mode,
      ...summarize(earRecords.filter((record) => record.mode === mode)),
    }
  }
  return result
}
