import { Object3D, PerspectiveCamera, Scene, Vector3 } from 'three'
import type { OrbitControls } from 'three-stdlib'
import { describe, expect, it } from 'vitest'
import FollowCamera from '../followCamera'

// 따라가기 카메라 — 기본값(멈춤만·초기화 그대로)은 지금 동작 그대로, 선택 둘(keepCamera 시작·풀 때 따라잡기)만 새로
function rig(heightFit = true) {
  const scene = new Scene()
  const core = new Object3D()
  scene.add(core)
  const camera = new PerspectiveCamera()
  camera.position.set(0, 6, 2)
  const orbit = { target: new Vector3() } as unknown as OrbitControls
  const follow = new FollowCamera({ coreNode: core, camera, orbitControl: orbit, scene, option: { heightFit } } as never)
  const move = (x: number, y: number, z: number) => {
    core.position.set(x, y, z)
    core.updateMatrixWorld(true)
  }
  return { follow, camera, orbit, move }
}
const arr = (v: Vector3) => v.toArray().map((x) => +x.toFixed(6))

describe('FollowCamera — 멈춤(기본: 멈춘 동안의 이동은 버림, 스튜디오 루트 편집·촬영 탭 그대로)', () => {
  it('catchUp 없이 멈췄다 풀면 카메라는 그대로, 그 뒤 움직임부터 따라간다', () => {
    const { follow, camera, move } = rig()
    follow.skipInitialReset()
    follow.setFollowPaused(true)
    move(1, 0, 2)
    follow.updateOnFrame()
    follow.setFollowPaused(false)
    expect(arr(camera.position)).toEqual([0, 6, 2])
    move(1, 0, 3)
    follow.updateOnFrame()
    expect(arr(camera.position)).toEqual([0, 6, 3])
  })
})

describe('FollowCamera — 풀 때 따라잡기(catchUp)', () => {
  it('멈춘 동안 옮겨 간 만큼 카메라·회전 중심을 옮긴다 — 높이 맞춤이면 수평만', () => {
    const { follow, camera, orbit, move } = rig(true)
    follow.skipInitialReset()
    follow.setFollowPaused(true, true)
    move(1, 0.5, 2)
    follow.updateOnFrame()
    expect(arr(camera.position)).toEqual([0, 6, 2]) // 멈춘 동안 그대로
    follow.setFollowPaused(false)
    expect(arr(camera.position)).toEqual([1, 6, 4])
    expect(arr(orbit.target)).toEqual([1, 0, 2])
    follow.updateOnFrame() // 풀린 첫 틀 — 다시 더하지 않는다
    expect(arr(camera.position)).toEqual([1, 6, 4])
  })

  it('높이 맞춤이 아니면 높이도 따라잡는다(followModel 과 같은 규칙)', () => {
    const { follow, camera, move } = rig(false)
    follow.skipInitialReset()
    follow.setFollowPaused(true, true)
    move(0, 0.5, 1)
    follow.setFollowPaused(false)
    expect(arr(camera.position)).toEqual([0, 6.5, 3])
  })

  it('따라잡은 뒤 다시 멈추면 그때 자리부터 — 이동을 겹쳐 세지 않는다', () => {
    const { follow, camera, move } = rig()
    follow.skipInitialReset()
    follow.setFollowPaused(true, true)
    move(1, 0, 0)
    follow.setFollowPaused(false)
    follow.setFollowPaused(true, true)
    move(1, 0, 2)
    follow.setFollowPaused(false)
    expect(arr(camera.position)).toEqual([1, 6, 4])
  })
})

describe('FollowCamera — skipInitialReset(지금 카메라 그대로 시작)', () => {
  it('높이 맞춤 첫 틀 리셋을 하지 않고, 기준을 지금 코어 자리로 — 원점부터 코어까지만큼 튀지 않는다', () => {
    const { follow, camera, move } = rig(true)
    move(3, 0, 3) // 캐릭터가 원점 밖에 서 있을 때 켠다
    camera.position.set(0, 9, 1) // 사용자가 둔 카메라
    follow.skipInitialReset()
    follow.updateOnFrame()
    expect(arr(camera.position)).toEqual([0, 9, 1])
    move(3, 0, 4)
    follow.updateOnFrame()
    expect(arr(camera.position)).toEqual([0, 9, 2])
  })
})
