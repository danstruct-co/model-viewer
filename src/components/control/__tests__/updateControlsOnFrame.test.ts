import { describe, expect, it } from 'vitest'
import { AnimationClip, AnimationMixer, NumberKeyframeTrack, Object3D } from 'three'
import AnimationControl from '../animation/animationControl'
import { updateControlsOnFrame } from '../updateControlsOnFrame'

// 뷰어 useFrame 의 컨트롤 순서 (스튜디오 루프 만들기 c-109, 파트라슈 리뷰 #1930) — 구간 루프가 끝을 넘어 감는 프레임에서
// animationControl.updateOnFrame 이 감은 시각으로 포즈를 다시 적용한다. 그 포즈 위에 얹는 쪽(IK 홀드·루트 편집 = model,
// 포즈를 따라가는 카메라)이 애니메이션보다 먼저 돌면 그 프레임엔 구간 밖(루프가 안 닿은 원본 꼬리) 포즈 위에 얹혔다.
const MIN = 1
const MAX = 3
const SPAN = MAX - MIN

/** 구간 [MIN, MAX] 안은 닫힌 원 운동(반지름 1), 구간 밖 꼬리는 (5, 5) */
function rig() {
  const node = new Object3D()
  node.name = 'n'
  const times: number[] = []
  const xs: number[] = []
  const ys: number[] = []
  for (let k = 0; k <= 420; k++) {
    const t = k / 120
    const a = ((t - MIN) / SPAN) * 2 * Math.PI
    const inside = t >= MIN - 1e-9 && t <= MAX + 1e-9
    times.push(t)
    xs.push(inside ? Math.cos(a) : 5)
    ys.push(inside ? Math.sin(a) : 5)
  }
  const clip = new AnimationClip('c', -1, [new NumberKeyframeTrack('n.position[x]', times, xs), new NumberKeyframeTrack('n.position[y]', times, ys)])
  const root = new Object3D()
  root.add(node)
  const mixer = new AnimationMixer(root)
  const ctl = new AnimationControl({ actions: { a: mixer.clipAction(clip) }, mixer, option: { range: { min: MIN, max: MAX } } })
  return { node, mixer, ctl }
}

describe('updateControlsOnFrame — 뷰어 프레임마다 컨트롤 순서', () => {
  it('구간 루프가 끝 → 시작으로 감는 프레임에도 model·camera 는 구간 안 포즈 위에서 돈다', () => {
    const { node, mixer, ctl } = rig()
    // 포즈를 읽어 그 위에 얹는 컨트롤 대역 — updateOnFrame 이 불린 순간의 포즈를 적는다
    const seen = { model: [] as number[], camera: [] as number[] }
    const reader = (into: number[]) => ({ updateOnFrame: () => into.push(Math.hypot(node.position.x, node.position.y)) })
    const model = reader(seen.model)
    const camera = reader(seen.camera)
    const dt = 1 / 60
    ctl.play()
    ctl.setTime(MAX - 5 * dt + 0.0037)
    let wrapped = false
    for (let k = 0; k < 12; k++) {
      const before = ctl.currentTime
      mixer.update(dt) // drei useAnimations 의 useFrame(먼저 등록) — 포즈 적용
      updateControlsOnFrame({ animation: ctl, model, camera })
      if (ctl.currentTime < before) wrapped = true
    }
    expect(wrapped).toBe(true) // 감는 프레임을 지났다
    for (const r of [...seen.model, ...seen.camera]) expect(r).toBeCloseTo(1, 3) // 구간 밖 꼬리(5, 5)를 한 프레임도 안 봤다
  })
})
