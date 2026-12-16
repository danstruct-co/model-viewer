// ikSolver 의 순수 함수 둘(#20) — IK 잠금(achid-web-front lock/ikLock)이 안 지나는 갈래를 결과로 잠근다(#21 리뷰).
// 잠금의 시험 릭은 표준 이름이라 MMD 허리 경계(lockedChainRoot)와 곧은 관절의 X 축 폴백을 안 지난다.
import { describe, expect, it } from 'vitest'
import { Bone, Object3D, Vector3, type Object3D as Node } from 'three'
import CustomSkeletonHelper from '../customSkeletonHelper'
import { captureHingeState, walkIKChain, type HingeState } from '../ikSolver'

/** MMD 꼴 사슬 — 센터(hips) → 腰(경계) → 상체 → 가슴 → 어깨 → 팔 → 팔꿈치 → 손 */
function mmdArm() {
  const root = new Object3D()
  const bones: Record<string, Bone> = {}
  let parent: Object3D = root
  for (const name of ['Hips', 'Waist', 'UpperBody', 'Chest', 'Shoulder', 'Arm', 'ForeArm', 'Hand']) {
    const bone = new Bone()
    bone.name = name
    bone.position.set(0, name === 'Hips' ? 1 : 0.1, 0)
    parent.add(bone)
    bones[name] = bone
    parent = bone
  }
  root.updateMatrixWorld(true)
  return { root, bones }
}

const names = (chain: Bone[]) => chain.map((bone) => bone.name)

describe('walkIKChain', () => {
  const { bones } = mmdArm()
  const all = new Set<Node>(Object.values(bones))

  it('경계 본(MMD 腰)에 닿으면 멈추고 경계 본은 안 담는다 — 상체 IK 가 하체를 끌지 않게', () => {
    expect(names(walkIKChain(bones.Hand, all, bones.Hips, bones.Waist, undefined))).toEqual(['ForeArm', 'Arm', 'Shoulder', 'Chest', 'UpperBody'])
  })

  it('경계가 없으면 hips 앞에서 멈춘다 — hips 는 안 담는다', () => {
    expect(names(walkIKChain(bones.Hand, all, bones.Hips, undefined, undefined))).toEqual([
      'ForeArm',
      'Arm',
      'Shoulder',
      'Chest',
      'UpperBody',
      'Waist',
    ])
  })

  it('root 를 주면 root 까지 담고 멈춘다(지정 루트도 돈다)', () => {
    expect(names(walkIKChain(bones.Hand, all, bones.Hips, bones.Waist, bones.Arm))).toEqual(['ForeArm', 'Arm'])
  })

  it('root 가 경계 너머면 경계에서 먼저 멈춘다', () => {
    expect(names(walkIKChain(bones.Hand, all, bones.Hips, bones.Waist, bones.Hips))).toEqual(['ForeArm', 'Arm', 'Shoulder', 'Chest', 'UpperBody'])
  })

  it('관절 본(joints)이 아닌 중간 본은 건너뛴다 — 매핑 안 된 본은 돌리지 않는다', () => {
    const joints = new Set<Node>([bones.ForeArm, bones.Arm, bones.Chest])
    expect(names(walkIKChain(bones.Hand, joints, bones.Hips, bones.Waist, undefined))).toEqual(['ForeArm', 'Arm', 'Chest'])
  })
})

describe('헬퍼가 경계를 사슬에 넘긴다 (lockedChainRoot)', () => {
  it('lockedChainRoot 를 켜면 IK 뿌리 후보가 경계 앞에서 끝난다', () => {
    const { root } = mmdArm()
    const body = ['Hips', 'Waist', 'UpperBody', 'Chest', 'Shoulder', 'Arm', 'ForeArm', 'Hand']
    const helper = new CustomSkeletonHelper(root, { body, hips: 'Hips', lockedChainRoot: 'Waist' })
    helper.setHighlightBone('Hand')
    expect(helper.getIKAncestorNames()).toEqual(['ForeArm', 'Arm', 'Shoulder', 'Chest', 'UpperBody'])
    helper.dispose()
  })

  it('lockedChainRoot 가 없으면 hips 앞까지 — 같은 릭에서 경계만 빠진다', () => {
    const { root } = mmdArm()
    const body = ['Hips', 'Waist', 'UpperBody', 'Chest', 'Shoulder', 'Arm', 'ForeArm', 'Hand']
    const helper = new CustomSkeletonHelper(root, { body, hips: 'Hips' })
    helper.setHighlightBone('Hand')
    expect(helper.getIKAncestorNames()).toEqual(['ForeArm', 'Arm', 'Shoulder', 'Chest', 'UpperBody', 'Waist'])
    helper.dispose()
  })
})

/** 곧은 세 마디(부모 → 관절 → 자식)를 dir 방향으로 — 굽힘 평면이 없어 축을 폴백으로 고른다 */
function straight(dir: Vector3) {
  const root = new Object3D()
  const parent = new Bone()
  const joint = new Bone()
  const child = new Bone()
  joint.position.copy(dir).multiplyScalar(0.3)
  child.position.copy(dir).multiplyScalar(0.25)
  root.add(parent)
  parent.add(joint)
  joint.add(child)
  root.updateMatrixWorld(true)
  return { joint, child }
}

describe('captureHingeState — 곧은 관절의 굽힘축 폴백', () => {
  const capture = (dir: Vector3, knee = false) => {
    const { joint, child } = straight(dir)
    const out = new Map<Node, HingeState>()
    captureHingeState(out, new Set<Node>([joint]), () => child, new Set<Node>(knee ? [joint] : []))
    return out.get(joint)!
  }

  it('자식 뼈가 Z 와 나란하지 않으면 축 = 자식 뼈 × Z (Y 로 곧으면 X 축)', () => {
    const hs = capture(new Vector3(0, 1, 0))
    expect(hs.axisLocal.toArray().map((v) => Math.round(v * 1e9) / 1e9)).toEqual([1, 0, 0])
    expect(hs.bendRef).toBeCloseTo(0, 9)
  })

  it('자식 뼈가 Z 와 나란하면 축 = 자식 뼈 × X (Z 로 곧으면 Y 축)', () => {
    const hs = capture(new Vector3(0, 0, 1))
    expect(hs.axisLocal.toArray().map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0, 1, 0])
  })

  it('무릎(knees)은 역굽힘 0, 그 밖은 팔꿈치 한계', () => {
    expect(capture(new Vector3(0, 1, 0), true).hyperExtend).toBe(0)
    expect(capture(new Vector3(0, 1, 0), false).hyperExtend).toBeGreaterThan(0)
  })
})
