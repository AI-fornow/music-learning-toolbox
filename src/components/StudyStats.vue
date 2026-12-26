<script setup>
import { computed, inject, onMounted, onUnmounted, ref } from 'vue'
import {
  clearAttempts,
  exportAttempts,
  getAttempts,
  getStorageStatus,
  retryPendingWrites,
  subscribeStorage,
} from '../utils/storage.js'
import {
  calculateDailyStats,
  calculateEarModeStats,
  calculateLevelStats,
  calculateModuleStats,
  calculateOverview,
  calculateWeaknesses,
} from '../utils/statistics.js'

const EAR_MODES = [
  { value: 'note', label: '单音听辨' },
  { value: 'interval', label: '音程辨别' },
  { value: 'direction', label: '音高方向' },
]

const injectedRecords = inject('studyRecords', null)
const injectedStatus = inject('storageStatus', null)
const injectedRetry = inject('retryStorage', null)

const localRecords = ref(getAttempts())
const localStatus = ref(getStorageStatus())
let unsubscribe = null

const records = computed(() => (injectedRecords ? injectedRecords.value : localRecords.value))
const status = computed(() => (injectedStatus ? injectedStatus.value : localStatus.value))

const overview = computed(() => calculateOverview(records.value))
const moduleStats = computed(() => calculateModuleStats(records.value))
const dailyStats = computed(() => calculateDailyStats(records.value, 7))
const staffLevels = computed(() => calculateLevelStats(records.value, 'staff'))
const staffClefs = computed(() =>
  calculateWeaknesses(records.value, { module: 'staff', category: 'clef' }),
)
const staffNoteItems = computed(() =>
  calculateWeaknesses(records.value, { module: 'staff', category: 'note' }),
)
const weakStaffNotes = computed(() => staffNoteItems.value.filter((item) => item.weak))
const insufficientStaffNotes = computed(() =>
  staffNoteItems.value.filter((item) => item.insufficient),
)
const earModeStats = computed(() => calculateEarModeStats(records.value))
const earWeaknesses = computed(() => {
  const map = {}
  for (const mode of EAR_MODES) {
    map[mode.value] = calculateWeaknesses(records.value, {
      module: 'ear',
      mode: mode.value,
    }).filter((item) => item.weak)
  }
  return map
})
const trendMax = computed(() => Math.max(1, ...dailyStats.value.map((day) => day.total)))

const storageAlert = computed(() => {
  const state = status.value
  if (state.loadFailed) {
    return {
      kind: 'error',
      text: state.loadError || '历史学习记录读取失败，已暂停写入以避免覆盖原有数据。',
      action: '重新读取',
    }
  }
  if (state.lastWriteError) {
    return {
      kind: 'warn',
      text: `${state.lastWriteError}（待保存 ${state.pendingCount} 条记录，可重试）`,
      action: '重试保存',
    }
  }
  return null
})

const notice = ref(null)
const confirmingClear = ref(false)
const busy = ref(false)

function formatPercent(value) {
  return value === null || value === undefined ? '—' : `${value}%`
}

function formatDuration(ms) {
  if (ms === null || ms === undefined) return '—'
  if (ms < 1000) return `${ms} 毫秒`
  return `${(ms / 1000).toFixed(1)} 秒`
}

function pad(value) {
  return String(value).padStart(2, '0')
}

function formatDateTime(timestamp) {
  if (!timestamp) return '—'
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`
}

function trendHeight(day) {
  if (!day.hasData) return '4px'
  return `${Math.max(8, Math.round((day.total / trendMax.value) * 100))}%`
}

async function handleRetry() {
  try {
    if (injectedRetry) {
      await injectedRetry()
    } else if (status.value.ready) {
      await retryPendingWrites()
    }
  } catch (error) {
    notice.value = { type: 'wrong', text: `重试失败：${error?.message ?? '未知错误'}` }
  }
}

function isNativePlatform() {
  return Boolean(
    typeof window !== 'undefined' &&
      ((typeof window.Capacitor?.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform()) ||
        window.androidBridge),
  )
}

/** 安卓 WebView 中 Blob 下载不可靠：写入应用缓存目录后调用系统分享面板保存 / 分享 */
async function shareExportedFile(json, fileName, count) {
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
  const { Share } = await import('@capacitor/share')
  const written = await Filesystem.writeFile({
    path: fileName,
    data: json,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  })
  await Share.share({
    title: '音乐学习工具箱学习记录',
    text: `共 ${count} 条学习记录（JSON）`,
    url: written.uri,
    dialogTitle: '保存或分享学习记录',
  })
}

async function handleExport() {
  try {
    const data = exportAttempts()
    const json = JSON.stringify(data, null, 2)
    const date = new Date()
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    const fileName = `music-toolbox-attempts-${stamp}.json`

    if (isNativePlatform()) {
      await shareExportedFile(json, fileName, data.records.length)
      notice.value = {
        type: 'correct',
        text: `已生成 ${fileName}（${data.records.length} 条记录），请通过系统面板保存或分享。`,
      }
      return
    }

    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    notice.value = {
      type: 'correct',
      text: `已生成 ${fileName} 并触发浏览器下载（${data.records.length} 条记录），请在下载目录查看。`,
    }
  } catch (error) {
    notice.value = {
      type: 'wrong',
      text: `导出失败：${error?.message ?? '未知错误'}。学习记录仍保留在本机，可稍后重试。`,
    }
  }
}

function askClear() {
  notice.value = null
  confirmingClear.value = true
}

function cancelClear() {
  if (busy.value) return
  confirmingClear.value = false
}

async function confirmClear() {
  if (busy.value) return
  busy.value = true
  try {
    const result = await clearAttempts()
    if (result.cleared) {
      confirmingClear.value = false
      notice.value = { type: 'correct', text: '学习记录已清空，统计已恢复为空状态。' }
    } else {
      notice.value = { type: 'wrong', text: result.error ?? '清空学习记录失败' }
    }
  } catch (error) {
    notice.value = { type: 'wrong', text: `清空失败：${error?.message ?? '未知错误'}` }
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  if (!injectedRecords) {
    unsubscribe = subscribeStorage(({ records: nextRecords, status: nextStatus }) => {
      localRecords.value = nextRecords
      localStatus.value = nextStatus
    })
  }
})

onUnmounted(() => {
  unsubscribe?.()
  unsubscribe = null
})
</script>

<template>
  <section class="module">
    <header class="module-head">
      <h2>学习统计</h2>
      <p>根据五线谱识别与听音训练记录，查看累计表现、最近趋势与薄弱知识点。</p>
    </header>

    <div v-if="storageAlert" class="storage-alert" :class="storageAlert.kind">
      <span>{{ storageAlert.text }}</span>
      <button type="button" class="btn btn-small" @click="handleRetry">
        {{ storageAlert.action }}
      </button>
    </div>

    <p v-if="notice" class="feedback" :class="notice.type">{{ notice.text }}</p>

    <div class="overview-grid">
      <div class="card overview-card">
        <span class="metric-label">累计答题数</span>
        <strong class="metric-value">{{ overview.total }}</strong>
        <span class="metric-unit">题</span>
      </div>
      <div class="card overview-card">
        <span class="metric-label">总体正确率</span>
        <strong class="metric-value">{{ formatPercent(overview.accuracy) }}</strong>
        <span class="metric-unit">{{ overview.correctCount }} 题正确</span>
      </div>
      <div class="card overview-card">
        <span class="metric-label">累计学习天数</span>
        <strong class="metric-value">{{ overview.studyDays }}</strong>
        <span class="metric-unit">天</span>
      </div>
      <div class="card overview-card">
        <span class="metric-label">平均答题用时</span>
        <strong class="metric-value metric-value-small">{{ formatDuration(overview.averageElapsedMs) }}</strong>
        <span class="metric-unit">不含页面停留与音频播放</span>
      </div>
    </div>

    <p class="status-line">
      {{ overview.hasData ? `最近学习时间：${formatDateTime(overview.lastStudiedAt)}` : '还没有学习记录，完成一次识谱或听音练习后这里会自动更新。' }}
    </p>

    <div class="card">
      <div class="card-head">
        <h3>最近七天学习趋势</h3>
        <span class="tag">按本地日期</span>
      </div>
      <template v-if="overview.hasData">
        <div class="trend-chart">
          <div v-for="day in dailyStats" :key="day.date" class="trend-day">
            <span class="trend-count">{{ day.total }}</span>
            <div class="trend-bar-wrap">
              <div
                class="trend-bar"
                :class="{ empty: !day.hasData }"
                :style="{ height: trendHeight(day) }"
              ></div>
            </div>
            <span class="trend-acc">{{ day.accuracy === null ? '—' : `${day.accuracy}%` }}</span>
            <span class="trend-date">{{ day.label }}</span>
          </div>
        </div>
        <p class="hint">柱高表示当日答题数量，百分比为当日正确率；没有训练的日期显示为空白，不计算正确率。</p>
      </template>
      <div v-else class="empty-box">
        <strong>暂无趋势数据</strong>
        <span>完成练习后，这里会显示最近七天每日答题数量与正确率</span>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3>五线谱识别表现</h3>
        <span class="tag">累计 {{ moduleStats.staff.total }} 题</span>
      </div>
      <template v-if="moduleStats.staff.hasData">
        <p class="sub-title">谱号</p>
        <div class="stat-list">
          <div v-for="item in staffClefs" :key="item.key" class="stat-row">
            <span class="stat-name">{{ item.label }}</span>
            <div class="stat-track">
              <div class="stat-fill" :style="{ width: `${item.accuracy ?? 0}%` }"></div>
            </div>
            <span class="stat-value">{{ item.total }} 题 · {{ formatPercent(item.accuracy) }}</span>
          </div>
        </div>

        <p class="sub-title">难度</p>
        <div class="stat-list">
          <div v-for="item in staffLevels" :key="item.level" class="stat-row">
            <span class="stat-name">Lv.{{ item.level }}</span>
            <div class="stat-track">
              <div class="stat-fill" :style="{ width: `${item.accuracy ?? 0}%` }"></div>
            </div>
            <span class="stat-value">
              {{ item.hasData ? `${item.total} 题 · ${formatPercent(item.accuracy)}` : '暂无记录' }}
            </span>
          </div>
        </div>

        <p class="sub-title">薄弱音符</p>
        <ul v-if="weakStaffNotes.length" class="weak-list">
          <li v-for="item in weakStaffNotes" :key="item.key" class="weak-item">
            <span class="weak-name">{{ item.label }}</span>
            <span class="weak-meta">
              正确率 {{ formatPercent(item.accuracy) }} · 错误 {{ item.wrongCount }}/{{ item.total }} 次
            </span>
          </li>
        </ul>
        <p v-else class="hint">暂无薄弱音符，继续保持。</p>
        <p v-if="insufficientStaffNotes.length" class="hint">
          样本不足 3 次的音符（{{
            insufficientStaffNotes.map((item) => `${item.label} ${item.total} 次`).join('、')
          }}）暂不认定为薄弱项。
        </p>
      </template>
      <div v-else class="empty-box">
        <strong>暂无识谱数据</strong>
        <span>完成五线谱识别练习后，这里会显示谱号、难度与薄弱音符分析</span>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3>听音训练表现</h3>
        <span class="tag">累计 {{ moduleStats.ear.total }} 题</span>
      </div>
      <template v-if="moduleStats.ear.hasData">
        <div class="mode-grid">
          <div v-for="mode in EAR_MODES" :key="mode.value" class="mode-card">
            <span class="mode-name">{{ mode.label }}</span>
            <strong class="mode-accuracy">
              {{ earModeStats[mode.value].hasData ? formatPercent(earModeStats[mode.value].accuracy) : '—' }}
            </strong>
            <span class="mode-sub">
              {{ earModeStats[mode.value].hasData ? `${earModeStats[mode.value].total} 题` : '暂无记录' }}
            </span>
          </div>
        </div>

        <template v-for="mode in EAR_MODES" :key="`weak-${mode.value}`">
          <p class="sub-title">{{ mode.label }} · 薄弱知识点</p>
          <ul v-if="earWeaknesses[mode.value].length" class="weak-list">
            <li v-for="item in earWeaknesses[mode.value]" :key="item.key" class="weak-item">
              <span class="weak-name">{{ item.label }}</span>
              <span class="weak-meta">
                正确率 {{ formatPercent(item.accuracy) }} · 错误 {{ item.wrongCount }}/{{ item.total }} 次
              </span>
            </li>
          </ul>
          <p v-else class="hint">
            {{
              earModeStats[mode.value].hasData
                ? '暂无薄弱知识点（样本少于 3 次不认定为薄弱项）。'
                : '该模式暂无训练记录。'
            }}
          </p>
        </template>
      </template>
      <div v-else class="empty-box">
        <strong>暂无听音数据</strong>
        <span>完成听音训练后，这里会显示三种模式的正确率与薄弱知识点</span>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3>数据管理</h3>
        <span class="tag">{{ overview.total }} 条记录</span>
      </div>
      <p class="hint">学习记录只保存在本机，支持离线使用；导出内容为带版本号的 JSON 数据。</p>
      <div class="data-actions">
        <button
          type="button"
          class="btn"
          :disabled="overview.total === 0"
          @click="handleExport"
        >
          导出学习记录（JSON）
        </button>
        <button
          type="button"
          class="btn btn-danger"
          :disabled="overview.total === 0 || busy"
          @click="askClear"
        >
          清空学习记录
        </button>
      </div>

      <div v-if="confirmingClear" class="confirm-box">
        <p>确认清空全部 {{ overview.total }} 条学习记录？清空后无法恢复。</p>
        <div class="confirm-actions">
          <button type="button" class="btn" :disabled="busy" @click="cancelClear">取消</button>
          <button type="button" class="btn btn-danger" :disabled="busy" @click="confirmClear">
            {{ busy ? '清空中…' : '确认清空' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.module {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.module-head h2 {
  font-size: 18px;
}

.module-head p {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--ink-soft);
}

.storage-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 12px;
  background: var(--warn-soft);
  color: var(--warn);
}

.storage-alert.warn {
  background: var(--pend-soft);
  color: var(--pend);
}

.btn-small {
  min-height: 44px;
  padding: 8px 14px;
  font-size: 13px;
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.overview-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px;
  min-width: 0;
}

.metric-label {
  font-size: 12px;
  color: var(--ink-soft);
}

.metric-value {
  font-size: 24px;
  line-height: 1.15;
  color: var(--brand);
}

.metric-value-small {
  font-size: 18px;
}

.metric-unit {
  font-size: 11px;
  color: var(--ink-soft);
}

.status-line {
  margin: 0;
  font-size: 12px;
  color: var(--ink-soft);
}

.hint {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--ink-soft);
}

.sub-title {
  margin: 14px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

/* ---------- 趋势图 ---------- */

.trend-chart {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  align-items: end;
}

.trend-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.trend-count {
  font-size: 11px;
  color: var(--ink);
  font-weight: 600;
}

.trend-bar-wrap {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 100%;
  height: 88px;
}

.trend-bar {
  width: 60%;
  max-width: 20px;
  min-height: 4px;
  border-radius: 6px 6px 2px 2px;
  background: var(--brand);
  opacity: 0.85;
}

.trend-bar.empty {
  background: var(--line);
  opacity: 1;
}

.trend-acc {
  font-size: 10px;
  color: var(--ink-soft);
  white-space: nowrap;
}

.trend-date {
  font-size: 10px;
  color: var(--ink-soft);
  white-space: nowrap;
}

/* ---------- 正确率条 ---------- */

.stat-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.stat-row {
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.stat-name {
  color: var(--ink);
  white-space: nowrap;
}

.stat-track {
  height: 8px;
  border-radius: 999px;
  background: #f0ede5;
  overflow: hidden;
}

.stat-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--brand);
}

.stat-value {
  color: var(--ink-soft);
  font-size: 11px;
  white-space: nowrap;
}

/* ---------- 薄弱知识点 ---------- */

.weak-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.weak-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--surface-soft);
}

.weak-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--warn);
}

.weak-meta {
  font-size: 11px;
  color: var(--ink-soft);
}

.mode-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.mode-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 10px 4px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface-soft);
  min-width: 0;
}

.mode-name {
  font-size: 11px;
  color: var(--ink-soft);
  white-space: nowrap;
}

.mode-accuracy {
  font-size: 17px;
  color: var(--brand);
}

.mode-sub {
  font-size: 10px;
  color: var(--ink-soft);
}

.data-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}

.data-actions .btn {
  flex: 1 1 140px;
}

.btn-danger {
  border-color: #f0c4ae;
  background: var(--warn-soft);
  color: var(--warn);
  font-weight: 600;
}

.confirm-box {
  margin-top: 12px;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid #f0c4ae;
  background: var(--warn-soft);
}

.confirm-box p {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--warn);
}

.confirm-actions {
  display: flex;
  gap: 8px;
}

.confirm-actions .btn {
  flex: 1;
}

button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

button:disabled:active {
  transform: none;
}

@media (min-width: 760px) {
  .overview-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 14px;
  }

  .metric-value {
    font-size: 28px;
  }

  .metric-value-small {
    font-size: 22px;
  }

  .stat-row {
    grid-template-columns: 74px minmax(0, 1fr) auto;
    font-size: 13px;
  }
}
</style>
