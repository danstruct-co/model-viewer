import { AnimationClip, AnimationMixer, Bone, Group, QuaternionKeyframeTrack, Quaternion, type AnimationAction } from 'three'
import { describe, expect, it } from 'vitest'
import AnimationControl from '../animationControl'

// c-89/c-90: 리깅 결과에서 모션을 고를 때마다 캐릭터 전체를 GLB 로 다시 굽고(234ms) 뷰어가 새 무대로 다시 읽어 셰이더를 다시 컴파일(142ms)해 버벅였다.
// 무대(메시·재질)는 그대로 두고 클립만 갈아끼운다 — setClip
function scene() {
  const root = new Group()
  const hips = new Bone()
  hips.name = 'Hips'
  root.add(hips)
  return { root, hips }
}

/** Hips 를 y 축으로 from(0 프레임) → angle(끝 프레임) 돌리는 duration 초 클립 */
function turn(angle: number, duration: number, from = 0) {
  const y = (a: number) => new Quaternion().setFromAxisAngle({ x: 0, y: 1, z: 0 } as never, a).toArray()
  return new AnimationClip('motion', duration, [new QuaternionKeyframeTrack('Hips.quaternion', [0, duration], [...y(from), ...y(angle)])])
}

function control(root: Group, clip: AnimationClip | null, autoplay = true) {
  const mixer = new AnimationMixer(root)
  const actions: Record<string, AnimationAction | null> = clip ? { motion: mixer.clipAction(clip, root) } : {}
  return { mixer, control: new AnimationControl({ actions, mixer, option: { autoplay } }) }
}

const yAngle = (b: Bone) => 2 * Math.atan2(b.quaternion.y, b.quaternion.w)

describe('AnimationControl.setClip', () => {
  it('뼈가 새 클립을 따라가고 길이·구간이 새 클립 것이 된다', () => {
    const { root, hips } = scene()
    const { mixer, control: c } = control(root, turn(1, 2))
    c.setClip(turn(-1, 4), root)
    mixer.update(2) // 4초 클립의 절반
    c.updateOnFrame()
    expect(yAngle(hips)).toBeCloseTo(-0.5, 5)
    expect(c.duration).toBe(4)
    expect([c.min, c.max]).toEqual([0, 4])
  })

  it('재생 중이면 처음부터 계속 재생, 멈춰 있었으면 0 에서 멈춘 채', () => {
    const { root } = scene()
    const playing = control(root, turn(1, 2))
    playing.mixer.update(1)
    playing.control.setClip(turn(-1, 4), root)
    expect(playing.control.state).toBe('play')
    expect(playing.control.currentTime).toBe(0)
    playing.mixer.update(1)
    expect(playing.control.currentTime).toBeCloseTo(1, 5)

    const still = scene()
    const paused = control(still.root, turn(1, 2))
    paused.mixer.update(1)
    paused.control.pause()
    expect(yAngle(still.hips)).toBeCloseTo(0.5, 5)
    // 새 클립 0 프레임이 0.7 — 쉬는 자세(0)·옛 클립 자세(0.5)와 갈라야 액션을 안 켜는 회귀가 잡힌다(파트라슈 14 리뷰)
    paused.control.setClip(turn(-1, 4, 0.7), still.root)
    paused.mixer.update(1)
    expect(paused.control.state).toBe('pause')
    expect(paused.control.currentTime).toBe(0)
    expect(yAngle(still.hips)).toBeCloseTo(0.7, 5)
  })

  it('배속을 그대로 이어 간다', () => {
    const { root } = scene()
    const { mixer, control: c } = control(root, turn(1, 2))
    c.setTimeScale(0.5)
    c.setClip(turn(-1, 4), root)
    mixer.update(2)
    expect(c.currentTime).toBeCloseTo(1, 5)
  })

  it('처음에 클립이 없던 무대(쉬는 자세)에도 끼운다 — autoplay 면 재생', () => {
    const { root, hips } = scene()
    const { mixer, control: c } = control(root, null)
    c.setClip(turn(-1, 4), root)
    expect(c.state).toBe('play')
    mixer.update(4 - 1e-6)
    expect(yAngle(hips)).toBeCloseTo(-1, 4)
  })

  it('여러 번 갈아끼워도 믹서에 옛 액션이 쌓이지 않는다', () => {
    const { root } = scene()
    const { mixer, control: c } = control(root, turn(1, 2))
    for (let i = 0; i < 20; i++) c.setClip(turn(i * 0.1, 2), root)
    const stats = (mixer as unknown as { stats: { actions: { total: number } } }).stats
    expect(stats.actions.total).toBe(1)
  })
})
