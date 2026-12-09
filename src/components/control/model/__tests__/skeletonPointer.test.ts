import { afterEach, describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera, Vector2, Vector3 } from 'three'
import type AnimationControl from '../../animation/animationControl'
import type { State } from '../../animation/types'
import type ModelControl from '../modelControl'
import { attachSkeletonPointer } from '../skeletonPointer'

// 편집 탭 뷰어 관절·원점 기즈모 끌기 (c-146, 이슈 achid-web-front#1987 — 대표님 "클릭했다 놓으면 제자리에 놔져야 하는데 커서에 계속 붙어 있다").
// 전엔 캔버스의 놓기만 기다리고 이동 때 버튼을 안 봐서, 놓기를 놓치면 관절이 커서에 붙고 뷰어 돌려 보기도 꺼진 채 남았다(파트라슈 리뷰 #1989 막는 지적 1).
// 끝 신호 표는 스튜디오 쪽(components/pages/studio/__tests__/dragEndSignals.ts)과 같다 — 서브모듈이라 따로 적는다.
const fire = (target: EventTarget, type: string, init: Record<string, number> = {}) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, ...init }))
const END_SIGNALS: [string, (dom: Element, x: number) => void][] = [
  ['놓기', (dom, x) => fire(dom, 'pointerup', { clientX: x })],
  ['취소', (dom) => fire(dom, 'pointercancel')],
  ['캡처 잃음', (dom) => fire(dom, 'lostpointercapture')],
  ['버튼 없는 이동', (dom, x) => fire(dom, 'pointermove', { buttons: 0, clientX: x })],
  ['다음 누르기', () => fire(document.body, 'pointerdown', { buttons: 1 })],
  ['창 포커스 잃음', () => window.dispatchEvent(new FocusEvent('blur'))],
]

/** 뷰어 흉내 — 모델은 기즈모를 늘 잡게 하고(핸들 'x'), 끄는 동안 받은 포인터 x 를 적는다. 끝(endSkeletonGizmoDrag) 뒤 이동은 적지 않는다 */
function setup({ handle = 'x' as string | null, joint = null as { name: string; locked: boolean } | null } = {}) {
  const dom = document.body.appendChild(document.createElement('div'))
  const drags: number[] = []
  let held = false
  const model = {
    skeletonPickEnabled: true,
    skeletonRootEditing: false,
    skeletonPositionTarget: 'joint',
    pickSkeletonGizmoHandle: () => handle,
    beginSkeletonGizmoDrag: () => (held = true),
    dragSkeletonGizmo: (_: unknown, px: Vector2) => {
      if (held) drags.push(px.x)
    },
    endSkeletonGizmoDrag: () => (held = false),
    clearSkeletonIK: () => (held = false),
    getSkeletonTargetWorldPosition: (out: Vector3) => out.set(1, 2, 3),
    getSkeletonRootTransform: () => null,
    pickSkeletonJoint: () => (joint ? { ...joint, index: 0 } : null),
    setSkeletonJointHover: () => {},
    setSkeletonGizmoHover: () => {},
  }
  let onState: ((s: State) => void) | null = null
  const animation = {
    actions: [],
    state: 'pause',
    pause: () => {},
    addStateChangeListener: (l: (s: State) => void) => (onState = l),
    removeStateChangeListener: () => (onState = null),
  }
  const orbit = { enabled: true }
  const onJointDragEnd = vi.fn()
  const onJointPick = vi.fn()
  const detach = attachSkeletonPointer(dom, new PerspectiveCamera(), {
    model: { current: model as unknown as ModelControl },
    animation: { current: animation as unknown as AnimationControl },
    orbit: { current: orbit },
    onJointPick: { current: onJointPick },
    onJointHover: { current: undefined },
    onJointRightPick: { current: undefined },
    onJointDragEnd: { current: onJointDragEnd },
    onRootTransformChange: { current: undefined },
    onPositionEditDragEnd: { current: undefined },
  })
  /** 핸들을 눌러 x 로 끈다 */
  const grab = (x: number) => {
    fire(dom, 'pointerdown', { button: 0, buttons: 1, clientX: 10 })
    fire(dom, 'pointermove', { buttons: 1, clientX: x })
  }
  const pressedMoves = (xs: number[]) => xs.forEach((x) => fire(dom, 'pointermove', { buttons: 1, clientX: x }))
  return { dom, model, orbit, drags, onJointDragEnd, onJointPick, detach, grab, pressedMoves, play: () => onState?.('play') }
}

describe('attachSkeletonPointer — 뷰어 기즈모 끌기 (c-146)', () => {
  afterEach(() => document.body.replaceChildren())

  it('핸들을 끌면 관절이 따라가고 끄는 동안 돌려 보기는 쉰다. 놓으면 끝 알림 한 번(관절 자리)·돌려 보기 돌아옴, 그 놓기는 관절 클릭이 아니다', () => {
    const v = setup({ joint: { name: 'LeftArm', locked: false } })
    v.grab(40)
    expect(v.drags).toEqual([40])
    expect(v.orbit.enabled).toBe(false)
    expect(v.dom.hasPointerCapture(1)).toBe(true)
    fire(v.dom, 'pointerup', { clientX: 12 }) // 누른 자리 근처에서 놓아도 끌기였다 — 클릭 아님
    expect(v.onJointDragEnd).toHaveBeenCalledOnce()
    expect(v.onJointDragEnd.mock.calls[0][0].toArray()).toEqual([1, 2, 3])
    expect(v.orbit.enabled).toBe(true)
    expect(v.onJointPick).not.toHaveBeenCalled()
  })

  // 성질: 어떤 끝 신호로 끝나도 끝 알림은 한 번, 돌려 보기 돌아옴, 캡처 풀림, 그 뒤 누른 채 움직여도 관절이 안 따라간다
  // (버튼 없이 지나가기로 보면 그 자체가 끝 신호라 다른 신호가 아무 일도 안 해도 통과한다 — 누른 채 움직여 본다)
  it.each(END_SIGNALS)('성질(%s): 끝 신호 뒤엔 누른 채 움직여도 관절이 안 따라가고, 끝 알림은 한 번만', (_, signal) => {
    const v = setup()
    v.grab(40)
    signal(v.dom, 40)
    expect(v.onJointDragEnd).toHaveBeenCalledOnce()
    expect(v.orbit.enabled).toBe(true)
    expect(v.dom.hasPointerCapture(1)).toBe(false)
    v.pressedMoves([80, 120])
    for (const [, again] of END_SIGNALS) again(v.dom, 120)
    expect(v.drags).toEqual([40])
    expect(v.onJointDragEnd).toHaveBeenCalledOnce()
  })

  it('끄는 중 같은 캔버스를 다시 누르면 앞 끌기를 끝낸다(알림 한 번) — 핸들 위면 그 누르기로 새로 잡는다', () => {
    const v = setup()
    v.grab(40)
    fire(v.dom, 'pointerdown', { button: 0, buttons: 1, clientX: 40 })
    expect(v.onJointDragEnd).toHaveBeenCalledOnce()
    v.pressedMoves([70])
    fire(v.dom, 'pointerup', { clientX: 70 })
    expect(v.drags).toEqual([40, 70])
    expect(v.onJointDragEnd).toHaveBeenCalledTimes(2)
  })

  it('재생이 시작되면 끄던 기즈모를 끝 알림 없이 그만두고 돌려 보기를 돌린다 — 그 뒤 누른 채 움직여도 안 따라간다', () => {
    const v = setup()
    v.grab(40)
    v.play()
    expect(v.orbit.enabled).toBe(true)
    expect(v.dom.hasPointerCapture(1)).toBe(false)
    v.pressedMoves([80])
    fire(v.dom, 'pointerup', { clientX: 80 })
    expect(v.drags).toEqual([40])
    expect(v.onJointDragEnd).not.toHaveBeenCalled()
  })

  it('끄는 중 피킹이 꺼지면(모션 편집 모드) 끝 알림 없이 그만둔다', () => {
    const v = setup()
    v.grab(40)
    v.model.skeletonPickEnabled = false
    v.pressedMoves([80, 120])
    expect(v.drags).toEqual([40])
    expect(v.orbit.enabled).toBe(true)
    expect(v.onJointDragEnd).not.toHaveBeenCalled()
  })

  it('끄는 중 뷰어가 내려가면(떼기) 창 리스너·캡처를 떼고 끝 알림은 없다', () => {
    const v = setup()
    v.grab(40)
    v.detach()
    expect(v.dom.hasPointerCapture(1)).toBe(false)
    v.pressedMoves([80])
    for (const [, signal] of END_SIGNALS) signal(v.dom, 80)
    expect(v.drags).toEqual([40])
    expect(v.onJointDragEnd).not.toHaveBeenCalled()
  })

  it('핸들이 아닌 관절을 안 끌고 누르면(5px 미만) 관절 클릭 — 잠금 관절은 안 고른다', () => {
    const v = setup({ handle: null, joint: { name: 'LeftArm', locked: false } })
    fire(v.dom, 'pointerdown', { button: 0, buttons: 1, clientX: 10 })
    fire(v.dom, 'pointerup', { clientX: 12 })
    expect(v.onJointPick).toHaveBeenCalledWith('LeftArm')
    const locked = setup({ handle: null, joint: { name: 'Hips', locked: true } })
    fire(locked.dom, 'pointerdown', { button: 0, buttons: 1, clientX: 10 })
    fire(locked.dom, 'pointerup', { clientX: 10 })
    expect(locked.onJointPick).not.toHaveBeenCalled()
  })
})
