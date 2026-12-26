import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createNote } from './music.js'
import { midiToFrequency } from './audio.js'
import { getAttempts } from './storage.js'
import {
  ATLAS_GROUPS,
  ATLAS_RANGES,
  buildAtlasCard,
  buildAtlasGroups,
  buildAtlasQuery,
  formatFrequency,
  getAccidentalLabel,
  getAtlasGroup,
  getAtlasRangeLabel,
  getNoteFrequency,
  getSolfeggio,
} from './pitchAtlas.js'

function parseViewBox(viewBox) {
  const [x, y, width, height] = viewBox.split(' ').map(Number)
  return { x, y, width, height, top: y, bottom: y + height, left: x, right: x + width }
}

function assertGeometryInsideViewBox(card) {
  const box = parseViewBox(card.geometry.viewBox)
  assert.ok(box.width > 0 && box.height > 0)
  for (const item of card.geometry.noteItems) {
    assert.ok(item.y >= box.top && item.y <= box.bottom, `${card.name} 音头超出 viewBox`)
    assert.ok(item.stem.y1 >= box.top && item.stem.y2 >= box.top)
    assert.ok(item.stem.y1 <= box.bottom && item.stem.y2 <= box.bottom)
    assert.ok(item.ledgerX1 >= box.left && item.ledgerX2 <= box.right)
    for (const ledgerY of item.ledgerLines) {
      assert.ok(ledgerY >= box.top && ledgerY <= box.bottom, `${card.name} 加线超出 viewBox`)
    }
    if (item.accidental) {
      assert.ok(item.accidental.x - 10 >= box.left && item.accidental.x + 10 <= box.right)
      assert.ok(item.accidental.y - 18 >= box.top && item.accidental.y + 18 <= box.bottom)
    }
  }
}

/* ---------------- 频率与唱名 ---------------- */

test('频率公式：C4 / A4 / A5 正确', () => {
  const c4 = createNote('C', 4)
  const a4 = createNote('A', 4)
  const a5 = createNote('A', 5)

  assert.equal(Math.round(getNoteFrequency(c4) * 100) / 100, 261.63)
  assert.equal(getNoteFrequency(a4), 440)
  assert.equal(getNoteFrequency(a5), 880)
  assert.equal(formatFrequency(c4), '261.63 Hz')
  assert.equal(formatFrequency(a4), '440 Hz')
  assert.equal(formatFrequency(a5), '880 Hz')
  assert.equal(getNoteFrequency(c4), midiToFrequency(c4.midi))
})

test('唱名与升降记号名称', () => {
  assert.equal(getSolfeggio(createNote('C', 4)), 'Do')
  assert.equal(getSolfeggio(createNote('D', 4)), 'Re')
  assert.equal(getSolfeggio(createNote('E', 4)), 'Mi')
  assert.equal(getSolfeggio(createNote('F', 4)), 'Fa')
  assert.equal(getSolfeggio(createNote('G', 4)), 'Sol')
  assert.equal(getSolfeggio(createNote('A', 4)), 'La')
  assert.equal(getSolfeggio(createNote('B', 4)), 'Si')
  assert.equal(getSolfeggio(createNote('C', 4, 1)), '升Do')
  assert.equal(getSolfeggio(createNote('D', 4, -1)), '降Re')

  assert.equal(getAccidentalLabel(1), '升号')
  assert.equal(getAccidentalLabel(-1), '降号')
  assert.equal(getAccidentalLabel(0), '自然音')
})

test('C#4 与 Db4 频率相同，但谱面位置与升降记号不同', () => {
  const cSharp = buildAtlasCard(createNote('C', 4, 1), 'treble')
  const dFlat = buildAtlasCard(createNote('D', 4, -1), 'treble')

  assert.equal(cSharp.midi, 61)
  assert.equal(dFlat.midi, 61)
  assert.equal(cSharp.frequency, dFlat.frequency)
  assert.equal(cSharp.frequencyLabel, dFlat.frequencyLabel)

  assert.equal(cSharp.name, 'C#4')
  assert.equal(dFlat.name, 'Db4')
  assert.equal(cSharp.solfege, '升Do')
  assert.equal(dFlat.solfege, '降Re')

  // C#4 按 C4 自然音级定位，Db4 按 D4 自然音级定位
  assert.equal(cSharp.y, 20)
  assert.equal(dFlat.y, 10)
  assert.notEqual(cSharp.y, dFlat.y)

  assert.equal(cSharp.accidentalKind, 'sharp')
  assert.equal(dFlat.accidentalKind, 'flat')
  assert.equal(cSharp.accidentalLabel, '升号')
  assert.equal(dFlat.accidentalLabel, '降号')

  const cSharpAccidental = cSharp.geometry.noteItems[0].accidental
  const dFlatAccidental = dFlat.geometry.noteItems[0].accidental
  assert.ok(cSharpAccidental && dFlatAccidental)
  assert.notEqual(cSharpAccidental.kind, dFlatAccidental.kind)
  assert.notEqual(cSharpAccidental.path, dFlatAccidental.path)
  assert.equal(cSharpAccidental.y, cSharp.y)
  assert.equal(dFlatAccidental.y, dFlat.y)
})

test('C4 与 C#4 在五线谱上纵坐标相同', () => {
  const c4 = buildAtlasCard(createNote('C', 4, 0), 'treble')
  const cSharp4 = buildAtlasCard(createNote('C', 4, 1), 'treble')
  assert.equal(c4.y, cSharp4.y)
  assert.deepEqual(c4.ledgerLines, cSharp4.ledgerLines)
  assert.equal(c4.accidentalKind, 'natural')
  assert.equal(cSharp4.accidentalKind, 'sharp')
})

/* ---------------- 谱号坐标与加线 ---------------- */

test('高音谱号与低音谱号坐标正确', () => {
  assert.equal(buildAtlasCard(createNote('E', 4), 'treble').y, 0)
  assert.equal(buildAtlasCard(createNote('F', 4), 'treble').y, -10)
  assert.equal(buildAtlasCard(createNote('C', 4), 'treble').y, 20)

  assert.equal(buildAtlasCard(createNote('G', 2), 'bass').y, 0)
  assert.equal(buildAtlasCard(createNote('A', 2), 'bass').y, -10)
  assert.equal(buildAtlasCard(createNote('C', 4), 'bass').y, -100)
})

test('上下加线坐标正确且与几何层一致', () => {
  const trebleC4 = buildAtlasCard(createNote('C', 4), 'treble')
  assert.deepEqual(trebleC4.ledgerLines, [20])
  assert.equal(trebleC4.ledgerCount, 1)

  const trebleA5 = buildAtlasCard(createNote('A', 5), 'treble')
  assert.deepEqual(trebleA5.ledgerLines, [-100])

  const trebleA3 = buildAtlasCard(createNote('A', 3), 'treble')
  assert.deepEqual(trebleA3.ledgerLines, [20, 40])
  assert.equal(trebleA3.ledgerCount, 2)

  const bassC2 = buildAtlasCard(createNote('C', 2), 'bass')
  assert.deepEqual(bassC2.ledgerLines, [20, 40])

  const bassC4 = buildAtlasCard(createNote('C', 4), 'bass')
  assert.deepEqual(bassC4.ledgerLines, [-100])

  for (const card of [trebleC4, trebleA5, trebleA3, bassC2, bassC4]) {
    assert.deepEqual(card.geometry.noteItems[0].ledgerLines, card.ledgerLines)
    assert.equal(card.geometry.noteItems[0].y, card.y)
    assertGeometryInsideViewBox(card)
  }
})

/* ---------------- 图鉴分组与卡片 ---------------- */

test('默认音域与分组：高音谱号 A3~C6、低音谱号 C2~E4', () => {
  assert.equal(getAtlasRangeLabel('treble'), 'A3～C6')
  assert.equal(getAtlasRangeLabel('bass'), 'C2～E4')

  assert.deepEqual(
    ATLAS_GROUPS.map((group) => group.id),
    ['below', 'inside', 'above'],
  )

  const trebleGroups = buildAtlasGroups('treble')
  assert.deepEqual(
    trebleGroups.map((group) => group.id),
    ['below', 'inside', 'above'],
  )
  assert.deepEqual(
    trebleGroups.map((group) => group.notes.length),
    [4, 9, 4],
  )
  assert.deepEqual(
    trebleGroups[0].notes.map((card) => card.name),
    ['A3', 'B3', 'C4', 'D4'],
  )
  assert.deepEqual(
    trebleGroups[1].notes.map((card) => card.name),
    ['E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5', 'F5'],
  )
  assert.deepEqual(
    trebleGroups[2].notes.map((card) => card.name),
    ['G5', 'A5', 'B5', 'C6'],
  )

  const bassGroups = buildAtlasGroups('bass')
  assert.deepEqual(
    bassGroups.map((group) => group.notes.length),
    [4, 9, 4],
  )
  assert.deepEqual(
    bassGroups[0].notes.map((card) => card.name),
    ['C2', 'D2', 'E2', 'F2'],
  )
  assert.deepEqual(
    bassGroups[1].notes.map((card) => card.name),
    ['G2', 'A2', 'B2', 'C3', 'D3', 'E3', 'F3', 'G3', 'A3'],
  )
  assert.deepEqual(
    bassGroups[2].notes.map((card) => card.name),
    ['B3', 'C4', 'D4', 'E4'],
  )

  // 全部按音高从低到高排列
  for (const groups of [trebleGroups, bassGroups]) {
    const all = groups.flatMap((group) => group.notes)
    assert.equal(all.length, 17)
    for (let i = 1; i < all.length; i += 1) {
      assert.ok(all[i].midi > all[i - 1].midi)
    }
  }
})

test('音符卡片与播放音高严格对应', () => {
  for (const clef of ['treble', 'bass']) {
    const groups = buildAtlasGroups(clef)
    const all = groups.flatMap((group) => group.notes)
    const ids = new Set(all.map((card) => card.id))
    assert.equal(ids.size, all.length, '卡片 ID 必须唯一')

    for (const card of all) {
      assert.equal(card.clef, clef)
      assert.equal(card.name, `${card.note.step}${card.note.alter > 0 ? '#' : card.note.alter < 0 ? 'b' : ''}${card.note.octave}`)
      assert.equal(card.midi, card.note.midi)
      assert.equal(card.frequency, midiToFrequency(card.note.midi))
      assert.equal(card.frequencyLabel, formatFrequency(card.note))
      assert.equal(card.solfege, getSolfeggio(card.note))
      assert.equal(card.geometry.noteItems[0].y, card.y)
      assert.equal(card.group, getAtlasGroup(card.note, clef))
      assertGeometryInsideViewBox(card)
    }

    const c4 = all.find((card) => card.name === 'C4')
    assert.ok(c4)
    assert.equal(c4.note.midi, 60)
    assert.equal(c4.frequencyLabel, '261.63 Hz')
    assert.equal(c4.solfege, 'Do')
    assert.equal(c4.ledgerCount, 1)
  }

  const trebleAll = buildAtlasGroups('treble').flatMap((group) => group.notes)
  const a4 = trebleAll.find((card) => card.name === 'A4')
  const a5 = trebleAll.find((card) => card.name === 'A5')
  assert.equal(a4.frequency, 440)
  assert.equal(a4.frequencyLabel, '440 Hz')
  assert.equal(a5.frequency, 880)
  assert.equal(a5.frequencyLabel, '880 Hz')
  assert.equal(a5.ledgerCount, 1)
})

/* ---------------- 音高查询 ---------------- */

test('音高查询返回完整信息并区分转调谱号位置', () => {
  const fSharp4 = buildAtlasQuery({ step: 'F', octave: 4, alter: 1, clef: 'treble' })
  assert.equal(fSharp4.name, 'F#4')
  assert.equal(fSharp4.pitchName, 'F#')
  assert.equal(fSharp4.solfege, '升Fa')
  assert.equal(fSharp4.midi, 66)
  assert.equal(Math.round(fSharp4.frequency * 100) / 100, 369.99)
  assert.equal(fSharp4.frequencyLabel, '369.99 Hz')
  assert.equal(fSharp4.accidentalLabel, '升号')
  assert.equal(fSharp4.accidentalKind, 'sharp')
  assert.equal(fSharp4.ledgerCount, 0)
  assert.equal(fSharp4.isFar, false)
  assert.equal(fSharp4.warning, '')
  assert.ok(fSharp4.geometry.noteItems[0].accidental)

  const cSharp4 = buildAtlasQuery({ step: 'C', octave: 4, alter: 1, clef: 'treble' })
  const dFlat4 = buildAtlasQuery({ step: 'D', octave: 4, alter: -1, clef: 'treble' })
  assert.equal(cSharp4.frequency, dFlat4.frequency)
  assert.notEqual(cSharp4.name, dFlat4.name)
  assert.notEqual(cSharp4.y, dFlat4.y)

  const trebleC4 = buildAtlasQuery({ step: 'C', octave: 4, alter: 0, clef: 'treble' })
  const bassC4 = buildAtlasQuery({ step: 'C', octave: 4, alter: 0, clef: 'bass' })
  assert.equal(trebleC4.y, 20)
  assert.equal(bassC4.y, -100)
  assert.equal(trebleC4.name, 'C4')
  assert.equal(bassC4.name, 'C4')
  assert.equal(trebleC4.accidentalLabel, '自然音')
  assert.equal(bassC4.ledgerCount, 1)
  assert.equal(trebleC4.ledgerCount, 1)
})

test('超出默认音域时提示位置较远，且极端音符绘图不被裁切', () => {
  const cases = [
    { step: 'C', octave: 1, alter: 0, clef: 'treble', name: 'C1' },
    { step: 'B', octave: 7, alter: 0, clef: 'treble', name: 'B7' },
    { step: 'C', octave: 1, alter: 0, clef: 'bass', name: 'C1' },
    { step: 'B', octave: 7, alter: -1, clef: 'bass', name: 'Bb7' },
  ]
  for (const input of cases) {
    const result = buildAtlasQuery(input)
    assert.equal(result.name, input.name)
    assert.equal(result.isFar, true)
    assert.ok(result.warning.includes('位置较远'))
    assert.ok(result.warning.includes(result.rangeLabel))
    assertGeometryInsideViewBox(result)
  }

  const inRange = buildAtlasQuery({ step: 'E', octave: 4, alter: 0, clef: 'bass' })
  assert.equal(inRange.isFar, false)
  assert.equal(inRange.warning, '')
})

test('音高查询拒绝非法参数', () => {
  assert.throws(() => buildAtlasQuery({ step: 'H', octave: 4, alter: 0, clef: 'treble' }), RangeError)
  assert.throws(() => buildAtlasQuery({ step: 'C', octave: 0, alter: 0, clef: 'treble' }), RangeError)
  assert.throws(() => buildAtlasQuery({ step: 'C', octave: 8, alter: 0, clef: 'treble' }), RangeError)
  assert.throws(() => buildAtlasQuery({ step: 'C', octave: 4.5, alter: 0, clef: 'treble' }), RangeError)
  assert.throws(() => buildAtlasQuery({ step: 'C', octave: 4, alter: 2, clef: 'treble' }), RangeError)
  assert.throws(() => buildAtlasQuery({ step: 'C', octave: 4, alter: 0, clef: 'alto' }), RangeError)
  assert.throws(() => buildAtlasQuery(), RangeError)
  assert.throws(() => buildAtlasGroups('alto'), RangeError)
  assert.throws(() => buildAtlasCard(createNote('C', 4), 'alto'), RangeError)
  assert.throws(() => buildAtlasCard(null, 'treble'), TypeError)
  assert.ok(ATLAS_RANGES.treble && ATLAS_RANGES.bass)
})

/* ---------------- 不影响学习记录 ---------------- */

test('图鉴查询不产生答题记录，组件不复用或另建音频上下文', () => {
  assert.deepEqual(getAttempts(), [])

  buildAtlasGroups('treble')
  buildAtlasGroups('bass')
  buildAtlasQuery({ step: 'F', octave: 4, alter: 1, clef: 'treble' })
  buildAtlasQuery({ step: 'C', octave: 1, alter: 0, clef: 'bass' })
  assert.deepEqual(getAttempts(), [])

  const componentSource = fs.readFileSync(
    new URL('../components/PitchAtlas.vue', import.meta.url),
    'utf8',
  )
  const utilSource = fs.readFileSync(new URL('./pitchAtlas.js', import.meta.url), 'utf8')
  for (const source of [componentSource, utilSource]) {
    assert.ok(!source.includes('attempt-completed'))
    assert.ok(!source.includes('saveAttempt'))
    assert.ok(!source.includes('localStorage'))
  }
  assert.ok(componentSource.includes("from '../utils/audio.js'"))
  assert.ok(componentSource.includes('playNote'))
  assert.ok(componentSource.includes('stopAudio'))
  assert.ok(componentSource.includes('setVolume'))
  assert.ok(!componentSource.includes('new AudioContext'))
  assert.ok(!componentSource.includes('webkitAudioContext'))
})
