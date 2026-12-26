/**
 * 学习记录持久化模块。
 *
 * 设计要点：
 * - 存储结构版本化：{ schemaVersion: 1, records: AttemptRecord[] }，为后续迁移预留空间；
 * - 原生（Android APK）走 @capacitor/preferences（动态加载），浏览器走 localStorage；
 * - 支持依赖注入测试适配器 { read(key), write(key, value), remove(key) }；
 * - 所有写入进入串行异步队列，避免并发写入互相覆盖；
 * - 以 module + questionId 作为唯一键去重，同一道题不会被记录两次；
 * - 写入失败时记录保留在内存与待写入队列中，可通过 retryPendingWrites 恢复；
 * - 读取 / 解析失败时暂停写入，绝不静默覆盖原有历史记录。
 */

const STORAGE_KEY = 'music-toolbox:attempts'
export const SCHEMA_VERSION = 1

const MODULES = ['staff', 'ear']
const CLEFS = ['treble', 'bass']
const EAR_MODES = ['note', 'interval', 'direction']
const LEVELS = [1, 2, 3, 4]

/** 当前存储适配器 */
let adapter = null
/** 当前内存中的有效学习记录（含尚未落盘的待写入记录） */
let records = []
/** 已记录的唯一键集合，用于去重 */
let knownKeys = new Set()
/** 已成功落盘的唯一键集合 */
let persistedKeys = new Set()
/** 是否存在尚未落盘的记录 */
let dirty = false
/** 初始化是否成功 */
let initialized = false
/** 历史数据读取 / 解析是否失败（失败时暂停写入，避免覆盖旧数据） */
let loadFailed = false
let loadError = null
let lastWriteError = null
/** 串行写入队列 */
let writeChain = Promise.resolve()
let idSequence = 0
const listeners = new Set()

function cloneRecord(record) {
  return {
    ...record,
    expected: [...record.expected],
    actual: [...record.actual],
  }
}

function recordKey(record) {
  return `${record.module}:${record.questionId}`
}

function generateRecordId(timestamp) {
  idSequence += 1
  const random = Math.floor(Math.random() * 1e6)
    .toString(36)
    .padStart(4, '0')
  return `att-${timestamp.toString(36)}-${idSequence}-${random}`
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assertAnswerArray(value, field) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(`${field} 必须是非空数组`)
  }
  for (const item of value) {
    const type = typeof item
    if ((type !== 'string' && type !== 'number') || (type === 'number' && !Number.isFinite(item))) {
      throw new TypeError(`${field} 只能包含字符串或有限数值`)
    }
  }
  return [...value]
}

/**
 * 校验并规范化一条答题记录，非法数据抛出 TypeError / RangeError。
 * @param {object} input
 * @param {{ allowGenerateId?: boolean }} [options]
 */
export function normalizeAttemptRecord(input, options = {}) {
  const { allowGenerateId = true } = options
  if (!isPlainObject(input)) {
    throw new TypeError('学习记录必须是对象')
  }

  const { module, questionId, level, correct, elapsedMs, timestamp } = input

  if (!MODULES.includes(module)) {
    throw new RangeError(`非法的 module：${String(module)}`)
  }
  if (typeof questionId !== 'string' || !questionId.trim()) {
    throw new RangeError('questionId 必须是非空字符串')
  }
  if (!Number.isInteger(level) || !LEVELS.includes(level)) {
    throw new RangeError(`非法的 level：${String(level)}`)
  }

  let clef = input.clef ?? null
  let mode = input.mode ?? null
  if (module === 'staff') {
    if (!CLEFS.includes(clef)) {
      throw new RangeError(`识谱记录的 clef 必须是 treble 或 bass：${String(clef)}`)
    }
    if (mode !== null) {
      throw new RangeError(`识谱记录的 mode 必须为 null：${String(mode)}`)
    }
  } else {
    if (clef !== null) {
      throw new RangeError(`听音记录的 clef 必须为 null：${String(clef)}`)
    }
    if (!EAR_MODES.includes(mode)) {
      throw new RangeError(`听音记录的 mode 必须是 note、interval 或 direction：${String(mode)}`)
    }
  }

  const expected = assertAnswerArray(input.expected, 'expected')
  const actual = assertAnswerArray(input.actual, 'actual')

  if (typeof correct !== 'boolean') {
    throw new TypeError('correct 必须是布尔值')
  }
  if (!Number.isInteger(elapsedMs) || elapsedMs < 0) {
    throw new RangeError(`elapsedMs 必须是非负整数：${String(elapsedMs)}`)
  }
  if (!Number.isInteger(timestamp) || timestamp < 0) {
    throw new RangeError(`timestamp 必须是毫秒时间戳整数：${String(timestamp)}`)
  }

  let replayCount = input.replayCount ?? null
  if (module === 'staff') {
    if (replayCount !== null) {
      throw new RangeError('识谱记录的 replayCount 必须为 null')
    }
  } else if (!Number.isInteger(replayCount) || replayCount < 0) {
    throw new RangeError(`听音记录的 replayCount 必须是非负整数：${String(replayCount)}`)
  }

  let id = input.id
  if (id === undefined || id === null || id === '') {
    if (!allowGenerateId) {
      throw new RangeError('记录缺少 id')
    }
    id = generateRecordId(timestamp)
  } else if (typeof id !== 'string' || !id.trim()) {
    throw new RangeError('id 必须是非空字符串')
  }

  return {
    id,
    questionId: questionId.trim(),
    module,
    level,
    clef,
    mode,
    expected,
    actual,
    correct,
    elapsedMs,
    timestamp,
    replayCount,
  }
}

async function createDefaultAdapter() {
  const isNative =
    typeof window !== 'undefined' &&
    ((typeof window.Capacitor?.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform()) ||
      Boolean(window.androidBridge))

  if (isNative) {
    const { Preferences } = await import('@capacitor/preferences')
    return {
      async read(key) {
        const { value } = await Preferences.get({ key })
        return value ?? null
      },
      async write(key, value) {
        await Preferences.set({ key, value })
      },
      async remove(key) {
        await Preferences.remove({ key })
      },
    }
  }

  const storage = typeof window !== 'undefined' ? window.localStorage : null
  if (!storage) {
    throw new Error('当前环境不支持本地存储')
  }
  return {
    async read(key) {
      return storage.getItem(key)
    },
    async write(key, value) {
      storage.setItem(key, value)
    },
    async remove(key) {
      storage.removeItem(key)
    },
  }
}

function assertAdapter(candidate) {
  if (
    !candidate ||
    typeof candidate.read !== 'function' ||
    typeof candidate.write !== 'function'
  ) {
    throw new TypeError('存储适配器必须提供 read / write 方法')
  }
  return candidate
}

function getStorageStatus() {
  const pendingKeys = new Set([...knownKeys].filter((key) => !persistedKeys.has(key)))
  return {
    schemaVersion: SCHEMA_VERSION,
    initialized,
    ready: initialized && !loadFailed,
    loadFailed,
    loadError,
    lastWriteError,
    pendingCount: pendingKeys.size,
  }
}

function emitChange() {
  const payload = {
    records: getAttempts(),
    status: getStorageStatus(),
  }
  for (const listener of [...listeners]) {
    try {
      listener(payload)
    } catch (error) {
      console.warn('[storage] 监听器执行失败', error)
    }
  }
}

function enqueue(task) {
  const run = writeChain.then(task, task)
  writeChain = run.catch(() => {})
  return run
}

/** 写出当前全部记录（必须处于串行队列中调用） */
async function persistAll() {
  if (!adapter) {
    throw new Error('存储尚未初始化')
  }
  if (loadFailed) {
    throw new Error('历史学习记录读取失败，已暂停写入以避免覆盖原有数据')
  }
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    records: records.map(cloneRecord),
  }
  await adapter.write(STORAGE_KEY, JSON.stringify(payload))
  persistedKeys = new Set(knownKeys)
  dirty = false
}

/**
 * 初始化并加载历史数据。
 * 读取 / 解析失败时 reject，且不修改存储中的原始内容。
 * @param {{ adapter?: { read: Function, write: Function, remove?: Function } }} [options]
 */
export async function initStorage(options = {}) {
  const nextAdapter = options && options.adapter ? assertAdapter(options.adapter) : null
  // 切换到另一个存储适配器时，旧适配器的待写入记录不应带入新存储
  const switchingAdapter = Boolean(nextAdapter && nextAdapter !== adapter)
  if (nextAdapter) {
    adapter = nextAdapter
  } else if (!adapter) {
    adapter = assertAdapter(await createDefaultAdapter())
  }

  initialized = false
  loadFailed = false
  loadError = null

  let raw
  try {
    raw = await adapter.read(STORAGE_KEY)
  } catch (error) {
    loadFailed = true
    loadError = `读取学习记录失败：${error?.message ?? error}`
    emitChange()
    throw new Error(loadError)
  }

  // 初始化失败前留在内存中的待写入记录，重新初始化成功后需要保留合并
  const pendingBefore =
    !switchingAdapter && dirty
      ? records.filter((record) => !persistedKeys.has(recordKey(record)))
      : []

  const nextRecords = []
  const nextKeys = new Set()

  try {
    if (raw !== null && raw !== undefined && raw !== '') {
      const payload = JSON.parse(raw)
      if (!isPlainObject(payload)) {
        throw new Error('存储结构无效')
      }
      if (Number.isInteger(payload.schemaVersion) && payload.schemaVersion > SCHEMA_VERSION) {
        throw new Error(
          `数据版本 ${payload.schemaVersion} 高于当前支持的版本 ${SCHEMA_VERSION}`,
        )
      }
      const list = Array.isArray(payload.records) ? payload.records : []
      for (const item of list) {
        const normalized = normalizeAttemptRecord(item)
        const key = recordKey(normalized)
        if (nextKeys.has(key)) continue
        nextKeys.add(key)
        nextRecords.push(normalized)
      }
    }
  } catch (error) {
    loadFailed = true
    loadError = `解析学习记录失败：${error?.message ?? error}`
    emitChange()
    throw new Error(loadError)
  }

  let hasPending = false
  for (const pending of pendingBefore) {
    const key = recordKey(pending)
    if (nextKeys.has(key)) continue
    nextKeys.add(key)
    nextRecords.push(pending)
    hasPending = true
  }

  records = nextRecords
  knownKeys = nextKeys
  dirty = hasPending
  if (hasPending) {
    const pendingKeys = new Set(pendingBefore.map(recordKey))
    persistedKeys = new Set([...nextKeys].filter((key) => !pendingKeys.has(key)))
  } else {
    persistedKeys = new Set(nextKeys)
  }
  lastWriteError = null
  initialized = true
  loadFailed = false
  loadError = null
  emitChange()

  if (hasPending) {
    await retryPendingWrites()
  }

  return { schemaVersion: SCHEMA_VERSION, records: getAttempts() }
}

/** 返回当前有效记录的副本 */
export function getAttempts() {
  return records.map(cloneRecord)
}

/** 订阅记录 / 状态变化，返回取消订阅函数 */
export function subscribeStorage(listener) {
  if (typeof listener !== 'function') return () => {}
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 校验、去重并持久化一条记录。
 * - 重复记录返回 { saved: false, duplicate: true }；
 * - 写入失败时记录保留在内存与待写入队列中，返回 { saved: false, error }；
 * - 非法记录抛出 TypeError / RangeError。
 * @param {object} input
 * @returns {Promise<{ saved: boolean, duplicate: boolean, error: string|null, record: object|null }>}
 */
export async function saveAttempt(input) {
  const record = normalizeAttemptRecord(input)
  const key = recordKey(record)

  // 所有状态变更与写入均在串行队列中执行，保证并发保存 / 清空严格按调用顺序生效
  return enqueue(async () => {
    if (knownKeys.has(key)) {
      return { saved: false, duplicate: true, error: null, record: null }
    }

    knownKeys.add(key)
    records.push(record)
    dirty = true

    try {
      await persistAll()
      lastWriteError = null
      emitChange()
      return { saved: true, duplicate: false, error: null, record: cloneRecord(record) }
    } catch (error) {
      lastWriteError = `保存学习记录失败：${error?.message ?? error}`
      emitChange()
      return { saved: false, duplicate: false, error: lastWriteError, record: cloneRecord(record) }
    }
  })
}

/**
 * 重试待写入记录（写入失败后的恢复入口）。
 * @returns {Promise<{ saved: boolean, error: string|null }>}
 */
export function retryPendingWrites() {
  return enqueue(async () => {
    if (!dirty) {
      return { saved: true, error: null }
    }
    try {
      await persistAll()
      lastWriteError = null
      emitChange()
      return { saved: true, error: null }
    } catch (error) {
      lastWriteError = `保存学习记录失败：${error?.message ?? error}`
      emitChange()
      return { saved: false, error: lastWriteError }
    }
  })
}

/**
 * 清空学习记录（写入失败时回滚内存状态并返回错误）。
 * @returns {Promise<{ cleared: boolean, error: string|null }>}
 */
export function clearAttempts() {
  return enqueue(async () => {
    if (loadFailed) {
      return { cleared: false, error: '历史学习记录读取失败，暂无法清空' }
    }
    if (!adapter) {
      return { cleared: false, error: '存储尚未初始化' }
    }

    const previousRecords = records
    const previousKeys = knownKeys
    const previousPersisted = persistedKeys
    const previousDirty = dirty

    records = []
    knownKeys = new Set()
    persistedKeys = new Set()
    dirty = true
    emitChange()

    try {
      await persistAll()
      lastWriteError = null
      emitChange()
      return { cleared: true, error: null }
    } catch (error) {
      records = previousRecords
      knownKeys = previousKeys
      persistedKeys = previousPersisted
      dirty = previousDirty
      lastWriteError = `清空学习记录失败：${error?.message ?? error}`
      emitChange()
      return { cleared: false, error: lastWriteError }
    }
  })
}

/** 返回版本化的 JSON 数据副本 */
export function exportAttempts() {
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    records: getAttempts(),
  }
}

/** 供界面展示的存储状态（只读快照） */
export { getStorageStatus }
