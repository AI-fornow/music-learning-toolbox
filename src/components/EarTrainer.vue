<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { createNote } from '../utils/music.js'
import { checkEarAnswer, generateEarQuestion, getEarAnswerOptions } from '../utils/ear.js'
import { playNote, playSequence, setVolume, stopAudio } from '../utils/audio.js'

const MODE_OPTIONS = [
  { value: 'note', label: '单音听辨' },
  { value: 'interval', label: '音程辨别' },
  { value: 'direction', label: '音高方向' },
]

const LEVEL_OPTIONS = [1, 2, 3, 4].map((value) => ({ value, label: `Lv.${value}` }))

const TIMBRE_OPTIONS = [
  { value: 'piano', label: '钢琴音' },
  { value: 'sine', label: '纯音' },
]

/** 单音听辨的标准参考音 C4 */
const REFERENCE_NOTE = createNote('C', 4, 0)

const mode = ref('note')
const level = ref(1)
const timbre = ref('piano')
const volumePercent = ref(25)

const question = ref(null)
const selected = ref(null)
const submitted = ref(false)
const result = ref(null)
/** 目标音是否已完整播放过（参考音与取消播放不计入） */
const hasPlayedTarget = ref(false)
/** 目标音完整播放次数（用于 replayCount，不含参考音与取消） */
const targetPlayCount = ref(0)
/** 当前播放类型：question 目标音、reference 参考音、null 空闲 */
const playingKind = ref(null)
const playbackError = ref('')

const session = reactive({
  total: 0,
  correct: 0,
  streak: 0,
  bestStreak: 0,
})

/** 播放任务版本号：每次开始播放、停止、换题都会递增，防止旧 Promise 污染状态 */
let playVersion = 0
let active = true
/** 首次完整播放目标音结束的时刻，作为反应计时起点 */
let firstPlayFinishedAt = 0

const options = computed(() => getEarAnswerOptions(mode.value, level.value))
const isSingleNote = computed(() => mode.value === 'note')
const canSubmit = computed(
  () =>
    Boolean(question.value) &&
    hasPlayedTarget.value &&
    selected.value !== null &&
    !submitted.value,
)
const accuracy = computed(() =>
  session.total === 0 ? 0 : Math.round((session.correct / session.total) * 100),
)
const selectedLabel = computed(
  () => options.value.find((option) => option.value === selected.value)?.label ?? '',
)
const modeLabel = computed(
  () => MODE_OPTIONS.find((item) => item.value === mode.value)?.label ?? '',
)
const playButtonLabel = computed(() => {
  if (playingKind.value === 'question') return '播放中…'
  return hasPlayedTarget.value ? '重听题目' : '播放题目'
})
const answerLabelText = computed(() => {
  if (mode.value === 'note') return '选择音名'
  if (mode.value === 'interval') return '选择音程'
  return '选择音高方向'
})
const playTip = computed(() => {
  if (mode.value === 'note') return '先播放标准音 C4 作参照，再播放题目音判断音名。'
  if (mode.value === 'interval') return '完整听完两个音，判断它们之间的音程。'
  return '完整听完两个音，判断第二个音相比第一个音更高、更低还是相同。'
})
const feedback = computed(() => {
  if (result.value) {
    return result.value.correct
      ? { state: 'correct', message: `回答正确：${result.value.answerLabel}` }
      : { state: 'wrong', message: `回答错误，正确答案是 ${result.value.answerLabel}` }
  }
  if (!hasPlayedTarget.value) {
    return { state: 'idle', message: '点击「播放题目」完整听完目标音后才能作答，可重复播放。' }
  }
  if (selected.value === null) {
    return { state: 'idle', message: '已完整播放，请选择你听到的答案。' }
  }
  return { state: 'idle', message: '已选择答案，点击「提交」查看结果。' }
})

/** 当前题目与播放任务是否仍然有效 */
function isCurrent(questionId, version) {
  return active && question.value?.id === questionId && playVersion === version
}

function newQuestion() {
  stopAudio()
  playVersion += 1
  playingKind.value = null

  question.value = generateEarQuestion({ mode: mode.value, level: level.value })
  selected.value = null
  submitted.value = false
  result.value = null
  hasPlayedTarget.value = false
  targetPlayCount.value = 0
  firstPlayFinishedAt = 0
  playbackError.value = ''
}

function changeMode(value) {
  if (mode.value === value) return
  mode.value = value
  newQuestion()
}

function changeLevel(value) {
  if (level.value === value) return
  level.value = value
  newQuestion()
}

function changeTimbre(value) {
  if (timbre.value === value) return
  timbre.value = value
}

function applyVolume() {
  setVolume(volumePercent.value / 100)
}

function playTargetAudio(playOptions) {
  return isSingleNote.value
    ? playNote(question.value.notes[0], playOptions)
    : playSequence(question.value.notes, playOptions)
}

async function startPlayback(kind) {
  if (!question.value) return

  const questionId = question.value.id
  playVersion += 1
  const version = playVersion
  playingKind.value = kind
  playbackError.value = ''

  const playOptions = { timbre: timbre.value, volume: volumePercent.value / 100 }

  try {
    const outcome =
      kind === 'reference'
        ? await playNote(REFERENCE_NOTE, playOptions)
        : await playTargetAudio(playOptions)

    if (!isCurrent(questionId, version)) return

    playingKind.value = null
    if (outcome.status === 'completed' && kind === 'question') {
      hasPlayedTarget.value = true
      targetPlayCount.value += 1
      if (!firstPlayFinishedAt) {
        firstPlayFinishedAt = performance.now()
      }
    }
  } catch (error) {
    if (!isCurrent(questionId, version)) return
    playingKind.value = null
    playbackError.value = `播放失败：${error?.message ?? '未知错误'}，请确认设备音频可用后重试。`
  }
}

function stopPlaybackNow() {
  stopAudio()
  playVersion += 1
  playingKind.value = null
}

function choose(option) {
  if (submitted.value) return
  selected.value = option.value
}

function submit() {
  if (!canSubmit.value) return

  submitted.value = true
  const judged = checkEarAnswer(question.value, selected.value)
  result.value = judged

  session.total += 1
  if (judged.correct) {
    session.correct += 1
    session.streak += 1
    session.bestStreak = Math.max(session.bestStreak, session.streak)
  } else {
    session.streak = 0
  }

  const startAt = firstPlayFinishedAt || performance.now()
  const elapsedMs = Math.max(0, Math.round(performance.now() - startAt))

  window.dispatchEvent(
    new CustomEvent('attempt-completed', {
      detail: {
        questionId: question.value.id,
        module: 'ear',
        mode: mode.value,
        level: level.value,
        expected: [question.value.correctAnswer],
        actual: [selected.value],
        correct: judged.correct,
        elapsedMs,
        timestamp: Date.now(),
        replayCount: targetPlayCount.value,
      },
    }),
  )
}

onMounted(() => {
  active = true
  setVolume(volumePercent.value / 100)
  newQuestion()
})

onUnmounted(() => {
  active = false
  playVersion += 1
  stopAudio()
})
</script>

<template>
  <section class="module">
    <header class="module-head">
      <h2>听音训练</h2>
      <p>播放题目音频后作答，可重复播放，完整听过目标音才能提交。</p>
    </header>

    <div class="layout">
      <div class="card">
        <div class="card-head">
          <h3>训练设置</h3>
          <span class="tag">{{ modeLabel }}</span>
        </div>

        <div class="field">
          <span class="field-label">训练模式</span>
          <div class="segmented segmented-wrap">
            <button
              v-for="item in MODE_OPTIONS"
              :key="item.value"
              type="button"
              class="seg-btn"
              :class="{ active: mode === item.value }"
              @click="changeMode(item.value)"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <div class="field">
          <span class="field-label">难度</span>
          <div class="segmented">
            <button
              v-for="item in LEVEL_OPTIONS"
              :key="item.value"
              type="button"
              class="seg-btn"
              :class="{ active: level === item.value }"
              @click="changeLevel(item.value)"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <div class="field">
          <span class="field-label">音色</span>
          <div class="segmented">
            <button
              v-for="item in TIMBRE_OPTIONS"
              :key="item.value"
              type="button"
              class="seg-btn"
              :class="{ active: timbre === item.value }"
              @click="changeTimbre(item.value)"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <div class="field">
          <span class="field-label">音量 {{ volumePercent }}%</span>
          <input
            v-model.number="volumePercent"
            class="volume-slider"
            type="range"
            min="0"
            max="100"
            step="1"
            aria-label="音量"
            @input="applyVolume"
          />
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h3>播放与作答</h3>
          <span class="tag">{{ playingKind === 'question' ? '播放中' : hasPlayedTarget ? '已播放' : '未播放' }}</span>
        </div>

        <div class="play-panel">
          <button
            type="button"
            class="play-btn"
            :class="{ playing: playingKind === 'question' }"
            @click="startPlayback('question')"
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M8 5v14l11-7z" fill="currentColor" />
            </svg>
            <span>{{ playButtonLabel }}</span>
          </button>

          <div class="play-secondary">
            <button
              v-if="isSingleNote"
              type="button"
              class="btn"
              :disabled="playingKind === 'reference'"
              @click="startPlayback('reference')"
            >
              {{ playingKind === 'reference' ? '参考音播放中…' : '播放标准音 C4' }}
            </button>
            <button type="button" class="btn" :disabled="!playingKind" @click="stopPlaybackNow">
              停止
            </button>
          </div>

          <p class="play-tip">{{ playTip }}</p>
          <p v-if="playbackError" class="play-error">{{ playbackError }}</p>
        </div>

        <p class="answer-label">{{ answerLabelText }}</p>
        <div class="option-grid">
          <button
            v-for="option in options"
            :key="String(option.value)"
            type="button"
            class="option-btn"
            :class="{ selected: selected === option.value }"
            :disabled="submitted"
            @click="choose(option)"
          >
            {{ option.label }}
          </button>
        </div>

        <div class="answer-bar">
          <div class="answer-preview">
            <span class="preview-label">当前答案</span>
            <span v-if="selected === null" class="preview-empty">尚未选择</span>
            <span v-else class="preview-chip">{{ selectedLabel }}</span>
          </div>
          <div class="answer-actions">
            <button type="button" class="btn" @click="newQuestion">下一题</button>
            <button type="button" class="btn btn-primary" :disabled="!canSubmit" @click="submit">
              提交
            </button>
          </div>
        </div>
      </div>

      <div class="card feedback-card">
        <div class="card-head">
          <h3>答题反馈</h3>
          <span class="tag">{{ submitted ? '已提交' : '待作答' }}</span>
        </div>
        <div class="feedback" :class="feedback.state">{{ feedback.message }}</div>

        <div class="session-bar">
          <div class="session-item">
            <span>累计</span><strong>{{ session.total }}</strong>
          </div>
          <div class="session-item">
            <span>正确</span><strong>{{ session.correct }}</strong>
          </div>
          <div class="session-item">
            <span>连击</span><strong>{{ session.streak }}</strong>
          </div>
          <div class="session-item">
            <span>最高连击</span><strong>{{ session.bestStreak }}</strong>
          </div>
          <div class="session-item">
            <span>正确率</span><strong>{{ accuracy }}%</strong>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.module {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.module-head h2 {
  font-size: 18px;
}

.module-head p {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--ink-soft);
}

.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

.segmented-wrap {
  flex-wrap: wrap;
}

.segmented-wrap .seg-btn {
  flex: 1 1 30%;
}

.volume-slider {
  width: 100%;
  height: 44px;
  margin: 0;
  accent-color: var(--brand);
  touch-action: pan-x;
}

.play-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.play-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 52px;
  padding: 12px;
  border: 1px solid var(--brand);
  border-radius: 14px;
  background: var(--brand);
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  transition: background 0.15s ease, transform 0.08s ease;
}

.play-btn:active {
  transform: scale(0.99);
}

.play-btn.playing {
  background: var(--brand-soft);
  color: var(--brand);
}

.play-secondary {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.play-secondary .btn {
  flex: 1 1 140px;
  min-height: 44px;
}

.play-tip {
  margin: 0;
  font-size: 12px;
  color: var(--ink-soft);
}

.play-error {
  margin: 0;
  font-size: 12px;
  color: var(--warn);
  background: var(--warn-soft);
  border-radius: 10px;
  padding: 8px 12px;
}

.answer-label {
  margin: 16px 0 8px;
  font-size: 13px;
  color: var(--ink-soft);
}

.answer-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 14px;
}

.answer-preview {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.preview-label {
  font-size: 12px;
  color: var(--ink-soft);
}

.preview-empty {
  font-size: 12px;
  color: var(--ink-soft);
}

.preview-chip {
  min-width: 34px;
  text-align: center;
  font-size: 14px;
  font-weight: 600;
  color: var(--brand);
  background: var(--brand-soft);
  border-radius: 8px;
  padding: 4px 10px;
}

.answer-actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

.answer-actions .btn {
  min-height: 44px;
}

.session-bar {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(62px, 1fr));
  gap: 8px;
  margin-top: 14px;
}

.session-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 4px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-soft);
}

.session-item span {
  font-size: 11px;
  color: var(--ink-soft);
}

.session-item strong {
  font-size: 15px;
  color: var(--brand);
}

button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

button:disabled:active {
  transform: none;
}

@media (min-width: 760px) {
  .layout {
    grid-template-columns: 320px minmax(0, 1fr);
    gap: 16px;
  }

  .feedback-card {
    grid-column: 1 / -1;
  }
}
</style>
