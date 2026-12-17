import { Bone, Group, Matrix4, Object3D, Quaternion, Vector3, type InstancedMesh } from 'three'
import { describe, expect, it } from 'vitest'
import type CoreNodeFinder from '../../../../coreNodeFinder/coreNodeFinder'
import CustomSkeletonHelper from '../customSkeletonHelper'
import ModelControl from '../modelControl'

// 손가락 관절 구 (achid-web-front#2171) — 스튜디오 구간 편집의 [손 동작 편집]을 켰을 때만 손가락에도 관절 구(몸 관절의 1/3 크기)를 그리고
// 몸 관절처럼 고르고 움직인다. 손가락에서 시작한 위치 편집(IK)의 시작 관절 후보는 2·3마디면 그 손가락 1마디까지(손목은 안 돈다),
// 1마디면 손목까지다. 켜는 호출이 없는 헬퍼(비교 창·합성 미리보기·본매칭 화면)는 손가락 구가 없다

function makeRig() {
  const root = new Group()
  const bones: Record<string, Bone> = {}
  const add = (name: string, parent: Object3D, x: number, y: number, z: number) => {
    const bone = new Bone()
    bone.name = name
    bone.position.set(x, y, z)
    parent.add(bone)
    bones[name] = bone
    return bone
  }
  const hips = add('Hips', root, 0, 1, 0)
  const spine = add('Spine', hips, 0, 0.15, 0)
  const chest = add('Spine1', spine, 0, 0.2, 0)
  add('Head', chest, 0, 0.35, 0)
  const shoulder = add('LeftShoulder', chest, 0.08, 0.2, 0)
  const arm = add('LeftArm', shoulder, 0.1, 0, 0)
  const foreArm = add('LeftForeArm', arm, 0.26, 0, 0)
  const hand = add('LeftHand', foreArm, 0.24, 0, 0)
  const index1 = add('LeftHandIndex1', hand, 0.08, 0, 0.02)
  const index2 = add('LeftHandIndex2', index1, 0.035, 0, 0)
  add('LeftHandIndex3', index2, 0.025, 0, 0)
  const thumb1 = add('LeftHandThumb1', hand, 0.02, -0.01, 0.03)
  const thumb2 = add('LeftHandThumb2', thumb1, 0.03, 0, 0.01)
  add('LeftHandThumb3', thumb2, 0.025, 0, 0)
  root.updateMatrixWorld(true)
  return { root, bones }
}

const BODY = ['Hips', 'Spine', 'Spine1', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand']
const FINGERS = ['LeftHandIndex1', 'LeftHandIndex2', 'LeftHandIndex3', 'LeftHandThumb1', 'LeftHandThumb2', 'LeftHandThumb3']
/** 스튜디오가 넘기는 꼴 — body = 구+본, fingers = 본만 */
const FILTER = { body: BODY, fingers: FINGERS, hips: 'Hips', head: 'Head' }

type Internals = { jointMesh?: InstancedMesh; jointBones?: Bone[] }
const internals = (helper: CustomSkeletonHelper) => helper as unknown as Internals
const jointNames = (helper: CustomSkeletonHelper) => (internals(helper).jointBones ?? []).map((bone) => bone.name)
/** 관절 구 인스턴스의 지름 배율 — 뷰어가 그리는 크기 그대로 */
function jointScale(helper: CustomSkeletonHelper, name: string) {
  const { jointMesh, jointBones } = internals(helper)
  const index = (jointBones ?? []).findIndex((bone) => bone.name === name)
  expect(index, name).toBeGreaterThanOrEqual(0)
  const matrix = new Matrix4()
  jointMesh!.getMatrixAt(index, matrix)
  return new Vector3().setFromMatrixScale(matrix).x
}
const quatOf = (bone: Bone) => bone.quaternion.clone()
const angleDeg = (a: Quaternion, b: Quaternion) => (a.angleTo(b) * 180) / Math.PI

function setup() {
  const rig = makeRig()
  const helper = new CustomSkeletonHelper(rig.root, FILTER)
  helper.setJointsVisible(true)
  return { ...rig, helper }
}

describe('손가락 관절 구', () => {
  it('켜기 전에는 손가락에 구가 없다 — 몸 관절만', () => {
    const { helper } = setup()
    expect(jointNames(helper).sort()).toEqual([...BODY].sort())
  })

  it('켜면 손가락에도 구가 생기고 크기는 몸 관절의 1/3 이다', () => {
    const { helper } = setup()
    helper.setFingerJoints(true)
    helper.updateMatrixWorld(true)
    expect(jointNames(helper).sort()).toEqual([...BODY, ...FINGERS].sort())
    const body = jointScale(helper, 'LeftForeArm')
    for (const finger of FINGERS) expect(jointScale(helper, finger) / body, finger).toBeCloseTo(1 / 3, 6)
    expect(jointScale(helper, 'LeftHand')).toBeCloseTo(body, 9)
  })

  it('손가락 2·3마디의 시작 관절 후보는 그 손가락 1마디까지 — 기본 시작 관절 = 1마디. 1마디는 손목까지(1마디를 옮길 관절은 손목뿐)', () => {
    const { helper } = setup()
    helper.setFingerJoints(true)
    helper.setHighlightBone('LeftHandIndex3')
    expect(helper.getIKAncestorNames()).toEqual(['LeftHandIndex2', 'LeftHandIndex1'])
    helper.setHighlightBone('LeftHandThumb2')
    expect(helper.getIKAncestorNames()).toEqual(['LeftHandThumb1'])
    helper.setHighlightBone('LeftHandIndex1')
    expect(helper.getIKAncestorNames()).toEqual(['LeftHand'])
  })

  it('손가락 끝을 끌어도 손목과 그 위(아래팔·위팔·어깨·척추)는 안 돈다', () => {
    const { helper, bones } = setup()
    helper.setFingerJoints(true)
    helper.setGizmoMode('move')
    helper.setHighlightBone('LeftHandIndex3')
    const above = ['LeftHand', 'LeftForeArm', 'LeftArm', 'LeftShoulder', 'Spine1', 'Spine'].map((name) => [name, quatOf(bones[name])] as const)
    const index1Before = quatOf(bones.LeftHandIndex1)
    const tip = bones.LeftHandIndex3.getWorldPosition(new Vector3())
    helper.setTargetWorld(tip.clone().add(new Vector3(0, -0.03, 0.01)))
    helper.updateIKHold()
    for (const [name, before] of above) expect(angleDeg(quatOf(bones[name]), before), name).toBeLessThan(1e-6)
    expect(angleDeg(quatOf(bones.LeftHandIndex1), index1Before)).toBeGreaterThan(0.5)
  })

  it('손가락 1마디를 끌면 손목이 돈다(손목 위는 그대로)', () => {
    const { helper, bones } = setup()
    helper.setFingerJoints(true)
    helper.setGizmoMode('move')
    helper.setHighlightBone('LeftHandIndex1')
    const handBefore = quatOf(bones.LeftHand)
    const foreArmBefore = quatOf(bones.LeftForeArm)
    const knuckle = bones.LeftHandIndex1.getWorldPosition(new Vector3())
    helper.setTargetWorld(knuckle.clone().add(new Vector3(0, -0.02, 0)))
    helper.updateIKHold()
    expect(angleDeg(quatOf(bones.LeftHand), handBefore)).toBeGreaterThan(0.5)
    expect(angleDeg(quatOf(bones.LeftForeArm), foreArmBefore)).toBeLessThan(1e-6)
  })

  it('몸 관절의 시작 관절 후보는 손가락을 켜도 그대로다', () => {
    const off = setup()
    off.helper.setHighlightBone('LeftHand')
    const on = setup()
    on.helper.setFingerJoints(true)
    on.helper.setHighlightBone('LeftHand')
    expect(on.helper.getIKAncestorNames()).toEqual(off.helper.getIKAncestorNames())
    expect(on.helper.getIKAncestorNames()).toEqual(['LeftForeArm', 'LeftArm', 'LeftShoulder', 'Spine1', 'Spine'])
  })

  it('끄면 손가락 구가 없어지고 고른 손가락도 풀린다', () => {
    const { helper } = setup()
    helper.setFingerJoints(true)
    helper.setHighlightBone('LeftHandIndex2')
    expect(helper.getIKAncestorNames().length).toBeGreaterThan(0)
    helper.setFingerJoints(false)
    expect(jointNames(helper).sort()).toEqual([...BODY].sort())
    expect(helper.getIKAncestorNames()).toEqual([])
  })

  it('끌 때 고른 관절이 몸 관절이면 그대로 둔다', () => {
    const { helper } = setup()
    helper.setFingerJoints(true)
    helper.setHighlightBone('LeftForeArm')
    const before = helper.getIKAncestorNames()
    helper.setFingerJoints(false)
    expect(helper.getIKAncestorNames()).toEqual(before)
  })

  it('거르기 없이 만든 헬퍼(본매칭 화면)는 켜도 관절 구가 없다', () => {
    const { root } = makeRig()
    const helper = new CustomSkeletonHelper(root)
    helper.setFingerJoints(true)
    expect(internals(helper).jointMesh).toBeUndefined()
  })
})

// 뷰어 쪽 켜기 값 — 스튜디오가 부르는 modelControl.setSkeletonFingerJoints. 기본 꺼짐이고, 거르기가 바뀌어 헬퍼를 다시 만들어도 켠 값이 이어진다
describe('ModelControl — 손가락 관절 구 켜기 값', () => {
  // 모델(코어 노드)이 없는 무대 — 스켈레톤 헬퍼만 본다
  const noModels = { findAll: () => [], find: () => undefined, hasDefaultCoreNode: () => false } as unknown as CoreNodeFinder
  const helperOf = (control: ModelControl) => (control as unknown as { skeletonHelper: CustomSkeletonHelper }).skeletonHelper

  it('기본은 손가락 구가 없다 — 켜면 생기고, 헬퍼를 다시 만들어도 이어지고, 끄면 없어진다', () => {
    const { root } = makeRig()
    const control = new ModelControl({ scene: root, coreNodeFinder: noModels, option: { skeletonFilter: FILTER } })
    control.setSkeletonHelperActive(true)
    expect(jointNames(helperOf(control))).toEqual(BODY)
    control.setSkeletonFingerJoints(true)
    expect(jointNames(helperOf(control))).toEqual([...BODY, ...FINGERS])
    control.setSkeletonFilter(FILTER) // 거르기 갱신 = 헬퍼 새로 만들기
    expect(jointNames(helperOf(control))).toEqual([...BODY, ...FINGERS])
    control.setSkeletonFingerJoints(false)
    expect(jointNames(helperOf(control))).toEqual(BODY)
  })
})
