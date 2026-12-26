import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SCHEMA_VERSION,
  clearAttempts,
  exportAttempts,
  getAttempts,
  getStorageStatus,
  initStorage,
  retryPendingWrites,
  saveAttempt,
  subscribeStorage,
} from './storage.js'

const STORAGE_KEY = 'music-toolbox:attempts'

function createMemoryAdapter(initialRaw = null) {
  const store = new Map()
  if (initialRaw !== null) store.set(STORAGE_KEY, initialRaw)
  const state = { failRead: false, failWrite: false, delay: 0, writes: 0 }

  const wait = async () => {
    if (state.delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.delay))
    }
  }

  return {
    store,
    state,
    async read(key) {
      await wait()
      if (state.failRead) throw new Error('模拟读取失败')
      return store.has(key) ? store.get(key) : null
    },
    async write(key, value) {
      await wait()
      if (state.failWrite) throw new Error('模拟写入失败')
      state.writes += 1
      store.set(key, value)
    },
    async remove(key) {
      await wait()
      store.delete(key)
    },
  }
}

let seq = 0
function makeRecord(overrides = {}) {
  seq += 1
  return {
    questionId: `q-${seq}`,
    module: 'staff',
    level: 1,
    clef: 'treble',
    mode: null,
    expected: ['C'],
    actual: ['D'],
    correct: false,
    elapsedMs: 2500,
    timestamp: 1797931945773,
    replayCount: null,
    ...overrides,
  }
}

function readStored(adapter) {
  const raw = adapter.store.get(STORAGE_KEY)
  return raw ? JSON.parse(raw) : null
}

/* ---------------- 初始化与基础读写 ---------------- */

test('空存储初始化返回空记录与版本号', async () => {
  const adapter = createMemoryAdapter()
  const result = await initStorage({ adapter })
  assert.equal(result.schemaVersion, SCHEMA_VERSION)
  assert.deepEqual(result.records, [])
  assert.deepEqual(getAttempts(), [])
  assert.equal(getStorageStatus().ready, true)
  assert.equal(getStorageStatus().pendingCount, 0)
})

test('保存记录并返回副本，修改返回值不影响内部数据', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  const saved = await saveAttempt(makeRecord({ questionId: 'q-copy' }))
  assert.equal(saved.saved, true)
  assert.equal(saved.duplicate, false)
  assert.equal(saved.error, null)
  assert.ok(saved.record.id)

  const copy = getAttempts()
  copy[0].expected.push('X')
  copy.push({})
  assert.equal(getAttempts().length, 1)
  assert.deepEqual(getAttempts()[0].expected, ['C'])

  const stored = readStored(adapter)
  assert.equal(stored.schemaVersion, 1)
  assert.equal(stored.records.length, 1)
  assert.equal(stored.records[0].id, saved.record.id)
})

test('识谱与听音记录字段均被规范化', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  await saveAttempt(makeRecord({ questionId: 'staff-1' }))
  await saveAttempt(
    makeRecord({
      questionId: 'ear-1',
      module: 'ear',
      clef: null,
      mode: 'interval',
      level: 3,
      expected: [4],
      actual: [5],
      replayCount: 2,
    }),
  )
  const [staffRecord, earRecord] = getAttempts()
  assert.equal(staffRecord.clef, 'treble')
  assert.equal(staffRecord.mode, null)
  assert.equal(staffRecord.replayCount, null)
  assert.equal(earRecord.clef, null)
  assert.equal(earRecord.mode, 'interval')
  assert.deepEqual(earRecord.expected, [4])
  assert.equal(earRecord.replayCount, 2)
})

/* ---------------- 去重与并发 ---------------- */

test('同一 module + questionId 重复保存只保留一条', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  const record = makeRecord({ questionId: 'dup-1' })

  const first = await saveAttempt(record)
  const second = await saveAttempt({ ...record })
  const third = await saveAttempt({ ...record, timestamp: record.timestamp + 100 })

  assert.equal(first.saved, true)
  assert.equal(second.saved, false)
  assert.equal(second.duplicate, true)
  assert.equal(third.duplicate, true)
  assert.equal(getAttempts().length, 1)
  assert.equal(readStored(adapter).records.length, 1)
})

test('不同模块相同 questionId 不视为重复', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  await saveAttempt(makeRecord({ questionId: 'same-id', module: 'staff' }))
  const result = await saveAttempt(
    makeRecord({
      questionId: 'same-id',
      module: 'ear',
      clef: null,
      mode: 'note',
      expected: ['C'],
      actual: ['C'],
      correct: true,
      replayCount: 1,
    }),
  )
  assert.equal(result.saved, true)
  assert.equal(getAttempts().length, 2)
})

test('多次并发保存通过串行队列全部落盘', async () => {
  const adapter = createMemoryAdapter()
  adapter.state.delay = 3
  await initStorage({ adapter })

  const total = 25
  const results = await Promise.all(
    Array.from({ length: total }, () => saveAttempt(makeRecord({ questionId: `c-${seq + 1}` }))),
  )

  assert.equal(results.every((item) => item.saved), true)
  assert.equal(getAttempts().length, total)
  assert.equal(readStored(adapter).records.length, total)
  assert.equal(adapter.state.writes, total, '每次保存按调用顺序串行写入，不互相覆盖')
})

/* ---------------- 异常与恢复 ---------------- */

test('写入失败保留待写入记录，恢复后重试成功', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  await saveAttempt(makeRecord({ questionId: 'ok-1' }))

  adapter.state.failWrite = true
  const failed = await saveAttempt(makeRecord({ questionId: 'fail-1' }))
  assert.equal(failed.saved, false)
  assert.ok(failed.error.includes('保存学习记录失败'))
  assert.equal(getAttempts().length, 2, '失败的记录应保留在内存中')
  assert.equal(getStorageStatus().pendingCount, 1)
  assert.ok(getStorageStatus().lastWriteError)
  assert.equal(readStored(adapter).records.length, 1, '落盘数据仍是上一次成功结果')

  adapter.state.failWrite = false
  const retried = await retryPendingWrites()
  assert.equal(retried.saved, true)
  assert.equal(retried.error, null)
  assert.equal(readStored(adapter).records.length, 2)
  assert.equal(getStorageStatus().pendingCount, 0)
  assert.equal(getStorageStatus().lastWriteError, null)

  // 重复重试不应报错
  assert.deepEqual(await retryPendingWrites(), { saved: true, error: null })
})

test('读取失败不覆盖原有记录，重新初始化后可恢复', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  await saveAttempt(makeRecord({ questionId: 'history-1' }))
  const originalRaw = adapter.store.get(STORAGE_KEY)

  adapter.state.failRead = true
  await assert.rejects(initStorage({ adapter }), /读取学习记录失败/)
  assert.equal(getStorageStatus().loadFailed, true)
  assert.equal(getStorageStatus().ready, false)
  assert.equal(adapter.store.get(STORAGE_KEY), originalRaw, '读取失败不得覆盖原记录')

  // 读取失败期间的新记录保留为待写入
  const pending = await saveAttempt(makeRecord({ questionId: 'during-fail' }))
  assert.equal(pending.saved, false)
  assert.ok(pending.error)

  adapter.state.failRead = false
  const recovered = await initStorage({ adapter })
  const ids = recovered.records.map((record) => record.questionId).sort()
  assert.deepEqual(ids, ['during-fail', 'history-1'])

  const stored = readStored(adapter)
  assert.deepEqual(
    stored.records.map((record) => record.questionId).sort(),
    ['during-fail', 'history-1'],
  )
  assert.equal(getStorageStatus().pendingCount, 0)
})

test('解析损坏数据失败且保留原始内容', async () => {
  const adapter = createMemoryAdapter('{broken json')
  await assert.rejects(initStorage({ adapter }), /解析学习记录失败/)
  assert.equal(adapter.store.get(STORAGE_KEY), '{broken json')
  assert.equal(getStorageStatus().loadFailed, true)

  const saveResult = await saveAttempt(makeRecord())
  assert.equal(saveResult.saved, false)
  assert.equal(adapter.store.get(STORAGE_KEY), '{broken json', '解析失败时不得覆盖原数据')
})

test('应用重新初始化后读取历史记录', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  await saveAttempt(makeRecord({ questionId: 're-1' }))
  await saveAttempt(makeRecord({ questionId: 're-2' }))

  const reloaded = await initStorage({ adapter })
  assert.equal(reloaded.records.length, 2)
  assert.equal(getAttempts().length, 2)
  assert.equal(getStorageStatus().ready, true)
})

/* ---------------- 校验与导出 ---------------- */

test('非法记录被拒绝', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })

  await assert.rejects(saveAttempt(null), TypeError)
  await assert.rejects(saveAttempt(makeRecord({ module: 'stats' })), RangeError)
  await assert.rejects(saveAttempt(makeRecord({ questionId: '' })), RangeError)
  await assert.rejects(saveAttempt(makeRecord({ level: 5 })), RangeError)
  await assert.rejects(saveAttempt(makeRecord({ clef: 'alto' })), RangeError)
  await assert.rejects(saveAttempt(makeRecord({ mode: 'note' })), RangeError)
  await assert.rejects(
    saveAttempt(makeRecord({ module: 'ear', clef: null, mode: 'melody', replayCount: 0 })),
    RangeError,
  )
  await assert.rejects(
    saveAttempt(makeRecord({ module: 'ear', clef: null, mode: 'note', replayCount: null })),
    RangeError,
  )
  await assert.rejects(saveAttempt(makeRecord({ expected: [] })), TypeError)
  await assert.rejects(saveAttempt(makeRecord({ actual: 'C' })), TypeError)
  await assert.rejects(saveAttempt(makeRecord({ expected: [null] })), TypeError)
  await assert.rejects(saveAttempt(makeRecord({ correct: 'yes' })), TypeError)
  await assert.rejects(saveAttempt(makeRecord({ elapsedMs: -1 })), RangeError)
  await assert.rejects(saveAttempt(makeRecord({ elapsedMs: 1.5 })), RangeError)
  await assert.rejects(saveAttempt(makeRecord({ timestamp: 'now' })), RangeError)
  await assert.rejects(saveAttempt({ ...makeRecord(), id: 123 }), RangeError)

  assert.equal(getAttempts().length, 0)
  assert.equal(readStored(adapter), null)
})

test('exportAttempts 返回版本化 JSON 数据副本', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  await saveAttempt(makeRecord({ questionId: 'exp-1' }))
  await saveAttempt(
    makeRecord({
      questionId: 'exp-2',
      module: 'ear',
      clef: null,
      mode: 'direction',
      expected: ['up'],
      actual: ['up'],
      correct: true,
      replayCount: 1,
    }),
  )

  const exported = exportAttempts()
  assert.equal(exported.schemaVersion, 1)
  assert.equal(exported.records.length, 2)
  assert.equal(typeof exported.exportedAt, 'string')
  const json = JSON.stringify(exported)
  const parsed = JSON.parse(json)
  assert.equal(parsed.records.length, 2)

  exported.records[0].expected.push('Z')
  assert.deepEqual(getAttempts()[0].expected, ['C'])
})

/* ---------------- 清空与订阅 ---------------- */

test('清空记录同步清理内存与持久化数据', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  await saveAttempt(makeRecord({ questionId: 'clear-1' }))
  await saveAttempt(makeRecord({ questionId: 'clear-2' }))

  const result = await clearAttempts()
  assert.equal(result.cleared, true)
  assert.equal(result.error, null)
  assert.deepEqual(getAttempts(), [])
  assert.deepEqual(readStored(adapter), { schemaVersion: 1, records: [] })
})

test('清空写入失败时回滚内存状态', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  await saveAttempt(makeRecord({ questionId: 'rollback-1' }))

  adapter.state.failWrite = true
  const result = await clearAttempts()
  assert.equal(result.cleared, false)
  assert.ok(result.error.includes('清空学习记录失败'))
  assert.equal(getAttempts().length, 1)
  assert.equal(readStored(adapter).records.length, 1)
})

test('并发保存与清空严格按调用顺序执行', async () => {
  const adapter = createMemoryAdapter()
  adapter.state.delay = 4
  await initStorage({ adapter })

  const saveA = saveAttempt(makeRecord({ questionId: 'order-a' }))
  const clearing = clearAttempts()
  const saveB = saveAttempt(makeRecord({ questionId: 'order-b' }))
  const [resultA, clearResult, resultB] = await Promise.all([saveA, clearing, saveB])

  assert.equal(resultA.saved, true)
  assert.equal(clearResult.cleared, true)
  assert.equal(resultB.saved, true)
  assert.deepEqual(
    getAttempts().map((record) => record.questionId),
    ['order-b'],
  )
  assert.deepEqual(
    readStored(adapter).records.map((record) => record.questionId),
    ['order-b'],
  )
})

test('存储失败后重试成功不会重复计分', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })

  adapter.state.failWrite = true
  const record = makeRecord({ questionId: 'retry-once' })
  const failed = await saveAttempt(record)
  assert.equal(failed.saved, false)
  assert.equal(getAttempts().length, 1)

  adapter.state.failWrite = false
  const retried = await retryPendingWrites()
  assert.equal(retried.saved, true)
  assert.equal(readStored(adapter).records.length, 1)

  // 重新初始化后再次提交同一道题，仍应判定为重复
  await initStorage({ adapter })
  const duplicate = await saveAttempt(record)
  assert.equal(duplicate.saved, false)
  assert.equal(duplicate.duplicate, true)
  assert.equal(getAttempts().length, 1)
  assert.equal(readStored(adapter).records.length, 1)
})

test('大量历史记录可正常加载与追加（100 / 1000 / 10000 条）', async () => {
  for (const size of [100, 1000, 10000]) {
    const seed = []
    for (let i = 0; i < size; i += 1) {
      seed.push({
        id: `seed-${size}-${i}`,
        questionId: `seed-q-${size}-${i}`,
        module: 'staff',
        level: (i % 4) + 1,
        clef: i % 2 === 0 ? 'treble' : 'bass',
        mode: null,
        expected: ['C'],
        actual: ['D'],
        correct: i % 3 !== 0,
        elapsedMs: 1200,
        timestamp: 1797931945773 + i,
        replayCount: null,
      })
    }
    const adapter = createMemoryAdapter(JSON.stringify({ schemaVersion: 1, records: seed }))

    const startedAt = performance.now()
    const loaded = await initStorage({ adapter })
    const cost = performance.now() - startedAt
    assert.equal(loaded.records.length, size)
    assert.ok(cost < 3000, `${size} 条记录加载耗时过长：${cost.toFixed(1)}ms`)

    const appended = await saveAttempt(makeRecord({ questionId: `append-${size}` }))
    assert.equal(appended.saved, true)
    assert.equal(getAttempts().length, size + 1)
    assert.equal(readStored(adapter).records.length, size + 1)
  }
})

test('subscribeStorage 在保存、重试与清空时收到通知', async () => {
  const adapter = createMemoryAdapter()
  await initStorage({ adapter })
  const events = []
  const unsubscribe = subscribeStorage((payload) => events.push(payload))

  await saveAttempt(makeRecord({ questionId: 'sub-1' }))
  assert.ok(events.some((item) => item.records.length === 1 && item.status.pendingCount === 0))

  adapter.state.failWrite = true
  await saveAttempt(makeRecord({ questionId: 'sub-2' }))
  assert.ok(events.some((item) => item.records.length === 2 && item.status.pendingCount === 1))

  adapter.state.failWrite = false
  await retryPendingWrites()
  assert.ok(events.some((item) => item.status.pendingCount === 0))

  unsubscribe()
  const before = events.length
  await clearAttempts()
  assert.equal(events.length, before)
})
