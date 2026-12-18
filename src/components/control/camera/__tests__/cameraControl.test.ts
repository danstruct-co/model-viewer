import { Bone, BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector3 } from 'three'
import type { OrbitControls } from 'three-stdlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoreNodeFinder from '../../../../coreNodeFinder/coreNodeFinder'
import CameraControl from '../cameraControl'

// 앱이 실제로 부르는 층(CameraControl + 진짜 FollowCamera) — 기본값(멈춤은 버림·setTargetType('model') 은 구도 새로)은 지금 그대로,
// 선택 둘(keepCamera 로 켜기·catchUp 멈춤)은 FollowCamera 까지 전달된다(model-viewer#25 리뷰 3)
function stage() {
  const scene = new Scene()
  const model = new Group()
  const hips = new Bone() // 기본 코어 키는 뼈만 잡는다
  hips.name = 'Hips'
  model.add(hips)
  model.add(new Mesh(new BoxGeometry(0.5, 1.7, 0.3), new MeshBasicMaterial())) // 높이 맞춤 bbox
  scene.add(model)
  const camera = new PerspectiveCamera()
  const orbit = { target: new Vector3(), update: vi.fn(), addEventListener: vi.fn(), mouseButtons: {}, enableZoom: true } as unknown as OrbitControls
  const coreNodeFinder = new CoreNodeFinder({ nodes: {}, actions: {} })
  const control = new CameraControl({ scene, coreNodeFinder, camera, orbitControl: orbit, option: { heightFit: true } } as never)
  vi.runAllTimers() // 생성자가 setTimeout 으로 건 구도 초기화를 먼저 비운다
  expect((control.control as { coreNode?: unknown }).coreNode).toBe(hips) // 코어 본을 잡았다(안 잡으면 아래가 다 그냥 통과한다)
  const move = (x: number, y: number, z: number) => {
    hips.position.set(x, y, z)
    hips.updateMatrixWorld(true)
  }
  return { control, camera, orbit, move }
}
const arr = (v: Vector3) => v.toArray().map((x) => +x.toFixed(6))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('CameraControl — 따라가기 선택 둘이 FollowCamera 까지', () => {
  it("setTargetType('model', true) — 둔 카메라가 높이 맞춤 첫 프레임·남은 타이머 뒤에도 그대로(skipInitialReset 호출)", () => {
    const { control, camera } = stage()
    camera.position.set(0, 9, 1)
    control.setTargetType('model', true)
    control.updateOnFrame()
    vi.runAllTimers()
    control.updateOnFrame()
    expect(arr(camera.position)).toEqual([0, 9, 1])
  })

  it("기본 setTargetType('model') 은 지금처럼 구도를 다시 잡는다", () => {
    const { control, camera } = stage()
    camera.position.set(0, 9, 1)
    control.setTargetType('model')
    vi.runAllTimers()
    control.updateOnFrame()
    expect(arr(camera.position)).not.toEqual([0, 9, 1])
  })

  it('인자 없는 멈춤 → 이동 → 풀기 — 카메라 그대로(기본은 버림: 스튜디오 루트 편집·촬영 탭)', () => {
    const { control, camera, move } = stage()
    control.setTargetType('model', true)
    control.updateOnFrame()
    const before = arr(camera.position)
    control.setFollowPaused(true)
    move(1, 0.5, 2)
    control.updateOnFrame()
    control.setFollowPaused(false)
    control.updateOnFrame()
    expect(arr(camera.position)).toEqual(before)
  })

  it('(true, true) 멈춤 → 이동 → 풀기 — 수평 이동량만큼 따라잡는다', () => {
    const { control, camera, move } = stage()
    control.setTargetType('model', true)
    control.updateOnFrame()
    const before = camera.position.clone()
    control.setFollowPaused(true, true)
    move(1, 0.5, 2)
    control.updateOnFrame()
    control.setFollowPaused(false)
    control.updateOnFrame()
    expect(arr(camera.position)).toEqual(arr(before.add(new Vector3(1, 0, 2))))
  })

  it('멈춘 채 타깃을 바꿔 컨트롤이 새로 생겨도 catchUp 을 넘긴다', () => {
    const { control, camera, move } = stage()
    control.setTargetType('model', true)
    control.updateOnFrame()
    const before = camera.position.clone()
    control.setFollowPaused(true, true)
    control.setTargetType('model', true) // 새 FollowCamera — 멈춤·catchUp 을 같이 받는다
    move(1, 0, 2)
    control.updateOnFrame()
    control.setFollowPaused(false)
    control.updateOnFrame()
    expect(arr(camera.position)).toEqual(arr(before.add(new Vector3(1, 0, 2))))
  })
})
