<script setup>
import { computed, onMounted, onUnmounted, provide, ref } from 'vue'
import StaffTrainer from './components/StaffTrainer.vue'
import EarTrainer from './components/EarTrainer.vue'
import StudyStats from './components/StudyStats.vue'
import PitchAtlas from './components/PitchAtlas.vue'
import {
  getAttempts,
  getStorageStatus,
  initStorage,
  retryPendingWrites,
  saveAttempt,
  subscribeStorage,
} from './utils/storage.js'
import { stopAudio } from './utils/audio.js'

const modules = [
  { key: 'staff', label: '五线谱识别', component: StaffTrainer },
  { key: 'ear', label: '听音训练', component: EarTrainer },
  { key: 'atlas', label: '音高图鉴', component: PitchAtlas },
  { key: 'stats', label: '学习统计', component: StudyStats },
]

const activeKey = ref('staff')
const activeModule = computed(
  () => modules.find((item) => item.key === activeKey.value) ?? modules[0],
)

/* ---------------- 学习记录全局接入 ---------------- */

const studyRecords = ref([])
const storageStatus = ref(getStorageStatus())
const storageReady = ref(false)
/** 存储初始化完成前收到的答题事件暂存于此，避免丢失 */
const eventBuffer = []
let unsubscribeStorage = null
let eventListenerAttached = false

/** 把识谱 / 听音模块的答题事件转换为统一 AttemptRecord */
function buildRecordFromEvent(detail) {
  if (!detail || typeof detail !== 'object') return null
  if (!Array.isArray(detail.expected) || !Array.isArray(detail.actual)) return null

  if (detail.module === 'staff') {
    return {
      questionId: detail.questionId,
      module: 'staff',
      level: detail.level,
      clef: detail.clef,
      mode: null,
      expected: [...detail.expected],
      actual: [...detail.actual],
      correct: detail.correct,
      elapsedMs: detail.elapsedMs,
      timestamp: detail.timestamp,
      replayCount: null,
    }
  }

  if (detail.module === 'ear') {
    return {
      questionId: detail.questionId,
      module: 'ear',
      level: detail.level,
      clef: null,
      mode: detail.mode,
      expected: [...detail.expected],
      actual: [...detail.actual],
      correct: detail.correct,
      elapsedMs: detail.elapsedMs,
      timestamp: detail.timestamp,
      replayCount: detail.replayCount ?? null,
    }
  }

  return null
}

async function persistRecord(record) {
  try {
    // 去重与持久化失败处理均在 storage 内部完成，写入失败不影响训练页面作答
    await saveAttempt(record)
  } catch (error) {
    console.warn('[stats] 答题记录校验失败，已忽略', error)
  }
}

function handleAttemptCompleted(event) {
  const record = buildRecordFromEvent(event?.detail)
  if (!record) return
  if (!storageReady.value) {
    eventBuffer.push(record)
    return
  }
  void persistRecord(record)
}

async function setupStorage() {
  try {
    await initStorage()
    storageReady.value = true
    storageStatus.value = getStorageStatus()
    const queued = eventBuffer.splice(0)
    for (const record of queued) {
      await persistRecord(record)
    }
  } catch (error) {
    storageReady.value = false
    storageStatus.value = getStorageStatus()
    console.warn('[stats] 学习记录初始化失败', error)
  }
}

/** 供统计页面调用的重试入口：初始化失败重新加载，写入失败重试待写入队列 */
async function retryStorage() {
  if (storageStatus.value.ready) {
    if (storageStatus.value.pendingCount > 0) {
      await retryPendingWrites()
    }
    return
  }
  await setupStorage()
}

/** 应用进入后台、锁屏或页面隐藏时立即停止音频，避免残留发声 */
function handleAppHidden() {
  stopAudio()
}

function handleVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    stopAudio()
  }
}

provide('studyRecords', studyRecords)
provide('storageStatus', storageStatus)
provide('retryStorage', retryStorage)

onMounted(() => {
  unsubscribeStorage = subscribeStorage(({ records, status }) => {
    studyRecords.value = records
    storageStatus.value = status
  })
  studyRecords.value = getAttempts()
  storageStatus.value = getStorageStatus()

  if (!eventListenerAttached) {
    window.addEventListener('attempt-completed', handleAttemptCompleted)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('pagehide', handleAppHidden)
    window.addEventListener('blur', handleAppHidden)
    eventListenerAttached = true
  }
  void setupStorage()
})

onUnmounted(() => {
  if (eventListenerAttached) {
    window.removeEventListener('attempt-completed', handleAttemptCompleted)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    window.removeEventListener('pagehide', handleAppHidden)
    window.removeEventListener('blur', handleAppHidden)
    eventListenerAttached = false
  }
  stopAudio()
  unsubscribeStorage?.()
  unsubscribeStorage = null
  eventBuffer.length = 0
})
</script>

<template>
  <div class="app-shell">
    <header class="top-bar">
      <span class="brand-mark" aria-hidden="true">♪</span>
      <div class="brand-text">
        <h1>音乐学习工具箱</h1>
        <p>{{ activeModule.label }}</p>
      </div>
    </header>

    <main class="app-main">
      <component :is="activeModule.component" :key="activeModule.key" />
    </main>

    <nav class="bottom-nav" role="tablist" aria-label="模块导航">
      <button
        v-for="item in modules"
        :key="item.key"
        type="button"
        role="tab"
        class="nav-item"
        :class="{ active: activeKey === item.key }"
        :aria-selected="activeKey === item.key"
        @click="activeKey = item.key"
      >
        <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
          <template v-if="item.key === 'staff'">
            <path d="M3 7h18M3 11h18M3 15h18M3 19h18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            <circle cx="14" cy="13" r="2.6" fill="currentColor" />
          </template>
          <template v-else-if="item.key === 'ear'">
            <path d="M4 9v6h3l5 4V5L7 9H4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </template>
          <template v-else-if="item.key === 'atlas'">
            <path d="M4.5 5.5c2.4-.9 5-.8 7.5.6 2.5-1.4 5.1-1.5 7.5-.6v13.2c-2.4-.9-5-.8-7.5.6-2.5-1.4-5.1-1.5-7.5-.6V5.5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <path d="M12 6.1v13.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </template>
          <template v-else>
            <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </template>
        </svg>
        <span class="nav-label">{{ item.label }}</span>
      </button>
    </nav>
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
}

.top-bar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: calc(10px + var(--safe-top)) calc(14px + var(--safe-right)) 10px
    calc(14px + var(--safe-left));
  background: rgba(246, 244, 239, 0.9);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid rgba(228, 223, 212, 0.8);
}

.brand-mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 11px;
  background: linear-gradient(140deg, #3b5bdb, #6b8cff);
  color: #fff;
  font-size: 17px;
  box-shadow: 0 6px 14px rgba(59, 91, 219, 0.24);
}

.brand-text {
  min-width: 0;
}

.brand-text h1 {
  font-size: 16px;
  letter-spacing: 0.3px;
}

.brand-text p {
  margin: 0;
  font-size: 11px;
  color: var(--ink-soft);
}

.app-main {
  flex: 1;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  padding: 14px calc(14px + var(--safe-right))
    calc(var(--nav-height) + var(--safe-bottom) + 24px) calc(14px + var(--safe-left));
}

.bottom-nav {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  display: flex;
  gap: 2px;
  padding: 0 calc(8px + var(--safe-right)) var(--safe-bottom) calc(8px + var(--safe-left));
  background: rgba(255, 255, 255, 0.94);
  border-top: 1px solid var(--line);
  backdrop-filter: blur(12px);
}

.nav-item {
  flex: 1 1 0;
  min-width: 0;
  height: var(--nav-height);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border: 0;
  background: transparent;
  color: var(--ink-soft);
  border-radius: 12px;
  margin: 6px 0;
  transition: color 0.15s ease, background 0.15s ease;
}

.nav-item.active {
  color: var(--brand);
  background: var(--brand-soft);
}

.nav-item:active {
  transform: none;
}

.nav-icon {
  width: 22px;
  height: 22px;
  fill: none;
}

.nav-label {
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

@media (min-width: 760px) {
  .app-main {
    max-width: 900px;
    padding-top: 24px;
  }

  .brand-text h1 {
    font-size: 18px;
  }

  .bottom-nav {
    justify-content: center;
    gap: 8px;
  }

  .nav-item {
    flex: 0 1 200px;
  }

  .nav-label {
    font-size: 12px;
  }
}
</style>
