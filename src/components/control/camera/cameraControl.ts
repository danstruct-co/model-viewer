import { MOUSE, type Object3D } from 'three'
import { cameraControlMode, cameraTargets } from './mapper'
import { computeCameraFraming } from '../utils'
import { CameraControlAction, CameraControlParams, CameraTarget, ControlMode } from './types'
import type CoreNodeFinder from '../../../coreNodeFinder/coreNodeFinder'
import { getCoreModels } from '../utils'

export default class CameraControl {
  control?: CameraControlAction
  private params: CameraControlParams
  private currentControlMode: ControlMode = 'rotate'
  private currentTarget: CameraTarget = 'model'
  private models: Object3D[] = []
  private coreNodeFinder: CoreNodeFinder
  private coreNode?: Object3D
  /** 따라가기 멈춤 — 카메라 타깃을 바꿔 컨트롤이 새로 생겨도 유지 (종원 2026-09-15) */
  private followPaused = false
  /** 풀 때 따라잡기 — 멈춤과 같이 유지 */
  private followCatchUp = false

  constructor(params: CameraControlParams) {
    this.params = params
    this.coreNodeFinder = params.coreNodeFinder
    const { camera, option, orbitControl } = params

    this.models = getCoreModels(params.scene, this.coreNodeFinder)
    this.setCoreNode(0)

    this.setControlMode(option?.defaultControlMode ?? 'rotate')
    this.setDisableZoom(option?.disableZoom)
    this.setTargetType(option?.defaultTarget ?? 'model')

    camera.up = option?.up ?? camera.up
    orbitControl?.update()

    orbitControl?.addEventListener('start', () => {
      this.control?.onStartControl()
    })
    orbitControl?.addEventListener('end', () => {
      this.control?.onEndControl()
    })
  }

  setControlMode(controlMode: ControlMode) {
    if (!this.params.orbitControl) {
      return
    }

    // standardMouse(옵트인): 좌버튼 모드에 더해 우드래그 팬·휠 줌을 상시 바인딩 —
    // 컨트롤 모드 라디오 UI 없이 마우스만으로 회전/팬/줌 (스튜디오 2026-09-08)
    this.params.orbitControl.mouseButtons = this.params.option?.standardMouse
      ? { LEFT: cameraControlMode[controlMode], MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }
      : { LEFT: cameraControlMode[controlMode] }
    this.currentControlMode = controlMode
  }

  setDisableZoom(value?: boolean) {
    if (!this.params.orbitControl) {
      return
    }

    this.params.orbitControl.enableZoom = !value
  }

  setTargetType(type: CameraTarget, keepCamera = false) {
    this.control?.dispose()
    this.control = cameraTargets[type]({ ...this.params, coreNode: this.coreNode })
    this.control.setFollowPaused?.(this.followPaused, this.followCatchUp)
    // cameraTarget(현재 상태)은 즉시 반영 — setTimeout 안에서 갱신하면 전환 직후
    // 상태를 읽는 소비자(패널 토글 라이브 표시 등)가 이전 값을 본다
    this.currentTarget = type
    if (keepCamera) {
      // 드래그로 follow 를 끄는 전환 등 — 리셋 스냅 없이 현재 카메라 그대로 이어간다
      ;(this.control as { skipInitialReset?: () => void }).skipInitialReset?.()
      return
    }
    setTimeout(() => {
      this.stopInertia()
      this.control?.initialize()
    })
  }

  /** 끌기 관성(damping 남은 회전·팬) 버리기 — 구도를 새로 잡기 전에. 안 버리면 끌어 놓은 직후 초기화해도 새 구도에서 계속 돌았다
   *  (47°, 스튜디오 QA 2026-10-12 R2 hard-ui R2-B2). OrbitControls 는 남은 속도를 감춰 두고 damping 을 끈 update 에서만 비운다 */
  private stopInertia() {
    const orbit = this.params.orbitControl
    if (!orbit?.enableDamping) return
    orbit.enableDamping = false
    orbit.update()
    orbit.enableDamping = true
  }

  setCoreNode(index: number) {
    if (index >= this.models.length) {
      return
    }

    this.coreNode = this.coreNodeFinder.find(this.models[index])

    if (!this.control) {
      return
    }
    this.control.coreNode = this.coreNode
  }

  resetPosition() {
    this.stopInertia()
    this.control?.resetPosition()
  }

  /** 캐릭터 따라가기 멈춤 (종원 2026-09-15 루트 편집) — 루트를 옮겨도 카메라가 안 따라가 바닥 위 이동이 보이고, 기즈모 드래그 중
   *  카메라가 같이 움직여 드래그가 어긋나는 것도 막는다 */
  setFollowPaused(paused: boolean, catchUp = false) {
    this.followPaused = paused
    this.followCatchUp = catchUp
    this.control?.setFollowPaused?.(paused, catchUp)
  }

  /** 리셋 카메라 구도의 기준점 — 축 기즈모 등 외부 피벗 소비자용 (follow/free 리셋과 동일 정의) */
  getResetTarget() {
    return computeCameraFraming(this.coreNode, this.params.scene, this.params.option?.heightFit ?? false)?.target ?? null
  }

  updateOnFrame() {
    this.control?.updateOnFrame()
  }

  get controlMode() {
    return this.currentControlMode
  }

  get cameraTarget() {
    return this.currentTarget
  }

  /** 카메라·orbit 컨트롤 직접 접근 — 뷰어 간 구도 복사 등 외부 소비자용 (스튜디오 편집 확인 카메라 동기화, 종원 2026-09-14) */
  get camera() {
    return this.params.camera
  }

  get orbitControl() {
    return this.params.orbitControl
  }
}
