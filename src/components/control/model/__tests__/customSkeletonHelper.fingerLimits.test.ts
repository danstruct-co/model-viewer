import { Bone, Group, Matrix4, PerspectiveCamera, Quaternion, Raycaster, Scene, Vector2, Vector3, type InstancedMesh } from 'three'
import { describe, expect, it } from 'vitest'
import type CoreNodeFinder from '../../../../coreNodeFinder/coreNodeFinder'
import CustomSkeletonHelper, { type SkeletonFingerLimit } from '../customSkeletonHelper'
import { recomposeFinger } from '../fingerDof'
import { FINGER_MAX_BEND, FINGER_SPREAD_LIMIT, THUMB_SPREAD_LIMIT, clampToHinge, fingerHingeState } from '../ikSolver'
import ModelControl from '../modelControl'

// 손가락 제약·선택된 관절만 보기·손가락 뼈 폭 (achid-web-front#2171 2차)
// - 손가락은 무릎처럼 굽힘 한 축(손바닥 쪽 0~90°, 손등 쪽으로는 0° 에서 멈춤), 1마디(MCP)는 벌림 ±15°(엄지 뿌리는 ±30°).
//   축은 프런트가 레스트(T) 자세로 잡아 넘긴다(handPose.buildHandFrames) — 뷰어는 기존 무릎 hinge 클램프를 그대로 쓴다.
//   IK 끌기·회전 둘 다 그 안이다.
// - [선택된 관절만 보기]: 시작 관절(IK 체인 루트)부터 고른 관절까지의 관절 구·뼈만 보이고 클릭된다. 자식·그 위 조상·나머지는 안 보이고 클릭도 안 된다.
// - 손가락 뼈 사각뿔의 넓은 쪽 폭은 몸 뼈 식의 절반.

const DEG = Math.PI / 180

/** Hips > Spine > LeftShoulder > LeftArm > LeftForeArm > LeftHand > Index1~3·Thumb1~3 — 손가락은 +X 로 곧게, 손바닥은 −Y */
function makeRig() {
  const root = new Group()
  const add = (name: string, parent: Bone | Group, x: number, y: number, z: number) => {
    const bone = new Bone()
    bone.name = name
    bone.position.set(x, y, z)
    parent.add(bone)
    return bone
  }
  const hips = add('Hips', root, 0, 1, 0)
  const spine = add('Spine', hips, 0, 0.3, 0)
  const shoulder = add('LeftShoulder', spine, 0.08, 0.2, 0)
  const arm = add('LeftArm', shoulder, 0.1, 0, 0)
  const foreArm = add('LeftForeArm', arm, 0.26, 0, 0)
  const hand = add('LeftHand', foreArm, 0.24, 0, 0)
  const i1 = add('LeftHandIndex1', hand, 0.08, 0, 0.02)
  const i2 = add('LeftHandIndex2', i1, 0.04, 0, 0)
  add('LeftHandIndex3', i2, 0.03, 0, 0)
  const t1 = add('LeftHandThumb1', hand, 0.02, -0.01, 0.03)
  const t2 = add('LeftHandThumb2', t1, 0.03, 0, 0)
  add('LeftHandThumb3', t2, 0.025, 0, 0)
  root.updateMatrixWorld(true)
  return root
}

const BODY = ['Hips', 'Spine', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand']
const FINGERS = ['LeftHandIndex1', 'LeftHandIndex2', 'LeftHandIndex3', 'LeftHandThumb1', 'LeftHandThumb2', 'LeftHandThumb3']
const FILTER = { body: BODY, fingers: FINGERS, hips: 'Hips' }

// 손가락이 +X 로 곧은 레스트 — 손바닥(−Y) 쪽 굽힘 = 로컬 −Z 축 회전, 벌림 = 로컬 Y 축 회전
const limit = (name: string, segment: 0 | 1 | 2, thumb = false): SkeletonFingerLimit => ({
  name,
  segment,
  thumb,
  flexAxis: [0, 0, -1],
  spreadAxis: [0, 1, 0],
  twistAxis: [1, 0, 0],
  flexRest: 0,
  spreadRest: 0,
  restLocal: [0, 0, 0, 1],
})
const LIMITS: SkeletonFingerLimit[] = [
  limit('LeftHandIndex1', 0),
  limit('LeftHandIndex2', 1),
  limit('LeftHandIndex3', 2),
  limit('LeftHandThumb1', 0, true),
  limit('LeftHandThumb2', 1, true),
  limit('LeftHandThumb3', 2, true),
]

/** 굽힘각(로컬 −Z 축 둘레, 부호) */
const flexOf = (q: Quaternion) => {
  const w = q.w < 0 ? -q.w : q.w
  const z = q.w < 0 ? -q.z : q.z
  return 2 * Math.atan2(-z, w)
}

function setup() {
  const root = makeRig()
  const helper = new CustomSkeletonHelper(root, FILTER)
  helper.setFingerJoints(true)
  helper.setFingerLimits(LIMITS)
  const scene = new Scene()
  scene.add(root, helper)
  scene.updateMatrixWorld(true)
  return { root, helper, scene, bone: (name: string) => root.getObjectByName(name) as Bone }
}

describe('손가락 hinge 클램프(순수 함수)', () => {
  const state = (segment: 0 | 1 | 2, thumb = false) => {
    const bone = new Bone()
    return fingerHingeState(bone, { ...limit('x', segment, thumb) })
  }
  const flexed = (deg: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 0, -1), deg * DEG)

  it('2·3마디: 손등 쪽(−)은 0° 에서 멈추고, 범위 안은 그대로, 90° 를 넘으면 90°', () => {
    const hs = state(1)
    expect(flexOf(clampToHinge(flexed(-20), hs, new Quaternion())) / DEG).toBeCloseTo(0, 4)
    expect(flexOf(clampToHinge(flexed(30), hs, new Quaternion())) / DEG).toBeCloseTo(30, 4)
    expect(flexOf(clampToHinge(flexed(120), hs, new Quaternion())) / DEG).toBeCloseTo(FINGER_MAX_BEND / DEG, 4)
  })

  it('2·3마디는 한 축 — 벌림·비틀림은 지운다', () => {
    const hs = state(2)
    const twisted = flexed(30).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 20 * DEG))
    const out = clampToHinge(twisted, hs, new Quaternion())
    expect(new Vector3(0, 1, 0).dot(new Vector3(out.x, out.y, out.z))).toBeCloseTo(0, 6)
  })

  it('1마디(MCP): 굽힘은 같고 벌림은 ±15°, 엄지 뿌리는 ±30°', () => {
    const spread = (deg: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), deg * DEG)
    const spreadOf = (q: Quaternion) => (2 * Math.atan2(q.y, q.w)) / DEG
    expect(spreadOf(clampToHinge(spread(25), state(0), new Quaternion()))).toBeCloseTo(FINGER_SPREAD_LIMIT / DEG, 3)
    expect(spreadOf(clampToHinge(spread(-25), state(0), new Quaternion()))).toBeCloseTo(-FINGER_SPREAD_LIMIT / DEG, 3)
    expect(spreadOf(clampToHinge(spread(10), state(0), new Quaternion()))).toBeCloseTo(10, 3)
    expect(spreadOf(clampToHinge(spread(25), state(0, true), new Quaternion()))).toBeCloseTo(25, 3)
    expect(spreadOf(clampToHinge(spread(40), state(0, true), new Quaternion()))).toBeCloseTo(THUMB_SPREAD_LIMIT / DEG, 3)
    expect(flexOf(clampToHinge(flexed(-15), state(0), new Quaternion())) / DEG).toBeCloseTo(0, 3)
  })

  // 굽힘·벌림은 스토어 손 합성과 같은 분해(fingerDof — 비틀림을 먼저 빼고 굽힘·벌림 축에 투영)로 잰다. 따로 짠 식(굽힘축 둘레 각·
  // 비틀림 섞인 회전 벡터)은 비틀림·벌림이 있는 1마디(손 동작 합성 뒤 등)에서 스토어 flexRest 와 정의가 갈렸다
  it('지금 굽힘·벌림은 손 합성과 같은 분해로 잰다 — 비틀림·벌림이 섞인 1마디도 recompose 로 만든 각이 그대로 나온다', () => {
    const bone = new Bone()
    const j = limit('x', 0)
    bone.quaternion.copy(recomposeFinger({ flex: 30 * DEG, spread: 10 * DEG, twist: 25 * DEG }, j))
    const hs = fingerHingeState(bone, j)
    expect(hs.bendRef / DEG).toBeCloseTo(30, 6)
    expect(hs.spreadRef! / DEG).toBeCloseTo(10, 6)
  })

  it('이미 손등 쪽으로 젖혀 있던 관절은 그 자리에서 더 못 젖힌다(첫 조작에 튀지 않게)', () => {
    const bone = new Bone()
    bone.quaternion.copy(flexed(-10))
    const hs = fingerHingeState(bone, limit('x', 1))
    expect(flexOf(clampToHinge(flexed(-25), hs, new Quaternion())) / DEG).toBeCloseTo(-10, 3)
    expect(flexOf(clampToHinge(flexed(20), hs, new Quaternion())) / DEG).toBeCloseTo(20, 3)
  })
})

describe('손가락 제약 — IK 끌기·회전', () => {
  it('손가락 끝을 손등 쪽(+Y)으로 끌어도 손가락 마디는 0° 아래로 안 꺾인다 — 손바닥 쪽(−Y)으로는 굽는다', () => {
    for (const [dirY, expectBend] of [
      [+1, false],
      [-1, true],
    ] as const) {
      const { helper, scene, bone } = setup()
      helper.setHighlightBone('LeftHandIndex3')
      const tip = bone('LeftHandIndex3').getWorldPosition(new Vector3())
      helper.setTargetWorld(tip.clone().add(new Vector3(-0.02, 0.03 * dirY, 0)))
      helper.updateIKHold()
      scene.updateMatrixWorld(true)
      for (const name of ['LeftHandIndex1', 'LeftHandIndex2']) {
        const flex = flexOf(bone(name).quaternion)
        expect(flex, name).toBeGreaterThanOrEqual(-1e-6)
        expect(flex, name).toBeLessThanOrEqual(FINGER_MAX_BEND + 1e-6)
      }
      // 손바닥 쪽이면 어느 마디든 굽는다(1마디·2마디 몫 나눔은 IK 가 정한다)
      const bent = Math.max(flexOf(bone('LeftHandIndex1').quaternion), flexOf(bone('LeftHandIndex2').quaternion))
      if (expectBend) expect(bent / DEG).toBeGreaterThan(1)
    }
  })

  // 2마디 굽힘을 '1마디→목표 거리'로만 정하는 무릎 규칙은 부모(엉덩이)가 아무 쪽으로나 겨눌 수 있다는 전제다. 손가락은 부모(1마디)도 경첩이라
  // 손등 쪽으로 못 돌아, 손등 쪽 목표가 1마디에 가까우면 2마디가 손바닥 쪽으로 크게 접힌 채 남았다(스튜디오 VRoid 66.7°, 재현 86.4°)
  const bentStart = () => {
    const ctx = setup()
    ctx.bone('LeftHandIndex1').quaternion.setFromAxisAngle(new Vector3(0, 0, -1), 27 * DEG)
    ctx.bone('LeftHandIndex2').quaternion.setFromAxisAngle(new Vector3(0, 0, -1), 16.5 * DEG)
    ctx.scene.updateMatrixWorld(true)
    return ctx
  }
  it('손가락 끝을 손등 쪽으로 끌면 손가락이 펴진 채 멈춘다 — 목표가 1마디에 가까워도 2마디를 손바닥 쪽으로 접지 않는다', () => {
    const { helper, scene, bone } = bentStart()
    const mcp = bone('LeftHandIndex1').getWorldPosition(new Vector3())
    const target = mcp.clone().add(new Vector3(0.045, 0.025, 0)) // 손등(+Y) 쪽, 1마디에서 0.052(손가락 길이 0.07 보다 가깝다)
    const before = bone('LeftHandIndex3').getWorldPosition(new Vector3()).distanceTo(target)
    helper.setHighlightBone('LeftHandIndex3')
    helper.setTargetWorld(target)
    helper.updateIKHold()
    scene.updateMatrixWorld(true)
    expect(flexOf(bone('LeftHandIndex1').quaternion) / DEG).toBeCloseTo(0, 1)
    expect(flexOf(bone('LeftHandIndex2').quaternion) / DEG).toBeLessThan(1)
    expect(bone('LeftHandIndex3').getWorldPosition(new Vector3()).distanceTo(target)).toBeLessThan(before) // 끝은 목표 쪽으로 간다(못 닿아도)
  })

  it('닿을 수 있는 손바닥 쪽 목표(1마디 30°·2마디 60° 자리)면 1·2마디가 같이 굽어 끝이 목표에 닿는다', () => {
    const { helper, scene, bone } = bentStart()
    const mcp = bone('LeftHandIndex1').getWorldPosition(new Vector3())
    // 1마디 30°·2마디 60° 일 때 끝 자리 — 0.04·(cos30°, −sin30°) + 0.03·(0, −1)
    const target = mcp.clone().add(new Vector3(0.04 * Math.cos(30 * DEG), -0.04 * Math.sin(30 * DEG) - 0.03, 0))
    helper.setHighlightBone('LeftHandIndex3')
    helper.setTargetWorld(target)
    helper.updateIKHold()
    scene.updateMatrixWorld(true)
    const mcpFlex = flexOf(bone('LeftHandIndex1').quaternion)
    const pipFlex = flexOf(bone('LeftHandIndex2').quaternion)
    expect(mcpFlex).toBeGreaterThanOrEqual(-1e-6)
    expect(pipFlex / DEG).toBeGreaterThan(1)
    expect(Math.max(mcpFlex, pipFlex)).toBeLessThanOrEqual(FINGER_MAX_BEND + 1e-6)
    expect(bone('LeftHandIndex3').getWorldPosition(new Vector3()).distanceTo(target)).toBeLessThan(0.002)
  })

  // 잡은 마디가 월드 방향을 지키면 부모가 굽는 만큼 끝 마디가 손등 쪽으로 꺾였다(스튜디오 확인: 말아 쥐기에 DIP −113.6°).
  // 팔꿈치·무릎처럼 hinge 를 직접 잡으면 부모를 따라간다(굽힘각 유지)
  it('잡은 손가락 마디는 부모를 따라간다 — 끌어도 그 마디 자신의 굽힘은 그대로(끝 마디가 손등 쪽으로 안 꺾인다)', () => {
    // 부모가 굽는 손바닥 쪽으로 끈다(손등 쪽은 손가락이 펴진 채 멈춰 부모가 안 돈다 — 위 시험)
    const { helper, scene, bone } = setup()
    const before = bone('LeftHandIndex3').quaternion.clone()
    helper.setHighlightBone('LeftHandIndex3')
    const tip = bone('LeftHandIndex3').getWorldPosition(new Vector3())
    helper.setTargetWorld(tip.clone().add(new Vector3(-0.02, -0.03, 0)))
    helper.updateIKHold()
    scene.updateMatrixWorld(true)
    expect(Math.max(flexOf(bone('LeftHandIndex1').quaternion), flexOf(bone('LeftHandIndex2').quaternion)) / DEG).toBeGreaterThan(1)
    expect(bone('LeftHandIndex3').quaternion.angleTo(before)).toBeLessThan(1e-6)
  })

  it('손가락 관절을 회전 기즈모로 양쪽으로 돌려도 굽힘은 0~90° 안이다', () => {
    const results: number[] = []
    // 기즈모는 화면 px 로 잰다 — 관절이 화면 가운데(400, 400), 오른쪽(480, 400)을 잡아 위·아래로 90° 돌린다
    for (const endY of [320, 480]) {
      const { helper, scene, bone } = setup()
      helper.setGizmoMode('rotate')
      helper.setHighlightBone('LeftHandIndex2')
      scene.updateMatrixWorld(true)
      const camera = new PerspectiveCamera(50, 1, 0.01, 100)
      const p = bone('LeftHandIndex2').getWorldPosition(new Vector3())
      camera.position.set(p.x, p.y, p.z + 0.5)
      camera.lookAt(p)
      camera.updateMatrixWorld()
      const viewport = new Vector2(800, 800)
      const ray = (x: number, y: number) => {
        const rc = new Raycaster()
        rc.setFromCamera(new Vector2(x, y), camera)
        return rc
      }
      const px = (x: number, y: number) => ray(x / 400 - 1, 1 - y / 400)
      expect(helper.beginGizmoDrag('z', px(480, 400), new Vector2(480, 400), viewport)).toBe(true)
      helper.dragGizmo(px(400, endY), new Vector2(400, endY))
      const flex = flexOf(bone('LeftHandIndex2').quaternion)
      expect(flex).toBeGreaterThanOrEqual(-1e-6)
      expect(flex).toBeLessThanOrEqual(FINGER_MAX_BEND + 1e-6)
      results.push(flex)
    }
    // 한쪽은 손바닥 쪽으로 굽고, 다른 쪽(손등 쪽)은 0° 에서 멈췄다
    expect(Math.max(...results) / DEG).toBeGreaterThan(1)
    expect(Math.min(...results) / DEG).toBeCloseTo(0, 3)
  })

  it('제약이 없는 헬퍼(손가락 축을 안 받음)는 손가락이 손등 쪽으로도 돈다 — 제약은 받은 손가락에만', () => {
    const root = makeRig()
    const helper = new CustomSkeletonHelper(root, FILTER)
    helper.setFingerJoints(true)
    const scene = new Scene()
    scene.add(root, helper)
    scene.updateMatrixWorld(true)
    helper.setHighlightBone('LeftHandIndex3')
    const tip = (root.getObjectByName('LeftHandIndex3') as Bone).getWorldPosition(new Vector3())
    helper.setTargetWorld(tip.clone().add(new Vector3(-0.02, 0.03, 0)))
    helper.updateIKHold()
    const flexes = ['LeftHandIndex1', 'LeftHandIndex2'].map((n) => flexOf((root.getObjectByName(n) as Bone).quaternion))
    expect(Math.min(...flexes)).toBeLessThan(-1e-3)
  })
})

type Internals = {
  jointMesh?: InstancedMesh
  jointBones?: Bone[]
  boneMesh?: InstancedMesh
  filteredPairs?: [Bone, Bone][]
  pairIsFinger?: boolean[]
}
const internals = (helper: CustomSkeletonHelper) => helper as unknown as Internals
const instanceScale = (mesh: InstancedMesh, index: number) => {
  const m = new Matrix4()
  mesh.getMatrixAt(index, m)
  return new Vector3().setFromMatrixScale(m)
}

describe('선택된 관절만 보기', () => {
  const shownJoints = (helper: CustomSkeletonHelper) => {
    const { jointMesh, jointBones } = internals(helper)
    return jointBones!
      .filter((_, i) => instanceScale(jointMesh!, i).x > 0)
      .map((b) => b.name)
      .sort()
  }
  const shownBones = (helper: CustomSkeletonHelper) => {
    const { boneMesh, filteredPairs } = internals(helper)
    return filteredPairs!
      .filter((_, i) => instanceScale(boneMesh!, i).y > 0)
      .map(([b, p]) => `${p.name}>${b.name}`)
      .sort()
  }
  it('켜면 시작 관절(IK 체인 루트)부터 고른 관절까지만 관절 구·뼈가 보이고 클릭된다 — 자식·그 위 조상은 안 보이고 클릭도 안 된다. 끄면 원래대로', () => {
    const { helper, scene } = setup()
    helper.setHighlightBone('LeftHandIndex3') // 시작 관절 = 1마디
    helper.setFocusSelected(true)
    scene.updateMatrixWorld(true)
    expect(shownJoints(helper)).toEqual(['LeftHandIndex1', 'LeftHandIndex2', 'LeftHandIndex3'])
    expect(shownBones(helper)).toEqual(['LeftHandIndex1>LeftHandIndex2', 'LeftHandIndex2>LeftHandIndex3'])
    helper.setHighlightBone('LeftHandIndex2')
    scene.updateMatrixWorld(true)
    expect(shownJoints(helper)).toEqual(['LeftHandIndex1', 'LeftHandIndex2']) // 자식(3마디)은 안 보인다
    // 클릭(레이캐스트) — 보이는 1마디는 맞고, 숨은 3마디·손목은 안 맞는다
    const rayAt = (name: string) => {
      const p = (scene.getObjectByName(name) as Bone).getWorldPosition(new Vector3())
      const rc = new Raycaster()
      rc.set(p.clone().add(new Vector3(0, 0, 0.4)), new Vector3(0, 0, -1))
      return rc
    }
    expect(helper.pickJoint(rayAt('LeftHandIndex1'))?.name).toBe('LeftHandIndex1')
    expect(helper.pickJoint(rayAt('LeftHandIndex3'))).toBeNull()
    expect(helper.pickJoint(rayAt('LeftHand'))).toBeNull()
    helper.setFocusSelected(false)
    scene.updateMatrixWorld(true)
    expect(helper.pickJoint(rayAt('LeftHandIndex3'))?.name).toBe('LeftHandIndex3')
    expect(shownJoints(helper).length).toBe(internals(helper).jointBones!.length)
  })

  it('몸 관절은 기본 시작 관절(hips 직전)부터, 시작 관절을 바꾸면 보이는 줄도 따라간다', () => {
    const { helper, scene } = setup()
    helper.setHighlightBone('LeftHand')
    helper.setFocusSelected(true)
    scene.updateMatrixWorld(true)
    expect(shownJoints(helper)).toEqual(['LeftArm', 'LeftForeArm', 'LeftHand', 'LeftShoulder', 'Spine'])
    helper.setIKRoot('LeftArm')
    scene.updateMatrixWorld(true)
    expect(shownJoints(helper)).toEqual(['LeftArm', 'LeftForeArm', 'LeftHand'])
  })

  it('켜도 고른 관절이 없으면 모두 보인다', () => {
    const { helper, scene } = setup()
    helper.setFocusSelected(true)
    scene.updateMatrixWorld(true)
    const { jointMesh, jointBones } = internals(helper)
    jointBones!.forEach((bone, i) => expect(instanceScale(jointMesh!, i).x, bone.name).toBeGreaterThan(0))
  })
})

describe('손가락 뼈 사각뿔 폭', () => {
  it('손가락 뼈의 넓은 쪽 폭은 몸 뼈 식의 절반', () => {
    const { helper, scene } = setup()
    scene.updateMatrixWorld(true)
    scene.updateMatrixWorld(true) // 두께 블렌드 평균이 채워진 뒤
    const { boneMesh, filteredPairs, pairIsFinger } = internals(helper)
    const lengths = filteredPairs!.map((_, i) => instanceScale(boneMesh!, i).y)
    const avg = lengths.reduce((a, b) => a + b, 0) / lengths.length
    filteredPairs!.forEach(([bone], i) => {
      const width = instanceScale(boneMesh!, i).x
      const bodyWidth = (lengths[i] * 0.3 + avg * 0.7) * 0.1
      expect(width / bodyWidth, bone.name).toBeCloseTo(pairIsFinger![i] ? 0.5 : 1, 4)
    })
  })
})

describe('ModelControl — 손가락 제약·선택만 보기 값', () => {
  const noModels = { findAll: () => [], find: () => undefined, hasDefaultCoreNode: () => false } as unknown as CoreNodeFinder
  const helperOf = (control: ModelControl) => (control as unknown as { skeletonHelper: CustomSkeletonHelper }).skeletonHelper

  it('헬퍼를 다시 만들어도 손가락 제약과 선택만 보기가 이어진다', () => {
    const root = makeRig()
    const control = new ModelControl({ scene: root, coreNodeFinder: noModels, option: { skeletonFilter: FILTER } })
    control.setSkeletonHelperActive(true)
    control.setSkeletonFingerJoints(true)
    control.setSkeletonFingerLimits(LIMITS)
    control.setSkeletonFocusSelected(true)
    control.setSkeletonFilter(FILTER) // 헬퍼 새로 만들기
    const helper = helperOf(control) as unknown as { fingerLimits: Map<unknown, unknown>; focusSelected: boolean }
    expect(helper.fingerLimits.size).toBe(6)
    expect(helper.focusSelected).toBe(true)
  })
})
