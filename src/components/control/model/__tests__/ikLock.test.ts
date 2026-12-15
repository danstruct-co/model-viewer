// 동작 잠금 (achid-web-front#2058) — IK 풀이의 지금 결과를 고정한다. 풀이 코드를 기즈모·표시에서 가르기 전에 건다.
// 옳은지를 보는 테스트가 아니다. 같은 목표 위치에 같은 관절 회전이 나오는지만 본다. 일부러 바꿨으면 LOCK_UPDATE=1 로 다시 굽는다.
// 틀(expectClose·updating·고정값 읽고 쓰기)은 achid-web-front 의 services/glbGenerator/__tests__/lock/lockKit.ts 를 옮겨 적은 복사본이다.
// 뷰어는 그 저장소를 import 할 수 없어서다. 틀을 고치면 양쪽을 같이 고친다(허용 오차·고정값 키 검사 방식은 서로 다르다).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Bone, Object3D, Quaternion, Vector3 } from 'three'
import CustomSkeletonHelper from '../customSkeletonHelper'

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), 'ikLock.golden.json')
const TOLERANCE = 1e-6

/** 시험 릭 고르기 — 셋 다 끄면 01~15 를 구운 릭이다.
 *  head = 머리를 넘긴다(앱의 skeletonFilter 처럼).
 *  roll = 팔뚝·정강이 뼈의 로컬 축을 뼈 길이 방향 둘레로 돌려 둔다. 관절 자리는 그대로이고, 실제 캐릭터처럼 팔꿈치·무릎의 기준 회전이
 *         굽힘축 둘레 회전이 아니게 된다.
 *  toes = 발끝 관절을 단다(앱의 몸 관절 목록엔 발끝이 있다) */
type Rig = { head?: boolean; roll?: boolean; toes?: boolean }

function makeBody({ head, roll, toes }: Rig = {}) {
  const root = new Object3D()
  const bones: Record<string, Bone> = {}
  const add = (name: string, parent: Object3D, pos: [number, number, number]) => {
    const b = new Bone()
    b.name = name
    b.position.fromArray(pos)
    parent.add(b)
    bones[name] = b
    return b
  }
  const hips = add('Hips', root, [0, 0.95, 0])
  const spine = add('Spine', hips, [0, 0.12, 0])
  const chest = add('Spine1', spine, [0, 0.14, 0])
  add('Head', add('Neck', chest, [0, 0.16, 0]), [0, 0.1, 0])
  for (const [S, x] of [
    ['Left', 1],
    ['Right', -1],
  ] as const) {
    const arm = add(`${S}Arm`, add(`${S}Shoulder`, chest, [x * 0.06, 0.12, 0]), [x * 0.12, 0, 0])
    const fore = add(`${S}ForeArm`, arm, [x * 0.27, 0, 0])
    fore.quaternion.setFromAxisAngle(new Vector3(0, -x, 0), 0.35) // 팔꿈치 살짝 굽힘(hinge 축 폴백 회피)
    if (roll) fore.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.6))
    add(`${S}Hand`, fore, [x * 0.25, 0, 0])
    const leg = add(`${S}Leg`, add(`${S}UpLeg`, hips, [x * 0.09, -0.06, 0]), [0, -0.43, 0])
    leg.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), 0.3) // 무릎 살짝 굽힘
    if (roll) leg.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.6))
    const foot = add(`${S}Foot`, leg, [0, -0.42, 0])
    if (toes) add(`${S}ToeBase`, foot, [0, -0.07, 0.13])
  }
  root.updateMatrixWorld(true)
  const helper = new CustomSkeletonHelper(root, {
    body: Object.keys(bones),
    hips: 'Hips',
    hingeJoints: ['LeftForeArm', 'RightForeArm', 'LeftLeg', 'RightLeg'],
    // 앱(스튜디오 skeletonFilter)처럼 발을 넘긴다 — 무릎은 발의 부모로 정해져 무릎 한계(KNEE_HYPEREXTEND)를 쓴다.
    // 빠져 있던 동안은 무릎도 팔꿈치 한계(10°)를 썼다(2/4 리뷰 지적). 넣어도 01~12 결과는 같다
    feet: ['LeftFoot', 'RightFoot'],
    // 앱은 머리도 넘긴다(머리는 월드 방향 유지). 01~15 는 안 넘긴 채 구운 값이라 그대로 두고, 넘기는 사례만 켠다
    ...(head ? { head: 'Head' } : {}),
  })
  return { root, bones, helper }
}

/** toJoint = 목표를 그 관절 자리에 둔다(offset 은 거기서 더한 값) — 손을 어깨에, 발을 엉덩이에 겹쳐 굽힘 상한에 닿게 */
type Case = { effector: string; offset: [number, number, number]; ikRoot?: string; footLock?: boolean; toJoint?: string } & Rig

const CASES: Record<string, Case> = {
  '01 왼손 위·앞으로': { effector: 'LeftHand', offset: [0, 0.15, 0.1] },
  '02 왼손 몸 쪽으로 당김(팔꿈치 접힘)': { effector: 'LeftHand', offset: [-0.3, -0.1, 0.05] },
  '03 왼손 팔 길이 밖으로': { effector: 'LeftHand', offset: [0.6, 0.3, 0] },
  '04 오른손 머리 위': { effector: 'RightHand', offset: [0.3, 0.55, 0.1] },
  '05 왼발 앞·위(무릎 굽힘)': { effector: 'LeftFoot', offset: [0, 0.25, 0.2] },
  '06 오른발 옆으로': { effector: 'RightFoot', offset: [-0.25, 0.1, 0] },
  '07 왼손 — 체인 뿌리를 위팔로': { effector: 'LeftHand', offset: [0, 0.15, 0.1], ikRoot: 'LeftArm' },
  '08 왼팔꿈치 끌기': { effector: 'LeftForeArm', offset: [0, -0.1, 0.12] },
  // 골반은 목표 위치 IK 가 아니라 기즈모 끌기로만 움직인다(setTargetWorld 로는 아무 관절도 안 돈다) — 여기선 발 고정을 켠 채 손을 끈다
  '09 오른손 아래로(발 고정 켬)': { effector: 'RightHand', offset: [0.1, -0.45, 0.15], footLock: true },
  '10 가슴 앞으로': { effector: 'Spine1', offset: [0, 0, 0.12] },
  // 굽힘 상한(HINGE_MAX_BEND)에 닿는 자세 — 손을 어깨에, 발을 엉덩이에 붙이듯 끌어 팔꿈치·무릎이 끝까지 접힌다(1차 교차 리뷰 지적: 앞 사례들은 상한까지 안 갔다)
  '11 왼손을 위팔 관절 자리로(팔꿈치 끝까지)': { effector: 'LeftHand', offset: [0, 0.005, 0], toJoint: 'LeftArm' },
  '12 왼발을 허벅지 관절 자리로(무릎 끝까지)': { effector: 'LeftFoot', offset: [0, 0, 0.005], toJoint: 'LeftUpLeg' },
  // 역굽힘 상한(HINGE_HYPEREXTEND·KNEE_HYPEREXTEND)은 팔꿈치·무릎이 체인 뿌리일 때만 쓰인다 — 부모 관절이 체인에 있으면 2-bone 해석
  // 굽힘이 0 이상만 내서 안 닿는다(2/4 리뷰 지적: 01~12 는 이 한계를 안 지나 상한을 바꿔도 초록이었다)
  '13 왼손을 등 뒤로 — 팔꿈치를 뿌리로(역굽힘 상한까지)': { effector: 'LeftHand', offset: [0, 0, -0.3], ikRoot: 'LeftForeArm' },
  '14 왼발을 앞으로 차기 — 무릎을 뿌리로(뒤로 안 꺾임)': { effector: 'LeftFoot', offset: [0, 0, 0.35], ikRoot: 'LeftLeg' },
  // 13·14 는 가까운 쪽 끝점에 몇 번 만에 닿아, 뿌리 hinge 풀이의 반복당 회전 상한·감쇠를 없애도, '범위 밖이면 원 위에서 가까운 끝점'을
  // 단순 클램프로 바꿔도 초록이었다(model-viewer#18 깨 보기). 목표를 팔꿈치 반대편(뒤·몸 쪽)에 팔뚝 길이보다 가깝게 둔다 — 풀이는 −170° 쪽이
  // 아니라 원 위에서 가까운 '끝까지 접힘'을 고르고, 감쇠(0.6)와 회전 상한(25°) 때문에 8번 안에 다 못 닿아 둘 다 결과에 걸린다
  '15 왼손을 팔꿈치 반대편 가까이로 — 팔꿈치를 뿌리로(끝까지 접히는 쪽 끝점, 감쇠·회전 상한)': {
    effector: 'LeftHand',
    offset: [-0.13, 0, -0.075],
    ikRoot: 'LeftForeArm',
    toJoint: 'LeftForeArm',
  },
  // 체인 뿌리(가슴)에 다른 가지가 붙어 있으면 그 가지 끝(오른손)은 핀 보정 체인으로 다시 풀려 제자리를 지킨다 — 01~15 엔 핀 체인이 없어
  // 헬퍼가 핀 풀이에 hinge 상태를 안 넘겨도 초록이었다(model-viewer#18 깨 보기). 머리는 앱처럼 넘겨 방향만 지킨다
  '16 왼손 끌기 — 가슴을 뿌리로(오른팔은 핀 보정 체인, 머리는 방향 유지)': {
    effector: 'LeftHand',
    offset: [-0.25, 0.1, 0.4],
    ikRoot: 'Spine1',
    head: true,
  },
  // 01~16 의 릭은 팔꿈치·무릎의 기준 회전이 굽힘축 둘레 회전뿐이라, 기준 회전과 굽힘의 곱 순서를 바꿔도(기준·굽힘 ↔ 굽힘·기준) 값이 같았다
  // (model-viewer#18 깨 보기). 뼈의 로컬 축이 돌아가 있는 릭에서 01·13 과 같은 목표를 푼다 — 닿는 자리는 01·13 과 같고 로컬 회전값만 다르다.
  // 17 은 2-bone 굽힘, 18 은 뿌리 hinge 의 굽힘 읽기와 제약을 지난다
  '17 왼손 위·앞으로 — 뼈 로컬 축이 돌아간 릭': { effector: 'LeftHand', offset: [0, 0.15, 0.1], roll: true },
  '18 왼손을 등 뒤로 — 팔꿈치를 뿌리로, 뼈 로컬 축이 돌아간 릭': { effector: 'LeftHand', offset: [0, 0, -0.3], ikRoot: 'LeftForeArm', roll: true },
  // 팔꿈치·무릎이 뿌리이고 이펙터가 바로 아래 자식(손·발)이면 이펙터가 늘 굽힘 평면 안이라, 굽힘 평면 투영을 둘 다 빼도 값이 같았다.
  // 발끝을 바깥·위·뒤로 끌면 발이 먼저 돌아 발끝이 굽힘 평면 밖으로 나간다(무릎은 범위 한가운데)
  '19 왼발끝 끌기 — 무릎을 뿌리로(이펙터가 굽힘 평면 밖)': { effector: 'LeftToeBase', offset: [0.12, 0.1, -0.15], ikRoot: 'LeftLeg', toes: true },
}

function solved(c: Case) {
  const { bones, helper } = makeBody(c)
  if (c.footLock) helper.setFootLock(true)
  helper.setHighlightBone(c.effector)
  if (c.ikRoot) helper.setIKRoot(c.ikRoot)
  const target = new Vector3().setFromMatrixPosition(bones[c.toJoint ?? c.effector].matrixWorld).add(new Vector3(...c.offset))
  helper.setTargetWorld(target)
  helper.updateIKHold()
  helper.updateIKHold() // 홀드는 매 프레임 기준 포즈에서 다시 푼다 — 두 번 풀어도 같아야 한다
  const pose: Record<string, number[]> = {}
  for (const [name, bone] of Object.entries(bones)) pose[name] = [...bone.quaternion.toArray(), ...bone.position.toArray()]
  const reached = new Vector3().setFromMatrixPosition(bones[c.effector].matrixWorld)
  return { pose, reached: reached.toArray(), error: reached.distanceTo(target), chain: helper.getIKAncestorNames() }
}

function expectClose(actual: unknown, expected: unknown, path: string) {
  if (typeof expected === 'number') {
    expect(Math.abs((actual as number) - expected), `${path}: ${actual} ≠ ${expected}`).toBeLessThanOrEqual(TOLERANCE)
  } else if (Array.isArray(expected)) {
    expect((actual as unknown[]).length, `${path} 길이`).toBe(expected.length)
    expected.forEach((item, i) => expectClose((actual as unknown[])[i], item, `${path}[${i}]`))
  } else if (expected && typeof expected === 'object') {
    expect(Object.keys(actual as object).sort(), `${path} 키`).toEqual(Object.keys(expected).sort())
    for (const key of Object.keys(expected)) expectClose((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key], `${path}.${key}`)
  } else {
    expect(actual, path).toEqual(expected)
  }
}

/** CI 에서 굽으면 고정값이 바뀐 채 초록으로 지나간다 — 굽기는 로컬에서 하고 diff 를 리뷰해 커밋한다 */
function updating() {
  if (process.env.LOCK_UPDATE !== '1') return false
  if (process.env.CI) throw new Error('CI 에서는 LOCK_UPDATE 로 고정값을 굽지 않는다 — 로컬에서 굽고 diff 를 리뷰해 커밋한다')
  return true
}

describe('잠금: IK 풀이', () => {
  const all: Record<string, unknown> = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {}
  const write = () => {
    const keys = Object.keys(all).sort()
    writeFileSync(GOLDEN, JSON.stringify(Object.fromEntries(keys.map((k) => [k, all[k]])), null, 1) + '\n')
  }
  for (const [name, c] of Object.entries(CASES)) {
    it(name, () => {
      const value = JSON.parse(JSON.stringify(solved(c)))
      if (updating()) {
        all[name] = value
        write()
        return
      }
      expect(all[name], `고정값 없음: ${name} (LOCK_UPDATE=1 로 굽는다)`).toBeDefined()
      expectClose(value, all[name], name)
    })
  }
  // 사례를 지우면 고정값에 옛 키가 남아 diff 0줄로 지나간다 — 고정값 키가 사례 목록과 같아야 한다(굽기 때는 지운 사례 키를 걷는다)
  it('고정값 키 = 사례 목록', () => {
    if (updating()) {
      for (const key of Object.keys(all)) if (!(key in CASES)) delete all[key]
      write()
      return
    }
    expect(Object.keys(all).sort()).toEqual(Object.keys(CASES).sort())
  })
})
