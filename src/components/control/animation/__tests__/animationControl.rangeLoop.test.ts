import { describe, expect, it } from 'vitest'
import { AnimationClip, AnimationMixer, NumberKeyframeTrack, Object3D } from 'three'
import AnimationControl from '../animationControl'

// 구간 루프 재생 끝 → 시작 (스튜디오 루프 만들기 c-109, 종원 2026-12-07 "마지막 프레임 → 첫 프레임 넘어갈 때 잠깐 끊긴다").
// 뷰어는 프레임마다 mixer.update(dt)(포즈 적용) → animationControl.updateOnFrame() 순서다. 구간 끝을 넘은 프레임에서
// 시각만 시작으로 되돌리면 그 프레임엔 구간 밖(루프가 안 닿은 원본 꼬리) 포즈가 그려지고, 넘은 시간도 버려진다.
// 실측: 부상상반 120fps 원본은 길이 17.6583초인데 구간 끝은 60fps 프레임 17.65초 → 60Hz 재생에서 그 한 프레임 43° 튐(Festival 13°).
const MIN = 1
const MAX = 3
const SPAN = MAX - MIN

/** 구간 [MIN, MAX] 안은 한 바퀴 닫힌 등속 원 운동(x = cos, y = sin), 구간 밖 꼬리는 전혀 다른 값 */
function rig() {
  const node = new Object3D()
  node.name = 'n'
  const times: number[] = []
  const xs: number[] = []
  const ys: number[] = []
  for (let k = 0; k <= 420; k++) {
    const t = k / 120 // 120fps 키 — MIN·MAX 에 정확히 키가 있어 구간 안쪽은 꼬리 값과 안 섞인다
    const a = ((t - MIN) / SPAN) * 2 * Math.PI
    const inside = t >= MIN - 1e-9 && t <= MAX + 1e-9
    times.push(t)
    xs.push(inside ? Math.cos(a) : 5)
    ys.push(inside ? Math.sin(a) : 5)
  }
  const clip = new AnimationClip('c', -1, [new NumberKeyframeTrack('n.position[x]', times, xs), new NumberKeyframeTrack('n.position[y]', times, ys)])
  const root = new Object3D() // AnimationControl 은 액션을 루트 자식 수만큼 쓴다(뷰어 씬 = 루트 아래 모델)
  root.add(node)
  const mixer = new AnimationMixer(root)
  const action = mixer.clipAction(clip)
  const ctl = new AnimationControl({ actions: { a: action }, mixer, option: { range: { min: MIN, max: MAX } } })
  return { node, mixer, ctl }
}

function playAcrossEnd(dt: number) {
  const { node, mixer, ctl } = rig()
  ctl.play()
  ctl.setTime(MAX - 5 * dt + 0.0037)
  const out: { x: number; y: number; t: number }[] = []
  for (let k = 0; k < 12; k++) {
    mixer.update(dt) // 뷰어 useFrame 과 같은 순서 — 포즈 적용 먼저
    ctl.updateOnFrame()
    out.push({ x: node.position.x, y: node.position.y, t: ctl.currentTime })
  }
  return out
}

describe('AnimationControl 구간 루프 — 끝 → 시작', () => {
  for (const hz of [60, 144]) {
    it(`${hz}Hz: 끝을 넘는 프레임도 구간 안 포즈이고, 끝 → 시작 한 걸음이 이웃 걸음과 같다`, () => {
      const r = playAcrossEnd(1 / hz)
      for (const p of r) expect(Math.hypot(p.x, p.y)).toBeCloseTo(1, 3) // 구간 밖 꼬리(5, 5)가 한 프레임도 안 나간다
      const steps = r.slice(1).map((p, i) => Math.hypot(p.x - r[i].x, p.y - r[i].y))
      const expected = 2 * Math.sin((Math.PI * (1 / hz)) / SPAN) // 등속 원 한 걸음(현의 길이)
      for (const s of steps) expect(s).toBeCloseTo(expected, 4) // 넘은 시간을 버리면 감는 걸음이 짧아진다
    })
  }

  it('구간 앞에서 재생하면 구간 시작으로 간다(기존 동작)', () => {
    const { mixer, ctl } = rig()
    ctl.play()
    ctl.setTime(0.2)
    mixer.update(1 / 60)
    ctl.updateOnFrame()
    expect(ctl.currentTime).toBeCloseTo(MIN, 6)
  })
})
