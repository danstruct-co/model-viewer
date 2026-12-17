// IK 풀이 계산 — CCD 한 스텝, 2-bone 해석 굽힘, hinge(팔꿈치·무릎) 단일축 제약 (achid-web-front#2058, customSkeletonHelper 에서 가름).
// 뼈(Bone)와 목표 위치만 다룬다. 기즈모·레이캐스트·표시 메시를 모른다 — 화면 없이(서버·테스트) 같은 풀이를 쓸 수 있다. 식은 옮기기 전 그대로다.
import { Matrix4, Quaternion, Vector3, type Bone, type Object3D } from 'three'

const IK_ITERATIONS = 8
// CCD 스텝 안정화 (2026-09-30, 하네스 ikStability.test.ts 실측): 감쇠 없는 setFromUnitVectors 는 타겟이 관절을 지나거나
// (어깨 통과 → LeftArm 180°/프레임) 이펙터 반대편에 오면(몸 뒤 반대편 → 팔꿈치 118~140°/프레임) 한 반복에 통째로 뒤집혀
// 드래그 중 중간 관절이 튄다. ① 반복당 관절 회전 상한 ② 타겟이 관절에 가까울수록 회전 기여 축소(특이점 감쇠 — 그 관절이
// 돌아도 이펙터가 타겟에 못 가는 상황) ③ hinge 는 굽힘 평면에서 부호 있는 각을 직접 계산(반대편 타겟에서 임의 축 180° 회전 →
// twist 투영이 부호를 잃는 경로 제거). 회전 상한은 반복 수와 곱해 프레임당 도달 한계(8×25°=200°)를 정한다
const IK_MAX_STEP = (25 * Math.PI) / 180
const _ikInvJoint = new Matrix4()
const _ikEffLocal = new Vector3()
const _ikTgtLocal = new Vector3()
const _ikAxis = new Vector3()
const _ikQuat = new Quaternion()
// hinge 제약 (무릎·팔꿈치, 종원 2026-09-10): IK 시 단일축 굽힘 + 역굽힘 한계
const HINGE_HYPEREXTEND = (10 * Math.PI) / 180 // 역굽힘(과신전) 허용 10° — 팔꿈치
// 무릎은 뒤로 안 꺾인다 (종원 2026-10-01 "무릎 IK 했을 때 뒤로 안 돌아가게") — 곧게 편 데까지만
const KNEE_HYPEREXTEND = 0
export const HINGE_MAX_BEND = (175 * Math.PI) / 180 // 자연 굽힘 상한(완전 접힘 방지)
const _hgPJ = new Vector3()
const _hgPP = new Vector3()
const _hgPC = new Vector3()
const _hgVec = new Vector3()
const _hgRel = new Quaternion()
const _hgTwist = new Quaternion()
const _hgBoneIn = new Vector3()
const _hgBoneOut = new Vector3()
const _hgAxis = new Vector3()
const _hgWorldQ = new Quaternion()
const _WORLD_Z = new Vector3(0, 0, 1)
const _WORLD_X = new Vector3(1, 0, 0)

// 손가락 (achid-web-front#2171) — 무릎처럼 굽힘 한 축: 손바닥 쪽 0~90°, 손등 쪽은 곧게 편 데까지. 1마디(MCP)는 벌림도 조금(엄지 뿌리는 더 넓게)
export const FINGER_MAX_BEND = (90 * Math.PI) / 180
export const FINGER_SPREAD_LIMIT = (15 * Math.PI) / 180
export const THUMB_SPREAD_LIMIT = (30 * Math.PI) / 180

/** maxBend 가 없으면 HINGE_MAX_BEND. spread* 는 손가락 1마디(MCP)만 — 벌림축·지금 벌림각·벌림 한계 */
export type HingeState = {
  axisLocal: Vector3
  refQuat: Quaternion
  bendRef: number
  hyperExtend: number
  maxBend?: number
  spreadAxisLocal?: Vector3
  spreadRef?: number
  spreadLimit?: number
}

/** 손가락 관절 하나의 해부학 축 — 프런트가 레스트(T) 자세에서 잡아 넘긴다(handPose.buildHandFrames). 축은 본 로컬, 각은 라디안.
 *  +flex = 손바닥 쪽 굽힘. segment 0 = 1마디(MCP) */
export type FingerLimit = {
  name: string
  segment: 0 | 1 | 2
  thumb: boolean
  flexAxis: [number, number, number]
  spreadAxis: [number, number, number]
  flexRest: number
  spreadRest: number
  restLocal: [number, number, number, number]
}

/** hinge 관절의 기준 대비 굽힘축 twist 각(부호, (-π, π]). 2·atan2(v·axis, w) 는 w<0(음의 이중 표현)이면 ±2π 어긋나므로 감는다 */
function hingeTwist(joint: Bone, hs: HingeState): number {
  _hgRel.copy(hs.refQuat).invert().multiply(joint.quaternion) // rel = 기준 대비 로컬 회전
  _hgVec.set(_hgRel.x, _hgRel.y, _hgRel.z)
  let theta = 2 * Math.atan2(_hgVec.dot(hs.axisLocal), _hgRel.w)
  if (theta > Math.PI) theta -= 2 * Math.PI
  else if (theta < -Math.PI) theta += 2 * Math.PI
  return theta
}

/** 직립(φ=0)에서 -10° 까지 */
function hingeMinTwist(hs: HingeState) {
  return -(hs.bendRef + hs.hyperExtend)
}

function hingeMaxTwist(hs: HingeState) {
  return Math.max(0, (hs.maxBend ?? HINGE_MAX_BEND) - hs.bendRef)
}

const _fgRel = new Quaternion()
const _fgOut = new Quaternion()
const _fgVec = new Vector3()

/** 쿼터니언(w ≥ 0 으로 맞춘 것)의 회전 벡터(축 × 각) */
function rotationVector(q: Quaternion, out: Vector3) {
  out.set(q.x, q.y, q.z)
  const s = out.length()
  if (s < 1e-9) return out.multiplyScalar(2)
  return out.multiplyScalar((2 * Math.atan2(s, q.w)) / s)
}

/** 손가락 관절의 hinge 상태 — 무릎과 같은 클램프(applyHingeConstraint·ccdStep·bendHingeForReach)를 그대로 탄다 (achid-web-front#2171).
 *  축은 받은 레스트 축(직선 손가락에서도 손바닥 쪽이 정해진다), 기준 = 지금 회전, bendRef = 지금의 절대 굽힘각(레스트 굽힘 + 레스트 대비).
 *  이미 손등 쪽으로 젖혀 있던 관절은 그 자리까지만 허용(첫 조작에 0° 로 튀지 않게) */
export function fingerHingeState(bone: Bone, limit: FingerLimit): HingeState {
  const axisLocal = new Vector3(...limit.flexAxis).normalize()
  _fgRel.set(...limit.restLocal).invert().multiply(bone.quaternion)
  if (_fgRel.w < 0) _fgRel.set(-_fgRel.x, -_fgRel.y, -_fgRel.z, -_fgRel.w)
  const bendRef = limit.flexRest + 2 * Math.atan2(_fgVec.set(_fgRel.x, _fgRel.y, _fgRel.z).dot(axisLocal), _fgRel.w)
  const hs: HingeState = { axisLocal, refQuat: bone.quaternion.clone(), bendRef, hyperExtend: Math.max(0, -bendRef), maxBend: FINGER_MAX_BEND }
  if (limit.segment === 0) {
    hs.spreadAxisLocal = new Vector3(...limit.spreadAxis).normalize()
    hs.spreadRef = limit.spreadRest + rotationVector(_fgRel, _fgVec).dot(hs.spreadAxisLocal)
    hs.spreadLimit = limit.thumb ? THUMB_SPREAD_LIMIT : FINGER_SPREAD_LIMIT
  }
  return hs
}

/** 회전 기즈모용 — 원하는 로컬 회전 local 을 hinge 범위 안으로 (out 은 local 과 같아도 된다).
 *  굽힘만 있는 관절은 굽힘축 twist 만 남겨 클램프(applyHingeConstraint 와 같은 식). 벌림이 있는 1마디는 기준 대비 회전 벡터를 굽힘·벌림축에
 *  투영해 각각 클램프하고 비틀림은 지운다. 이미 한계 밖이던 벌림은 그 자리까지만 */
export function clampToHinge(local: Quaternion, hs: HingeState, out: Quaternion): Quaternion {
  _fgRel.copy(hs.refQuat).invert().multiply(local)
  if (_fgRel.w < 0) _fgRel.set(-_fgRel.x, -_fgRel.y, -_fgRel.z, -_fgRel.w)
  const minT = hingeMinTwist(hs)
  const maxT = hingeMaxTwist(hs)
  if (!hs.spreadAxisLocal) {
    let theta = 2 * Math.atan2(_fgVec.set(_fgRel.x, _fgRel.y, _fgRel.z).dot(hs.axisLocal), _fgRel.w)
    if (theta > Math.PI) theta -= 2 * Math.PI
    else if (theta < -Math.PI) theta += 2 * Math.PI
    _fgOut.setFromAxisAngle(hs.axisLocal, Math.min(maxT, Math.max(minT, theta)))
  } else {
    rotationVector(_fgRel, _fgVec)
    const flex = Math.min(maxT, Math.max(minT, _fgVec.dot(hs.axisLocal)))
    const limit = hs.spreadLimit ?? FINGER_SPREAD_LIMIT
    const spreadRef = hs.spreadRef ?? 0
    const spread = Math.min(Math.max(limit - spreadRef, 0), Math.max(Math.min(-limit - spreadRef, 0), _fgVec.dot(hs.spreadAxisLocal)))
    _fgVec.copy(hs.axisLocal).multiplyScalar(flex).addScaledVector(hs.spreadAxisLocal, spread)
    const angle = _fgVec.length()
    if (angle < 1e-12) _fgOut.identity()
    else _fgOut.setFromAxisAngle(_fgVec.divideScalar(angle), angle)
  }
  return out.copy(hs.refQuat).multiply(_fgOut)
}

/** 원 위 두 각의 거리 [0, π] */
function angularDistance(a: number, b: number) {
  const d = Math.abs(a - b) % (2 * Math.PI)
  return d > Math.PI ? 2 * Math.PI - d : d
}

type HingeStates = Map<Object3D, HingeState>

/** IK 체인 — 끝 관절의 부모부터 위로 관절 본(joints)만 담는다(가까운 순, CCD 문법). hips·경계 본(MMD 腰)에 닿으면 멈추고
 *  그 둘은 안 담는다 — 다른 관절 IK 는 hips 를 안 움직인다(종원 최종). root 를 주면 그 본까지 담고 멈춘다(지정 루트도 돈다).
 *  지금 부르는 곳은 헬퍼(walkIKAncestors) 하나다 — 화면 없는 호출자(웹 세션, achid-web-front#2156)는 헬퍼를 복제 뼈대에 붙여 쓴다(#20).
 *  인자를 빠뜨리면 경계가 사라져 상체 IK 가 하체를 끈다 — 셋 다 꼭 넘긴다(없으면 undefined) */
export function walkIKChain(
  end: Bone,
  joints: ReadonlySet<Object3D>,
  hips: Object3D | undefined,
  boundary: Object3D | undefined,
  root: Object3D | undefined
): Bone[] {
  const chain: Bone[] = []
  let p: Object3D | null = end.parent
  while (p && (p as Bone).isBone) {
    // hips + MMD spine1(腰) 은 체인 경계 — 상체 IK 가 腰 를 넘어 하체를 끌지 않게 (종원 2026-09-10)
    if (p === hips || p === boundary) break
    if (joints.has(p)) chain.push(p as Bone)
    if (root && p === root) break
    p = p.parent
  }
  return chain
}

/** hinge 관절마다 지금(기준) 포즈의 굽힘축·기준 회전·기준 굽힘각을 잡아 out 을 새로 채운다 — IK 시작 때 한 번 (종원 2026-09-10).
 *  축 = 부모뼈×자식뼈(굽힘 평면 법선)를 관절 로컬로. 직선 rest 폴백 = 자식뼈에 수직인 축.
 *  childOf = 관절의 사지 연속 자식 본(팔꿈치→손, 무릎→발), knees = 뒤로 안 꺾이는 무릎(KNEE_HYPEREXTEND).
 *  헬퍼에서 옮겼다(#20). 지금 부르는 곳은 헬퍼(captureHingeState 메서드) 하나다 */
export function captureHingeState(
  out: Map<Object3D, HingeState>,
  hinges: Iterable<Object3D>,
  childOf: (joint: Bone) => Bone | null | undefined,
  knees: ReadonlySet<Object3D>
) {
  out.clear()
  // Array.from — 프런트 tsconfig 는 downlevelIteration 없이 Set 을 for…of 로 못 돈다(TS2802). 헬퍼도 그래서 Array.from 이었다
  for (const J of Array.from(hinges)) {
    const bone = J as Bone
    const parent = bone.parent as Bone | null
    if (!parent || !(parent as Bone).isBone) continue
    const child = childOf(bone)
    if (!child) continue
    _hgPJ.setFromMatrixPosition(bone.matrixWorld)
    _hgPP.setFromMatrixPosition(parent.matrixWorld)
    _hgPC.setFromMatrixPosition(child.matrixWorld)
    _hgBoneIn.subVectors(_hgPJ, _hgPP)
    _hgBoneOut.subVectors(_hgPC, _hgPJ)
    if (_hgBoneIn.lengthSq() < 1e-10 || _hgBoneOut.lengthSq() < 1e-10) continue
    _hgBoneIn.normalize()
    _hgBoneOut.normalize()
    _hgAxis.crossVectors(_hgBoneIn, _hgBoneOut)
    if (_hgAxis.lengthSq() < 1e-8) {
      // 직선(직립) — 굽힘 평면 불명. 자식뼈에 수직인 축으로 폴백
      _hgAxis.crossVectors(_hgBoneOut, _WORLD_Z)
      if (_hgAxis.lengthSq() < 1e-8) _hgAxis.crossVectors(_hgBoneOut, _WORLD_X)
    }
    _hgAxis.normalize()
    const bendRef = Math.acos(Math.min(1, Math.max(-1, _hgBoneIn.dot(_hgBoneOut))))
    bone.matrixWorld.decompose(_hgPJ, _hgWorldQ, _hgPP) // _hgWorldQ = J 월드 회전
    const axisLocal = _hgAxis.clone().applyQuaternion(_hgWorldQ.invert()) // 축을 관절 로컬로
    const hyperExtend = knees.has(bone) ? KNEE_HYPEREXTEND : HINGE_HYPEREXTEND
    out.set(bone, { axisLocal, refQuat: bone.quaternion.clone(), bendRef, hyperExtend })
  }
}

/** hinge 관절이면 방금 CCD 회전을 굽힘축 성분(twist)만 남기고(swing 제거) 각도 클램프 (종원 2026-09-10).
 *  굽힘각 φ = bendRef + twist. 역굽힘 -10°까지 허용, 과굽힘 상한 */
function applyHingeConstraint(hingeState: HingeStates, joint: Bone) {
  const hs = hingeState.get(joint)
  if (!hs) return
  const theta = hingeTwist(joint, hs)
  const clamped = Math.min(hingeMaxTwist(hs), Math.max(hingeMinTwist(hs), theta))
  _hgTwist.setFromAxisAngle(hs.axisLocal, clamped)
  joint.quaternion.copy(hs.refQuat).multiply(_hgTwist) // 단일축 + 클램프 결과로 대체
}

/** CCD — chain 은 이펙터에서 가까운 순. 메인 체인·핀 보정 체인 공용.
 *  hinge(팔꿈치·무릎) 바로 위에 회전 관절(어깨·허벅지)이 체인에 있으면 그 둘은 2-bone 해석으로 푼다 (2026-09-30):
 *  hinge 굽힘각 = 어깨→타겟 거리의 코사인 법칙, 어깨는 CCD swing. 그리디 CCD 는 hinge 가 "타겟을 가리키는" 방향으로만 굽어
 *  팔을 곧게 펴고 어깨·척추가 나머지를 떠안는 국소 최소(err 10~60mm)와 접힘 해 사이를 타겟이 조금 움직일 때마다 오갔다
 *  (하네스 실측: 어깨 중심 원호에서 팔꿈치 49°→14° 점프, 몸 뒤로 당김 err 59mm 정체 → 한 프레임에 +104°) */
export function solveChain(hingeState: HingeStates, chain: Bone[], effectorBone: Bone, targetWorld: Vector3) {
  for (let iter = 0; iter < IK_ITERATIONS; iter++) {
    for (let i = 0; i < chain.length; i++) {
      const joint = chain[i]
      const hs = hingeState.get(joint)
      // 거리로 굽힘(코사인 법칙)은 부모가 아무 쪽으로나 겨눌 수 있을 때만 맞다(팔꿈치→어깨, 무릎→엉덩이). 부모도 hinge 면(손가락 2마디→1마디)
      // 부모가 그 평면 밖·한계 밖으로 못 돌아, 거리 맞추려 접은 굽힘이 목표 반대쪽에 남았다(손등 쪽으로 끈 손가락이 손바닥 쪽으로 86°,
      // achid-web-front#2171) → 그런 관절은 hinge CCD(평면 각 + 한계)로 직접 겨눈다
      if (hs && i + 1 < chain.length && !hingeState.has(chain[i + 1])) {
        bendHingeForReach(joint, hs, chain[i + 1], effectorBone, targetWorld)
        continue // 이어서 부모 관절이 swing
      }
      ccdStep(hingeState, joint, effectorBone, targetWorld)
    }
  }
}

/** CCD 한 스텝 — joint 를 로컬 공간에서 이펙터→타겟 방향으로 회전 (three CCDIKSolver 문법 + 감쇠·상한·hinge 평면 각) */
function ccdStep(hingeState: HingeStates, joint: Bone, effectorBone: Bone, targetWorld: Vector3) {
  _ikInvJoint.copy(joint.matrixWorld).invert()
  _ikEffLocal.setFromMatrixPosition(effectorBone.matrixWorld).applyMatrix4(_ikInvJoint)
  _ikTgtLocal.copy(targetWorld).applyMatrix4(_ikInvJoint)
  const distEff = _ikEffLocal.length()
  const distTgt = _ikTgtLocal.length()
  if (distEff < 1e-5 || distTgt < 1e-5) return
  _ikEffLocal.divideScalar(distEff)
  _ikTgtLocal.divideScalar(distTgt)
  // 특이점 감쇠: 타겟이 이펙터보다 관절에 가까우면 그 비율만큼만 — 관절 바로 옆을 지나는 타겟에 방향이 뒤집혀도 회전이 0 으로 이어진다
  const damping = Math.min(1, distTgt / distEff)
  const hs = hingeState.get(joint)
  if (hs) {
    // hinge 가 체인 최상위(루트 = 팔꿈치 지정)인 경우: 굽힘 평면(축 수직)에 투영한 부호 있는 각 = 이 축만 돌릴 때 거리 최소점
    _ikEffLocal.addScaledVector(hs.axisLocal, -_ikEffLocal.dot(hs.axisLocal))
    _ikTgtLocal.addScaledVector(hs.axisLocal, -_ikTgtLocal.dot(hs.axisLocal))
    if (_ikEffLocal.lengthSq() < 1e-10 || _ikTgtLocal.lengthSq() < 1e-10) return
    _ikAxis.crossVectors(_ikEffLocal, _ikTgtLocal)
    const cur = hingeTwist(joint, hs)
    let want = cur + Math.atan2(_ikAxis.dot(hs.axisLocal), _ikEffLocal.dot(_ikTgtLocal))
    const minT = hingeMinTwist(hs)
    const maxT = hingeMaxTwist(hs)
    if (want < minT || want > maxT) {
      // 최소점이 굽힘 범위 밖 — 거리는 각도의 코사인이라 원 위에서 각거리가 가까운 끝점이 최적. 타겟이 이펙터 정반대(±180°)
      // 근처일 때 단순 클램프는 부호 하나로 접힘(175°) ↔ 과신전(-10°) 을 오가며 튀었다(하네스 실측 팔꿈치 82~118°/프레임)
      want = angularDistance(want, minT) <= angularDistance(want, maxT) ? minT : maxT
    }
    const delta = Math.max(-IK_MAX_STEP, Math.min(IK_MAX_STEP, (want - cur) * damping))
    _ikQuat.setFromAxisAngle(hs.axisLocal, delta)
  } else {
    _ikAxis.crossVectors(_ikEffLocal, _ikTgtLocal)
    const sinA = _ikAxis.length()
    // 정반대(회전축 부정) — 이 관절은 이번 반복 건너뜀. 다른 관절이 이펙터를 축에서 벗어나게 하면 다음 반복에 이어 받는다
    if (sinA < 1e-6) return
    _ikAxis.divideScalar(sinA)
    const angle = Math.min(IK_MAX_STEP, Math.atan2(sinA, _ikEffLocal.dot(_ikTgtLocal)) * damping)
    _ikQuat.setFromAxisAngle(_ikAxis, angle)
  }
  joint.quaternion.multiply(_ikQuat).normalize()
  applyHingeConstraint(hingeState, joint) // 무릎·팔꿈치면 단일축 굽힘 + 역굽힘 제한 (종원 2026-09-10)
  joint.updateMatrixWorld(true) // 서브트리(이펙터 포함) 즉시 갱신
}

/** 2-bone 해석 굽힘 (2026-09-30): hinge 굽힘각을 부모 관절(어깨·허벅지)→타겟 거리 d 로 직접 정한다 — 코사인 법칙
 *  cos γ = (L1²+L2²−d²)/(2·L1·L2), 굽힘 = π−γ (0 = 곧게). 부모가 이어서 swing 하면 |부모→이펙터| = d 라 정확히 닿는다.
 *  타겟이 팔 길이 밖/안쪽이면 코사인 클램프 = 완전 신전/최대 접힘. 굽힘 방향(팔꿈치가 향하는 쪽)은 기준 포즈의 것을 그대로
 *  쓴다(pole 없음) — 프레임마다 기준 포즈에서 다시 풀므로 타겟만의 함수라 프레임 간 연속 */
function bendHingeForReach(hinge: Bone, hs: HingeState, parentJoint: Bone, effectorBone: Bone, targetWorld: Vector3) {
  _hgPP.setFromMatrixPosition(parentJoint.matrixWorld)
  _hgPJ.setFromMatrixPosition(hinge.matrixWorld)
  _hgPC.setFromMatrixPosition(effectorBone.matrixWorld)
  const l1 = _hgPP.distanceTo(_hgPJ)
  const l2 = _hgPJ.distanceTo(_hgPC)
  if (l1 < 1e-5 || l2 < 1e-5) return
  const d = _hgPP.distanceTo(targetWorld)
  const cosGamma = Math.min(1, Math.max(-1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2)))
  const bend = Math.PI - Math.acos(cosGamma)
  const twist = Math.min(hingeMaxTwist(hs), Math.max(hingeMinTwist(hs), bend - hs.bendRef))
  _hgTwist.setFromAxisAngle(hs.axisLocal, twist)
  hinge.quaternion.copy(hs.refQuat).multiply(_hgTwist)
  hinge.updateMatrixWorld(true)
}
