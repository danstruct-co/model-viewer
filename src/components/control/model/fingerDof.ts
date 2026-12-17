// 손가락 관절 자유도 분해 — 레스트 대비 회전 Δ ↔ (굽힘 flex · 벌림 spread · 비틀림 twist) (achid-web-front#2171).
// 스토어 손 합성(core/motion/handPose 의 decompose·recompose)과 같은 식이다 — 손가락 제약의 굽힘·벌림을 손 합성(flexRest·spreadRest)과 같은 정의로 잰다.
// 한 곳에 못 모으는 까닭: 뷰어는 스토어의 하위 모듈이라 스토어를 못 부르고, 스토어 core/motion 은 three·상대 경로만 import 하는 경계
// (importBoundary.test — 서버 워커·하네스가 그대로 import)라 뷰어를 못 부른다. 두 식이 같은지는 스토어 시험(fingerDofParity.test)이 잠근다
import { Quaternion, Vector3 } from 'three'

/** 관절 하나의 해부학 축(본 로컬, 단위·직교) — 레스트(T) 관절 위치로 만든다(handPose.buildHandFrames) */
export type FingerAxes = { flexAxis: [number, number, number]; spreadAxis: [number, number, number]; twistAxis: [number, number, number] }

/** 라디안 — +flex = 손바닥 쪽 굽힘, +spread = 새끼 쪽(양손 공통), twist = 뼈 축 비틀림 */
export type FingerDof = { flex: number; spread: number; twist: number }

const v3 = (a: [number, number, number]) => new Vector3(...a)
const _v = new Vector3()
const _q = new Quaternion()

/** 레스트 대비 회전 Δ → (flex, spread, twist). Δ = swing · twist (Unity 와 같은 순서), swing 은 회전 벡터를 굽힘·벌림 축에 투영 */
export function decomposeFinger(delta: Quaternion, j: FingerAxes): FingerDof {
  const q = delta.clone()
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w)
  const t = v3(j.twistAxis)
  const proj = q.x * t.x + q.y * t.y + q.z * t.z
  const tw = new Quaternion(t.x * proj, t.y * proj, t.z * proj, q.w)
  if (tw.lengthSq() < 1e-12) tw.identity()
  else tw.normalize()
  const twist = 2 * Math.atan2(tw.x * t.x + tw.y * t.y + tw.z * t.z, tw.w)
  const sw = q.multiply(_q.copy(tw).invert())
  if (sw.w < 0) sw.set(-sw.x, -sw.y, -sw.z, -sw.w)
  _v.set(sw.x, sw.y, sw.z)
  const n = _v.length()
  if (n > 1e-9) _v.multiplyScalar((2 * Math.atan2(n, sw.w)) / n)
  else _v.set(0, 0, 0)
  return { flex: _v.dot(v3(j.flexAxis)), spread: _v.dot(v3(j.spreadAxis)), twist }
}

/** (flex, spread, twist) → 레스트 대비 회전 Δ — decomposeFinger 의 역(리밋 없이 항등) */
export function recomposeFinger(d: FingerDof, j: FingerAxes): Quaternion {
  const r = v3(j.flexAxis).multiplyScalar(d.flex).addScaledVector(v3(j.spreadAxis), d.spread)
  const angle = r.length()
  const out = angle > 1e-9 ? new Quaternion().setFromAxisAngle(r.divideScalar(angle), angle) : new Quaternion()
  return out.multiply(new Quaternion().setFromAxisAngle(v3(j.twistAxis), d.twist))
}
