<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { CLEF_OPTIONS } from '../utils/music.js'
import {
  ATLAS_ALTER_OPTIONS,
  ATLAS_OCTAVES,
  ATLAS_STEPS,
  buildAtlasGroups,
  buildAtlasQuery,
  getAtlasRangeLabel,
} from '../utils/pitchAtlas.js'
import {
  HEAD_ROTATION,
  HEAD_RX,
  HEAD_RY,
} from '../utils/staffLayout.js'
import { playNote, setVolume, stopAudio } from '../utils/audio.js'

const TIMBRE_OPTIONS = [
  { value: 'piano', label: '钢琴音' },
  { value: 'sine', label: '纯音' },
]

/** 图鉴默认展示谱号 */
const selectedClef = ref('treble')

/** 音高查询条件 */
const queryClef = ref('treble')
const queryStep = ref('C')
const queryOctave = ref(4)
const queryAlter = ref(0)

const timbre = ref('piano')
const volumePercent = ref(25)

/** 当前播放的条目 ID：卡片 ID 或 query:<id>；null 表示未播放 */
const playingId = ref(null)
const playbackError = ref('')

/** 播放任务版本号：快速切换 / 停止 / 离开时递增，旧 Promise 不污染状态 */
let playVersion = 0
let active = true

const groups = computed(() => buildAtlasGroups(selectedClef.value))
const atlasRangeLabel = computed(() => getAtlasRangeLabel(selectedClef.value))
const atlasTotal = computed(() => groups.value.reduce((sum, group) => sum + group.notes.length, 0))
const selectedClefLabel = computed(
  () => CLEF_OPTIONS.find((item) => item.value === selectedClef.value)?.label ?? '',
)

const query = computed(() =>
  buildAtlasQuery({
    step: queryStep.value,
    octave: queryOctave.value,
    alter: queryAlter.value,
    clef: queryClef.value,
  }),
)
const queryPlayId = computed(() => `query:${query.value.id}`)
const queryPlaying = computed(() => playingId.value === queryPlayId.value)

const playingEntryName = computed(() => {
  if (!playingId.value) return ''
  if (queryPlaying.value) return query.value.name
  for (const group of groups.value) {
    const found = group.notes.find((card) => card.id === playingId.value)
    if (found) return found.name
  }
  return ''
})

function isCurrent(version) {
  return active && playVersion === version
}

async function playEntry(note, id) {
  if (!note) return
  playVersion += 1
  const version = playVersion
  stopAudio()
  playingId.value = id
  playbackError.value = ''

  try {
    const outcome = await playNote(note, {
      timbre: timbre.value,
      volume: volumePercent.value / 100,
    })
    if (!isCurrent(version)) return
    playingId.value = null
    if (outcome.status !== 'completed') {
      // 被取消的播放静默结束，不视为播放完成
      return
    }
  } catch (error) {
    if (!isCurrent(version)) return
    playingId.value = null
    playbackError.value = `播放失败：${error?.message ?? '未知错误'}，请确认设备音频可用后重试。`
  }
}

function playCard(card) {
  return playEntry(card.note, card.id)
}

function playQuery() {
  return playEntry(query.value.note, queryPlayId.value)
}

function stopPlaybackNow() {
  stopAudio()
  playVersion += 1
  playingId.value = null
}

function changeAtlasClef(value) {
  if (selectedClef.value === value) return
  if (playingId.value) stopPlaybackNow()
  selectedClef.value = value
}

function changeQueryClef(value) {
  if (queryClef.value === value) return
  if (playingId.value) stopPlaybackNow()
  queryClef.value = value
}

function setQueryStep(step) {
  if (queryStep.value === step) return
  if (queryPlaying.value) stopPlaybackNow()
  queryStep.value = step
}

function setQueryOctave(octave) {
  if (queryOctave.value === octave) return
  if (queryPlaying.value) stopPlaybackNow()
  queryOctave.value = octave
}

function setQueryAlter(alter) {
  if (queryAlter.value === alter) return
  if (queryPlaying.value) stopPlaybackNow()
  queryAlter.value = alter
}

function changeTimbre(value) {
  if (timbre.value === value) return
  timbre.value = value
}

function applyVolume() {
  setVolume(volumePercent.value / 100)
}

onMounted(() => {
  active = true
  setVolume(volumePercent.value / 100)
})

onUnmounted(() => {
  active = false
  playVersion += 1
  playingId.value = null
  stopAudio()
})
</script>

<template>
  <section class="module">
    <header class="module-head">
      <h2>音高图鉴</h2>
      <p>查询五线谱中常见音符的位置、音名与实际音高，点击任意音符卡片即可试听。</p>
    </header>

    <div class="card">
      <div class="card-head">
        <h3>音高查询</h3>
        <span class="tag">{{ query.name }} · {{ query.solfege }}</span>
      </div>

      <div class="field">
        <span class="field-label">谱号</span>
        <div class="segmented">
          <button
            v-for="item in CLEF_OPTIONS"
            :key="`query-clef-${item.value}`"
            type="button"
            class="seg-btn"
            :class="{ active: queryClef === item.value }"
            @click="changeQueryClef(item.value)"
          >
            {{ item.label }}
          </button>
        </div>
      </div>

      <div class="field">
        <span class="field-label">音名</span>
        <div class="query-grid">
          <button
            v-for="step in ATLAS_STEPS"
            :key="`step-${step}`"
            type="button"
            class="query-choice"
            :class="{ selected: queryStep === step }"
            :aria-pressed="queryStep === step"
            @click="setQueryStep(step)"
          >
            {{ step }}
          </button>
        </div>
      </div>

      <div class="field">
        <span class="field-label">八度</span>
        <div class="query-grid">
          <button
            v-for="octave in ATLAS_OCTAVES"
            :key="`octave-${octave}`"
            type="button"
            class="query-choice"
            :class="{ selected: queryOctave === octave }"
            :aria-pressed="queryOctave === octave"
            @click="setQueryOctave(octave)"
          >
            {{ octave }}
          </button>
        </div>
      </div>

      <div class="field">
        <span class="field-label">变化音</span>
        <div class="segmented">
          <button
            v-for="item in ATLAS_ALTER_OPTIONS"
            :key="`alter-${item.value}`"
            type="button"
            class="seg-btn"
            :class="{ active: queryAlter === item.value }"
            @click="setQueryAlter(item.value)"
          >
            {{ item.label }}
          </button>
        </div>
      </div>

      <div class="query-result">
        <div class="query-paper">
          <svg
            class="staff-svg"
            :viewBox="query.geometry.viewBox"
            preserveAspectRatio="xMidYMid meet"
            role="img"
            :aria-label="`${query.name} 在五线谱上的位置`"
          >
            <line
              v-for="(lineY, index) in query.geometry.staffLines"
              :key="`query-staff-${index}`"
              class="staff-line"
              :x1="query.geometry.staffX1"
              :x2="query.geometry.staffX2"
              :y1="lineY"
              :y2="lineY"
            />
            <path class="clef" :d="query.geometry.clefPath" fill-rule="evenodd" />

            <template v-for="(item, index) in query.geometry.noteItems" :key="`query-note-${index}`">
              <line
                v-for="(ledgerY, ledgerIndex) in item.ledgerLines"
                :key="`query-ledger-${index}-${ledgerIndex}`"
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

        <div class="query-info">
          <div class="query-info-item">
            <span>完整音名</span>
            <strong>{{ query.name }}</strong>
          </div>
          <div class="query-info-item">
            <span>唱名</span>
            <strong>{{ query.solfege }}</strong>
          </div>
          <div class="query-info-item">
            <span>MIDI 编号</span>
            <strong>{{ query.midi }}</strong>
          </div>
          <div class="query-info-item">
            <span>实际频率</span>
            <strong>{{ query.frequencyLabel }}</strong>
          </div>
          <div class="query-info-item">
            <span>升降记号</span>
            <strong>{{ query.accidentalLabel }}</strong>
          </div>
          <div class="query-info-item">
            <span>加线</span>
            <strong>{{ query.ledgerCount > 0 ? `${query.ledgerCount} 条` : '无' }}</strong>
          </div>
        </div>
      </div>

      <p v-if="query.warning" class="far-warning">{{ query.warning }}</p>

      <button
        type="button"
        class="btn btn-primary btn-block query-play-btn"
        :class="{ playing: queryPlaying }"
        @click="playQuery"
      >
        {{ queryPlaying ? '播放中…' : `播放 ${query.name}（${query.frequencyLabel}）` }}
      </button>
    </div>

    <div class="card">
      <div class="card-head">
        <h3>声音设置</h3>
        <span class="tag">{{ playingId ? `播放中：${playingEntryName}` : '未播放' }}</span>
      </div>

      <div class="field">
        <span class="field-label">音色</span>
        <div class="segmented">
          <button
            v-for="item in TIMBRE_OPTIONS"
            :key="`timbre-${item.value}`"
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

      <button
        type="button"
        class="btn btn-block stop-btn"
        :disabled="!playingId"
        @click="stopPlaybackNow"
      >
        停止播放
      </button>

      <p v-if="playbackError" class="feedback wrong playback-error">{{ playbackError }}</p>
    </div>

    <div class="card">
      <div class="card-head">
        <h3>五线谱音高图鉴</h3>
        <span class="tag">{{ selectedClefLabel }} {{ atlasRangeLabel }} · {{ atlasTotal }} 个</span>
      </div>

      <div class="field">
        <span class="field-label">图鉴谱号</span>
        <div class="segmented">
          <button
            v-for="item in CLEF_OPTIONS"
            :key="`atlas-clef-${item.value}`"
            type="button"
            class="seg-btn"
            :class="{ active: selectedClef === item.value }"
            @click="changeAtlasClef(item.value)"
          >
            {{ item.label }}
          </button>
        </div>
      </div>

      <p class="atlas-hint">
        按音高从低到高排列，分为五线谱下方、内部、上方三个区域；点击任意音符卡片即可播放对应音高。
      </p>
    </div>

    <div v-for="group in groups" :key="group.id" class="card atlas-group">
      <div class="atlas-group-head">
        <h3>{{ group.label }}</h3>
        <span class="tag">{{ group.notes.length }} 个</span>
      </div>

      <div class="pitch-grid">
        <button
          v-for="card in group.notes"
          :key="card.id"
          type="button"
          class="pitch-card"
          :class="{ playing: playingId === card.id }"
          :aria-pressed="playingId === card.id"
          :aria-label="`播放 ${card.name}（${card.solfege}，${card.frequencyLabel}）`"
          @click="playCard(card)"
        >
          <span class="mini-paper">
            <svg
              class="mini-staff staff-svg"
              :viewBox="card.geometry.viewBox"
              preserveAspectRatio="xMidYMid meet"
              aria-hidden="true"
            >
              <line
                v-for="(lineY, index) in card.geometry.staffLines"
                :key="`${card.id}-staff-${index}`"
                class="staff-line"
                :x1="card.geometry.staffX1"
                :x2="card.geometry.staffX2"
                :y1="lineY"
                :y2="lineY"
              />
              <path class="clef" :d="card.geometry.clefPath" fill-rule="evenodd" />

              <template v-for="(item, index) in card.geometry.noteItems" :key="`${card.id}-note-${index}`">
                <line
                  v-for="(ledgerY, ledgerIndex) in item.ledgerLines"
                  :key="`${card.id}-ledger-${index}-${ledgerIndex}`"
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
          </span>

          <span class="pitch-card-head">
            <strong class="pitch-name">{{ card.name }}</strong>
            <span class="pitch-solfege">{{ card.solfege }}</span>
          </span>

          <span class="pitch-card-foot">
            <span class="pitch-freq">{{ card.frequencyLabel }}</span>
            <span class="pitch-play" :class="{ active: playingId === card.id }">
              {{ playingId === card.id ? '播放中' : '▶ 播放' }}
            </span>
          </span>
        </button>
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

.query-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.query-choice {
  min-height: 44px;
  border: 1px solid var(--line);
  background: var(--surface-soft);
  border-radius: 10px;
  padding: 8px 4px;
  font-size: 15px;
  font-weight: 600;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}

.query-choice.selected {
  border-color: var(--brand);
  background: var(--brand-soft);
  color: var(--brand);
}

.query-result {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin-top: 14px;
}

.query-paper {
  border-radius: 12px;
  background: var(--surface-soft);
  border: 1px solid var(--line);
  padding: 10px 8px;
}

.staff-svg {
  display: block;
  width: 100%;
  height: auto;
  color: var(--ink);
}

.query-paper .staff-svg {
  max-height: 300px;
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

.query-info {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.query-info-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-soft);
  min-width: 0;
}

.query-info-item span {
  font-size: 11px;
  color: var(--ink-soft);
}

.query-info-item strong {
  font-size: 15px;
  color: var(--brand);
  overflow-wrap: anywhere;
}

.far-warning {
  margin: 10px 0 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--pend-soft);
  color: var(--pend);
  font-size: 12px;
}

.query-play-btn {
  margin-top: 12px;
}

.query-play-btn.playing {
  background: var(--brand-soft);
  border-color: var(--brand);
  color: var(--brand);
}

.volume-slider {
  width: 100%;
  height: 44px;
  margin: 0;
  accent-color: var(--brand);
  touch-action: pan-x;
}

.stop-btn {
  min-height: 44px;
}

.playback-error {
  margin: 10px 0 0;
}

.atlas-hint {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--ink-soft);
}

.atlas-group {
  padding: 12px;
}

.atlas-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.atlas-group-head h3 {
  font-size: 14px;
  font-weight: 600;
}

.pitch-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.pitch-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: stretch;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface-soft);
  text-align: left;
  transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
}

.pitch-card.playing {
  border-color: var(--brand);
  background: var(--brand-soft);
  box-shadow: 0 0 0 2px rgba(59, 91, 219, 0.16);
}

.mini-paper {
  display: block;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--line);
  padding: 2px 4px;
}

.mini-staff {
  display: block;
  width: 100%;
  height: 72px;
}

.pitch-card.playing .mini-staff {
  color: var(--brand);
}

.pitch-card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.pitch-name {
  font-size: 16px;
  line-height: 1.2;
  color: var(--ink);
}

.pitch-card.playing .pitch-name {
  color: var(--brand);
}

.pitch-solfege {
  font-size: 12px;
  color: var(--ink-soft);
  white-space: nowrap;
}

.pitch-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.pitch-freq {
  font-size: 11px;
  color: var(--ink-soft);
  white-space: nowrap;
}

.pitch-play {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 24px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--brand-soft);
  color: var(--brand);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.pitch-card.playing .pitch-play {
  background: var(--brand);
  color: #fff;
}

button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

button:disabled:active {
  transform: none;
}

@media (min-width: 760px) {
  .query-result {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
  }

  .pitch-grid {
    gap: 12px;
  }

  .pitch-card {
    padding: 10px;
  }

  .mini-staff {
    height: 88px;
  }
}
</style>
