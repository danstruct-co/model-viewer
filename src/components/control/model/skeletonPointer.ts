import { Raycaster, Vector2, Vector3, type Camera } from 'three'
import type AnimationControl from '../animation/animationControl'
import type { State } from '../animation/types'
import { beginPointerDrag } from '../pointerDrag'
import type ModelControl from './modelControl'
import type { ModelViewerProps } from '../../types'

type Setting = NonNullable<ModelViewerProps['model']>
type Ref<T> = { readonly current: T | null | undefined }
/** 핸들러가 매번 다시 읽는 것(라이브 ref) — 뷰어가 컨트롤·콜백을 갈아 끼워도 최신 것을 쓴다 */
export type SkeletonPointerRefs = {
  model: Ref<ModelControl>
  animation: Ref<AnimationControl>
  orbit: Ref<{ enabled: boolean }>
  onJointPick: Ref<Setting['onJointPick']>
  onJointHover: Ref<Setting['onJointHover']>
  onJointRightPick: Ref<Setting['onJointRightPick']>
  onJointDragEnd: Ref<Setting['onJointDragEnd']>
  onRootTransformChange: Ref<Setting['onRootTransformChange']>
  onPositionEditDragEnd: Ref<Setting['onPositionEditDragEnd']>
}

/**
 * 뷰어 캔버스 포인터 — 관절 구 피킹·선택 관절 기즈모 (modelViewer 에서 뺐다: 기즈모 끌기를 테스트로 잠그려고, c-146). 반환 = 떼기.
 * 관절 구 피킹 옵트인 (2026-09-08): 스켈레톤 헬퍼가 켜진 동안 호버 = 구 2배 + 커서, 클릭(드래그와 구분 — 이동 5px 미만) = onJointPick(본명).
 * 헬퍼 꺼짐이면 자동 무동작. 선택 관절 기즈모 (종원 2026-09-15 이동·회전 공통): 호버 = 핸들 굵고 밝게, 좌드래그 = 이동(축·가운데 흰 원 → IK 타겟) /
 * 회전(링·트랙볼 → 선택 관절). 픽·드래그 계산은 뷰어 헬퍼가 화면 px 로.
 * 관절 피킹/호버 콜백은 refs(라이브)로 읽는다 (종원 2026-09-10). 등록 자체를 콜백 유무로 막지 않는다 — 뷰어 효과 deps 가 [] 라 마운트 시점 값으로
 * 막으면 나중에 콜백을 붙인 소비자는 리스너가 영영 안 붙고 에러도 안 난다(url 이 안 바뀌면 재마운트도 없다). 대신 각 핸들러 선두에서 ref 를 보고
 * 빠진다 (파트라슈 리뷰 2026-09-17).
 * 기즈모 끌기의 끝은 공용 끝내기 규칙(pointerDrag, c-146) — 놓기·취소·캡처 잃음·버튼 없는 이동·다음 누르기·창 포커스 잃음 어느 것이든 한 번 끝낸다.
 * 전엔 캔버스의 놓기만 기다리고 이동 때 버튼을 안 봐서, 놓기를 놓치면 관절이 커서에 붙고 뷰어 돌려 보기도 꺼진 채 남았다(이슈 achid-web-front#1987).
 * 다시 누르기는 앞 끌기를 끝낸 뒤 보통 누르기로 다룬다 — 핸들 위면 새로 잡는다
 */
export function attachSkeletonPointer(dom: HTMLElement, camera: Camera, refs: SkeletonPointerRefs): () => void {
  const raycaster = new Raycaster()
  const pointer = new Vector2()
  // 기즈모는 화면 px 로 픽·드래그를 잰다 (종원 2026-09-14) — 캔버스 기준 포인터·크기
  const pointerPx = new Vector2()
  const viewport = new Vector2()
  /** 기즈모를 끄는 중이면 끝내기 없이 떼기 */
  let stopDrag: (() => void) | null = null
  /** 이 누르기가 기즈모를 잡았다 — 그 누르기의 놓기는 관절 클릭이 아니다 */
  let grabbed = false
  let downX = 0
  let downY = 0

  const setRay = (e: MouseEvent) => {
    const rect = dom.getBoundingClientRect()
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
    pointerPx.set(e.clientX - rect.left, e.clientY - rect.top)
    viewport.set(rect.width, rect.height)
    raycaster.setFromCamera(pointer, camera)
  }
  const setOrbit = (enabled: boolean) => {
    if (refs.orbit.current) refs.orbit.current.enabled = enabled
  }
  /** 피킹 게이트 꺼짐 (종원 2026-09-09 모션 편집 모드). 루트 편집은 관절 피킹 없이 루트 기즈모만 (종원 2026-09-15) */
  const gateOff = (model: ModelControl) => !model.skeletonPickEnabled && !model.skeletonRootEditing
  /** 끄던 기즈모를 끝 알림 없이 그만둔다 — 피킹이 꺼졌거나 재생이 시작됐을 때 */
  const dropDrag = () => {
    stopDrag?.()
    stopDrag = null
    setOrbit(true)
  }

  const onDragMove = (e: PointerEvent) => {
    const model = refs.model.current
    if (!model) return
    if (gateOff(model)) {
      // 끄는 중 피킹이 꺼지면 드래그 중단
      dropDrag()
      model.endSkeletonGizmoDrag()
      return
    }
    setRay(e)
    // 기즈모 드래그 중 — 이동은 IK 타겟(설정 즉시 updateOnFrame 의 CCD 홀드가 추종), 회전은 선택 관절에 바로 반영
    model.dragSkeletonGizmo(raycaster, pointerPx)
    if (model.skeletonRootEditing) {
      const root = model.getSkeletonRootTransform()
      if (root) refs.onRootTransformChange.current?.(root) // 패널 값 실시간 표시
    }
  }
  const onDragEnd = () => {
    stopDrag = null
    setOrbit(true)
    const model = refs.model.current
    // 이동은 저장 타겟을 도달 위치로 클램프 — 제약으로 못 간 raw 타겟이 남아 이후 루트 변경 시
    // 그 위치로 튀는 것 방지 (종원 2026-09-10)
    model?.endSkeletonGizmoDrag()
    if (model?.skeletonRootEditing) {
      // 루트 편집 — 마지막 값 알림 (관절 기즈모 조작 단계와 무관, 종원 2026-09-15)
      const root = model.getSkeletonRootTransform()
      if (root) refs.onRootTransformChange.current?.(root)
      refs.onPositionEditDragEnd.current?.() // 캐릭터 대상은 스튜디오가 이때 모든 프레임에 굽는다 (종원 2026-09-15)
      return
    }
    // 드래그 종료 알림 — 선택 관절 위치(이동은 클램프된 도달 위치). 스튜디오 기즈모 조작 되돌리기 단계 (종원 2026-09-14)
    const joint = model?.getSkeletonTargetWorldPosition(new Vector3())
    if (joint) refs.onJointDragEnd.current?.(joint)
  }

  const onMove = (e: PointerEvent) => {
    const model = refs.model.current
    if (!model) return
    if (gateOff(model)) {
      // 피킹 게이트 꺼짐 — 호버/커서 정리 (끄던 드래그는 onDragMove 가 먼저 그만뒀다)
      model.setSkeletonJointHover(null)
      model.setSkeletonGizmoHover(null)
      refs.onJointHover.current?.(null, 0, 0)
      dom.style.cursor = ''
      return
    }
    if (stopDrag) return // 끄는 중 — 이동은 onDragMove
    setRay(e)
    const handle = model.pickSkeletonGizmoHandle(raycaster, pointerPx, viewport)
    model.setSkeletonGizmoHover(handle)
    if (handle !== null) {
      model.setSkeletonJointHover(null)
      refs.onJointHover.current?.(null, 0, 0)
      dom.style.cursor = 'pointer'
      return
    }
    if (!model.skeletonPickEnabled) {
      dom.style.cursor = '' // 루트 편집 — 관절 호버 없음
      return
    }
    const hit = model.pickSkeletonJoint(raycaster)
    model.setSkeletonJointHover(hit?.index ?? null)
    // 잠금 관절도 호버 확대·이름 툴팁은 뜬다(종원 2026-09-10) — 커서 pointer 는 선택 가능(비잠금)만
    refs.onJointHover.current?.(hit ? { name: hit.name, locked: hit.locked } : null, e.clientX, e.clientY)
    dom.style.cursor = hit && !hit.locked ? 'pointer' : ''
  }
  const onDown = (e: PointerEvent) => {
    downX = e.clientX
    downY = e.clientY
    grabbed = false
    const model = refs.model.current
    if (!model || e.button !== 0 || gateOff(model)) return
    // IK 드래그는 일시정지(또는 무애니 T포즈)에서만 — 재생 중엔 mixer 와 싸운다 (종원 2026-09-08).
    // 위치 편집 원점은 재생 중에도 편집 가능(holdRootEdit), 캐릭터(hips)는 잡는 순간 재생을 멈춘다 — 믹서가 매 프레임 hips 를
    // 다시 써 드래그 미리보기를 덮는다 (종원 2026-09-15)
    const anim = refs.animation.current
    const playing = !!anim && anim.actions.length > 0 && anim.state === 'play'
    if (!model.skeletonRootEditing && playing) return
    setRay(e)
    const handle = model.pickSkeletonGizmoHandle(raycaster, pointerPx, viewport)
    if (handle === null) return
    if (playing && model.skeletonRootEditing && model.skeletonPositionTarget === 'character') anim?.pause()
    if (!model.beginSkeletonGizmoDrag(handle, raycaster, pointerPx, viewport)) return
    // 기즈모 드래그 시작 — 카메라 회전 잠금 + 포인터 캡처, 끝은 공용 끝내기 규칙
    grabbed = true
    setOrbit(false)
    stopDrag = beginPointerDrag(e, dom, { move: onDragMove, end: onDragEnd })
  }
  const onUp = (e: PointerEvent) => {
    if (grabbed) return // 기즈모 드래그의 놓기 — 관절 클릭 아님(끝은 onDragEnd)
    if (e.button !== 0) return // 우클릭(IK 루트 지정)은 선택 트리거 금지 — contextmenu 가 처리 (종원 2026-09-10)
    if (Math.hypot(e.clientX - downX, e.clientY - downY) >= 5) return
    if (!refs.model.current?.skeletonPickEnabled) return
    setRay(e)
    const hit = refs.model.current?.pickSkeletonJoint(raycaster)
    if (hit && !hit.locked) refs.onJointPick.current?.(hit.name) // 잠금 관절은 선택 불가(호버 툴팁만)
  }
  // 캔버스 벗어나면 호버 확대·이름 툴팁 정리 (종원 2026-09-10)
  const onLeave = () => {
    refs.model.current?.setSkeletonJointHover(null)
    refs.model.current?.setSkeletonGizmoHover(null)
    refs.onJointHover.current?.(null, 0, 0)
    dom.style.cursor = ''
  }
  // 우클릭 = 맞은 관절이 선택 관절의 조상이면 IK 루트 지정 (종원 2026-09-10).
  // 조상 여부·유효성은 스튜디오(onJointRightPick)가 판정 — 뷰어는 맞은 본명만 전달
  const onContext = (e: MouseEvent) => {
    const model = refs.model.current
    if (!model || !model.skeletonPickEnabled) return
    e.preventDefault() // 편집 중 브라우저 컨텍스트 메뉴 억제
    setRay(e)
    const hit = model.pickSkeletonJoint(raycaster)
    if (hit) refs.onJointRightPick.current?.(hit.name)
  }
  dom.addEventListener('pointermove', onMove)
  dom.addEventListener('pointerdown', onDown)
  dom.addEventListener('pointerup', onUp)
  dom.addEventListener('pointerleave', onLeave)
  dom.addEventListener('contextmenu', onContext)
  // 재생 재개 = IK 타겟 해제 (홀드 포즈는 mixer 원 포즈로 복귀) — 종원 2026-09-08
  const onAnimationState = (state: State) => {
    if (state === 'play') {
      dropDrag() // 기즈모 드래그 상태는 clearSkeletonIK 가 정리 (종원 2026-09-14)
      refs.model.current?.clearSkeletonIK()
    }
  }
  const animationControl = refs.animation.current
  animationControl?.addStateChangeListener(onAnimationState)
  return () => {
    stopDrag?.() // 끄는 중 내려가면 끝내기 없이 뗀다
    dom.removeEventListener('pointermove', onMove)
    dom.removeEventListener('pointerdown', onDown)
    dom.removeEventListener('pointerup', onUp)
    dom.removeEventListener('pointerleave', onLeave)
    dom.removeEventListener('contextmenu', onContext)
    dom.style.cursor = ''
    // 등록 당시 인스턴스에서 해제 — ref 를 다시 읽으면 그새 교체된 인스턴스를 건드린다
    animationControl?.removeStateChangeListener(onAnimationState)
  }
}
