<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { CLEF_OPTIONS, checkStaffAnswer, generateStaffQuestion } from '../utils/music.js'
import {
  HEAD_ROTATION,
  HEAD_RX,
  HEAD_RY,
  buildStaffGeometry,
} from '../utils/staffLayout.js'

const LEVEL_OPTIONS = [
  { value: 1, label: 'Lv.1' },
  { value: 2, label: 'Lv.2' },
  { value: 3, label: 'Lv.3' },
  { value: 4, label: 'Lv.4' },
]

const NOTE_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B']

const ACCIDENTAL_OPTIONS = [
  { value: '', label: '自然音' },
  { value: '#', label: '升号' },
  { value: 'b', label: '降号' },
]

const clef = ref('treble')
const level = ref(1)
const question = ref(null)
/** 已构建的答案（Lv.3 已合并升降记号，如 C#） */
const answers = ref([])
const submitted = ref(false)
const result = ref(null)
/** Lv.3 当前选中的音名与升降记号 */
const selectedName = ref('')
const selectedAccidental = ref('')

const session = reactive({
  total: 0,
  correct: 0,
  streak: 0,
  bestStreak: 0,
})

/** 题目生成时刻（performance.now），用于计算首次有效提交的反应时间 */
let questionStartedAt = 0

const geometry = computed(() => (question.value ? buildStaffGeometry(question.value) : null))
const isMultiNote = computed(() => level.value === 4)
const canSubmit = computed(() => {
  if (submitted.value) return false
  return answers.value.length === (isMultiNote.value ? 2 : 1)
})
const accuracy = computed(() =>
  session.total === 0 ? 0 : Math.round((session.correct / session.total) * 100),
)
const clefLabel = computed(
  () => CLEF_OPTIONS.find((item) => item.value === clef.value)?.label ?? '',
)
const levelLabel = computed(
  () => LEVEL_OPTIONS.find((item) => item.value === level.value)?.label ?? '',
)
const feedback = computed(() => {
  if (result.value) {
    return result.value.correct
      ? { state: 'correct', message: `回答正确：${result.value.answerLabel}` }
      : { state: 'wrong', message: `回答错误，正确答案是 ${result.value.answerLabel}` }
  }
  if (level.value === 4) {
    return { state: 'idle', message: '请按从左到右的顺序依次选择两个音名，选满两个后提交。' }
  }
  if (level.value === 3) {
    return { state: 'idle', message: '先选择音名，再选择升降记号，然后提交。' }
  }
  return { state: 'idle', message: '请选择你看到的音名，然后提交。' }
})

function newQuestion() {
  question.value = generateStaffQuestion({ clef: clef.value, level: level.value })
  answers.value = []
  submitted.value = false
  result.value = null
  selectedName.value = ''
  selectedAccidental.value = ''
  questionStartedAt = performance.now()
}

function changeClef(value) {
  if (clef.value === value) return
  clef.value = value
  newQuestion()
}

function changeLevel(value) {
  if (level.value === value) return
  level.value = value
  newQuestion()
}

function chooseName(name) {
  if (submitted.value) return

  if (level.value === 3) {
    selectedName.value = name
    answers.value = [`${name}${selectedAccidental.value}`]
    return
  }
  if (level.value === 4) {
    if (answers.value.length >= 2) return
    answers.value = [...answers.value, name]
    return
  }
  answers.value = [name]
}

function chooseAccidental(value) {
  if (submitted.value) return
  selectedAccidental.value = value
  if (selectedName.value) {
    answers.value = [`${selectedName.value}${value}`]
  }
}

function undoLast() {
  if (submitted.value) return
  answers.value = answers.value.slice(0, -1)
}

function submitAnswer() {
  if (!canSubmit.value || !question.value) return

  submitted.value = true
  const judged = checkStaffAnswer(question.value, answers.value)
  result.value = judged

  session.total += 1
  if (judged.correct) {
    session.correct += 1
    session.streak += 1
    session.bestStreak = Math.max(session.bestStreak, session.streak)
  } else {
    session.streak = 0
  }

  const elapsedMs = Math.max(0, Math.round(performance.now() - questionStartedAt))

  // 答题完成事件：每道题首次有效提交时触发一次，后续统计模块在此接入
  window.dispatchEvent(
    new CustomEvent('attempt-completed', {
      detail: {
        questionId: question.value.id,
        module: 'staff',
        clef: clef.value,
        level: level.value,
        expected: [...question.value.correctAnswers],
        actual: [...answers.value],
        correct: judged.correct,
        elapsedMs,
        timestamp: Date.now(),
      },
    }),
  )
}

onMounted(newQuestion)
</script>

<template>
  <section class="module">
    <header class="module-head">
      <h2>五线谱识别</h2>
      <p>观察五线谱上的音符位置，选出对应的音名（看谱认音，非图片识别）。</p>
    </header>

    <div class="layout">
      <div class="card">
        <div class="card-head">
          <h3>练习设置</h3>
          <span class="tag">{{ levelLabel }}</span>
        </div>

        <div class="field">
          <span class="field-label">谱号</span>
          <div class="segmented">
            <button
              v-for="item in CLEF_OPTIONS"
              :key="item.value"
              type="button"
              class="seg-btn"
              :class="{ active: clef === item.value }"
              @click="changeClef(item.value)"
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

        <button type="button" class="btn btn-primary btn-block" @click="newQuestion">
          换一题
        </button>
      </div>

      <div class="card">
        <div class="card-head">
          <h3>五线谱</h3>
          <span class="tag">{{ clefLabel }} · {{ levelLabel }}</span>
        </div>

        <div class="staff-paper">
          <svg
            v-if="geometry"
            class="staff-svg"
            :viewBox="geometry.viewBox"
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="五线谱题目"
          >
            <line
              v-for="(lineY, index) in geometry.staffLines"
              :key="`staff-${index}`"
              class="staff-line"
              :x1="geometry.staffX1"
              :x2="geometry.staffX2"
              :y1="lineY"
              :y2="lineY"
            />
            <path class="clef" :d="geometry.clefPath" fill-rule="evenodd" />

            <template v-for="(item, index) in geometry.noteItems" :key="`note-${index}`">
              <line
                v-for="(ledgerY, ledgerIndex) in item.ledgerLines"
                :key="`ledger-${index}-${ledgerIndex}`"
                class="ledger-line"
                :x1="item.ledgerX1"
                :x2="item.ledgerX2"
                :y1="ledgerY"
                :y2="ledgerY"
              />
              <path
                v-if="item.accidental"
                class="accidental"
                :d="item.accidental.path"
                :transform="`translate(${item.accidental.x} ${item.accidental.y})`"
              />
              <line
                class="stem"
                :x1="item.stem.x"
                :y1="item.stem.y1"
                :x2="item.stem.x"
                :y2="item.stem.y2"
              />
              <ellipse
                class="note-head"
                :cx="item.x"
                :cy="item.y"
                :rx="HEAD_RX"
                :ry="HEAD_RY"
                :transform="`rotate(${HEAD_ROTATION} ${item.x} ${item.y})`"
              />
            </template>
          </svg>
        </div>

        <template v-if="level === 3">
          <p class="answer-label">音名</p>
          <div class="option-grid">
            <button
              v-for="name in NOTE_NAMES"
              :key="name"
              type="button"
              class="option-btn"
              :class="{ selected: selectedName === name }"
              :disabled="submitted"
              @click="chooseName(name)"
            >
              {{ name }}
            </button>
          </div>

          <p class="answer-label">升降记号</p>
          <div class="segmented">
            <button
              v-for="item in ACCIDENTAL_OPTIONS"
              :key="item.label"
              type="button"
              class="seg-btn"
              :class="{ active: selectedAccidental === item.value }"
              :disabled="submitted"
              @click="chooseAccidental(item.value)"
            >
              {{ item.label }}
            </button>
          </div>
        </template>

        <template v-else>
          <p class="answer-label">{{ isMultiNote ? '依次选择两个音名' : '选择音名' }}</p>
          <div class="option-grid">
            <button
              v-for="name in NOTE_NAMES"
              :key="name"
              type="button"
              class="option-btn"
              :disabled="submitted || (isMultiNote && answers.length >= 2)"
              @click="chooseName(name)"
            >
              {{ name }}
            </button>
          </div>
        </template>

        <div class="answer-bar">
          <div class="answer-preview">
            <span class="preview-label">当前答案</span>
            <span v-if="answers.length === 0" class="preview-empty">尚未选择</span>
            <span v-for="(value, index) in answers" :key="`answer-${index}`" class="preview-chip">
              {{ value }}
            </span>
          </div>
          <div class="answer-actions">
            <button
              v-if="isMultiNote"
              type="button"
              class="btn"
              :disabled="submitted || answers.length === 0"
              @click="undoLast"
            >
              撤销
            </button>
            <button type="button" class="btn btn-primary" :disabled="!canSubmit" @click="submitAnswer">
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

.staff-paper {
  border-radius: 12px;
  background: var(--surface-soft);
  border: 1px solid var(--line);
  padding: 12px 10px;
}

.staff-svg {
  display: block;
  width: 100%;
  height: auto;
  color: var(--ink);
}

.staff-line {
  stroke: currentColor;
  stroke-opacity: 0.55;
  stroke-width: 1;
}

.ledger-line {
  stroke: currentColor;
  stroke-opacity: 0.75;
  stroke-width: 1.2;
}

.clef {
  fill: currentColor;
}

.note-head {
  fill: currentColor;
}

.stem {
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
}

.accidental {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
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
    grid-template-columns: 300px minmax(0, 1fr);
    gap: 16px;
  }

  .feedback-card {
    grid-column: 1 / -1;
  }

  .staff-paper {
    padding: 18px;
  }
}
</style>
