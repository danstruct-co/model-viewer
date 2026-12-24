import { describe, expect, it } from 'vitest'
import {
  Bone,
  BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  Mesh,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  Skeleton,
  SkinnedMesh,
  Vector2,
  Vector3,
} from 'three'
import CustomSkeletonHelper from '../customSkeletonHelper'
import MoveGizmo from '../moveGizmo'

// GLTFLoader 는 스킨에 묶인 노드만 Bone 으로 만든다. 본매칭의 엉덩이가 그 위의 묶음 노드인 캐릭터(Rigify, 바이패드)도
// 엉덩이가 본인 캐릭터와 똑같이 잡히고 움직인다 (achid-web-front#2459)

type Shape = {
  /** 엉덩이 위의 노드 (위 → 아래) */
  above?: string[]
  /** 엉덩이와 척추·다리 사이에 스킨에 묶인 본이 하나 더 (바이패드의 Pelvis) */
  pelvis?: boolean
}
const SHAPES: [string, Shape][] = [
  ['맨 위 노드', {}],
  ['묶음 노드 아래', { above: ['Armature'] }],
  ['두 묶음 노드 아래', { above: ['Character', 'Armature'] }],
  ['맨 위 노드이고 자식 본이 하나', { pelvis: true }],
  ['묶음 노드 아래이고 자식 본이 하나', { above: ['Root'], pelvis: true }],
]

/** hipsIsBone = 엉덩이도 스킨에 묶였다. 옷 메시는 엉덩이 노드의 자식이다 */
function makeRig(hipsIsBone: boolean, { above = [], pelvis }: Shape) {
  const root = Object.assign(new Group(), { name: 'Scene' })
  const nodes: Record<string, Object3D> = {}
  const add = (name: string, parent: Object3D, x: number, y: number, isBone = true) => {
    const node = Object.assign(isBone ? new Bone() : new Object3D(), { name })
    node.position.set(x, y, 0)
    parent.add(node)
    return (nodes[name] = node)
  }
  const top = above.reduce<Object3D>((parent, name) => add(name, parent, 0, 0, false), root)
  const hips = add('main_rig', top, 0, 1, hipsIsBone)
  const body = pelvis ? add('Pelvis', hips, 0, 0.02) : hips
  add('Head', add('Spine', body, 0, 0.1), 0, 0.5)
  for (const [side, x] of [
    ['Left', 0.1],
    ['Right', -0.1],
  ] as const) {
    const leg = add(`${side}Leg`, add(`${side}UpLeg`, body, x, -0.05), 0, -0.45)
    leg.rotation.x = 0.1
    add(`${side}Foot`, leg, 0, -0.45)
  }
  const skin = new SkinnedMesh(new BufferGeometry())
  skin.name = 'body'
  hips.add(skin)
  root.updateMatrixWorld(true)
  skin.bind(new Skeleton(Object.values(nodes).filter((node): node is Bone => (node as Bone).isBone)))
  return { root, nodes }
}
const JOINTS = ['main rig', 'Spine', 'Head', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']
const FILTER = { body: JOINTS, hips: 'main rig', hingeJoints: ['LeftLeg', 'RightLeg'], head: 'Head', feet: ['LeftFoot', 'RightFoot'] }

type Internals = {
  boneMesh?: InstancedMesh
  jointMesh?: InstancedMesh
  jointBones?: Bone[]
  lockedJointSet: Set<Object3D>
  capturePose(): Float64Array
}
function open(hipsIsBone: boolean, shape: Shape) {
  const rig = makeRig(hipsIsBone, shape)
  const helper = new CustomSkeletonHelper(rig.root, FILTER)
  rig.root.add(helper)
  return { ...rig, helper, inside: helper as unknown as Internals }
}
type Opened = ReturnType<typeof open>
const at = ({ nodes }: Opened) =>
  Object.fromEntries(Object.entries(nodes).map(([name, node]) => [name, node.getWorldPosition(new Vector3()).toArray()]))

/** 보이는 것 — 관절 구의 색·크기와 그려진 뼈 */
function shown({ root, inside }: Opened) {
  root.updateMatrixWorld(true)
  const { jointMesh, jointBones, boneMesh } = inside
  const color = new Color()
  return {
    joints: jointBones?.map((bone, i) => {
      jointMesh!.getColorAt(i, color)
      return [bone.name, color.getHexString()]
    }),
    jointAt: Array.from(jointMesh?.instanceMatrix.array ?? []),
    bones: Array.from(boneMesh?.instanceMatrix.array ?? []),
  }
}
/** 화면 가운데(엉덩이)의 이동 기즈모를 잡아 오른쪽 아래로 끈다 */
function drag({ root, helper, nodes }: Opened) {
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.position.set(0, nodes.main_rig.getWorldPosition(new Vector3()).y, 3)
  camera.updateMatrixWorld(true)
  root.updateMatrixWorld(true)
  const ray = (x: number, y: number) => {
    const raycaster = new Raycaster()
    raycaster.setFromCamera(new Vector2(x, y), camera)
    return raycaster
  }
  const viewport = new Vector2(800, 800)
  const started = helper.beginGizmoDrag('view', ray(0, 0), new Vector2(), viewport)
  helper.dragGizmo(ray(0.05, -0.1), new Vector2(0.05, -0.1))
  helper.endGizmoDrag()
  helper.updateIKHold()
  root.updateMatrixWorld(true)
  return started
}

describe.each(SHAPES)('CustomSkeletonHelper — 엉덩이가 스킨에 안 묶인 노드 (%s)', (_name, shape) => {
  const both = (): [Opened, Opened] => [open(false, shape), open(true, shape)]

  it('엉덩이와 원점을 엉덩이가 본인 뼈대와 같게 찾는다', () => {
    const [got, want] = both().map(({ helper }) => ({
      hips: helper.getHipsNode()?.name,
      root: helper.getRootNode()?.name,
      transform: helper.getRootTransform(),
      locked: helper.getLockedJointNames(),
    }))
    expect(got.hips).toBe('main_rig')
    expect(got.transform).not.toBeNull()
    expect(got).toEqual(want)
  })

  it('관절 구와 뼈가 엉덩이까지 같은 자리에 같은 색으로 보인다', () => {
    const [got, want] = both().map(shown)
    expect(got.joints!.map(([name]) => name)).toContain('main_rig')
    expect(got).toEqual(want)
  })

  it.each([false, true])('엉덩이를 골라 끌면 온몸이 같은 만큼 간다 (발 고정 %s)', (footLock) => {
    const opened = both()
    const before = at(opened[0])
    for (const o of opened) {
      o.helper.setFootLock(footLock)
      o.helper.setHighlightBone('main rig')
      expect(drag(o)).toBe(true)
    }
    const [got, want] = opened.map(at)
    expect(new Vector3(...got.Head).distanceTo(new Vector3(...before.Head))).toBeGreaterThan(0.01)
    expect(got).toEqual(want)
    expect(opened[0].inside.capturePose()).toEqual(opened[1].inside.capturePose())
  })

  it('전체 편집의 "캐릭터"를 끌어도 같다', () => {
    const opened = both()
    for (const { helper, root } of opened) {
      helper.setPositionTarget('character')
      helper.setRootEditing(true)
      root.updateMatrixWorld(true)
      expect(helper.children.filter((c) => c.visible && !(c instanceof MoveGizmo)).length).toBeGreaterThan(0) // 분홍 표시
    }
    opened.forEach((o) => expect(drag(o)).toBe(true))
    const [got, want] = opened.map(at)
    expect(got.main_rig).not.toEqual([0, 1, 0])
    expect(got).toEqual(want)
  })
})

describe('CustomSkeletonHelper — 엉덩이 이름이 겹칠 때 (#2459)', () => {
  it('같은 이름의 묶음 노드가 먼저 있어도 본을 고르고, 묶음은 그대로 둔다', () => {
    const { root } = makeRig(true, {})
    const twin = Object.assign(new Object3D(), { name: 'main_rig' })
    twin.add(new Object3D())
    root.children.unshift(twin)
    twin.parent = root
    const helper = new CustomSkeletonHelper(root, FILTER)
    expect(helper.getHipsNode()).not.toBe(twin)
    expect(helper.getHipsNode()?.children.some((c) => c.name === 'Spine')).toBe(true)
    expect((twin as unknown as Bone).isBone).toBeUndefined()
  })

  // 스킨에 묶여 이미 본이지만 자식 본이 하나라 묶음으로 걸러진 것 / 스킨에는 안 묶였고 본들 사이에 있어 본이 될 것
  it.each<[string, boolean, Shape]>([
    ['스킨에 묶인 본', true, { pelvis: true }],
    ['본들 위의 노드', false, { above: ['Armature'] }],
  ])('이미 본으로 볼 것이 있으면 먼저 나온 같은 이름을 본으로 만들지 않는다 — %s', (_case, hipsIsBone, shape) => {
    const { root } = makeRig(hipsIsBone, shape)
    const twin = Object.assign(new Object3D(), { name: 'main_rig' })
    root.children.unshift(twin)
    twin.parent = root
    new CustomSkeletonHelper(root, FILTER)
    expect((twin as unknown as Bone).isBone).toBeUndefined()
  })

  it('같은 이름이 메시뿐이면 엉덩이로 보지 않는다', () => {
    const { root, nodes } = makeRig(false, {})
    nodes.main_rig.name = 'other'
    root.add(Object.assign(new Mesh(new BufferGeometry()), { name: 'main_rig' }))
    expect(new CustomSkeletonHelper(root, FILTER).getHipsNode()).toBeUndefined()
  })
})

describe.each(SHAPES)('CustomSkeletonHelper — 엉덩이를 못 잡던 때 저장한 포즈 (%s)', (_name, shape) => {
  /** 그때의 뷰어 — 관절 목록에 엉덩이가 없다 */
  function openOld() {
    const rig = makeRig(false, shape)
    const helper = new CustomSkeletonHelper(rig.root, { ...FILTER, body: JOINTS.slice(1), hips: undefined })
    rig.root.add(helper)
    return { ...rig, helper, inside: helper as unknown as Internals }
  }

  it('저장한 자세가 그대로 걸리고 엉덩이는 지금 자리에 있다', () => {
    const old = openOld()
    old.nodes.Spine.rotation.z = 0.7
    old.nodes.RightLeg.rotation.x = 1.1
    old.root.updateMatrixWorld(true)
    const saved = old.inside.capturePose()
    const now = open(false, shape)
    expect(saved.length).toBe(now.inside.capturePose().length - 7)
    now.helper.holdIKPose(now.helper.fillPoseHips(saved))
    now.root.updateMatrixWorld(true)
    const [got, want] = [at(now), at(old)]
    for (const name of Object.keys(want)) expect(new Vector3(...got[name]).distanceTo(new Vector3(...want[name]))).toBeLessThan(1e-9)
  })

  it('지금 배열과 같은 포즈나 길이가 다른 포즈는 그대로 돌려준다', () => {
    const { helper, inside } = open(false, shape)
    for (const pose of [inside.capturePose(), new Float64Array(8)]) expect(helper.fillPoseHips(pose)).toBe(pose)
  })
})
