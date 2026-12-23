import { describe, expect, it } from 'vitest'
import { Bone, Object3D, Vector3 } from 'three'
import CustomSkeletonHelper from '../customSkeletonHelper'

// 발 고정을 켠 채 발가락을 끌면 그 다리는 고정에서 빠진다. 발과 발가락 사이에 본(트위스트 등)이 더 있어도 같다 (achid-web-front#2457)

function makeRig(mid: boolean) {
  const root = new Object3D()
  const bones: Record<string, Bone> = {}
  const bone = (name: string, parent: Object3D, x: number, y: number, z = 0) => {
    const b = Object.assign(new Bone(), { name })
    b.position.set(x, y, z)
    parent.add(b)
    return (bones[name] = b)
  }
  const hips = bone('Hips', root, 0, 1)
  bone('Head', bone('Spine', hips, 0, 0.1), 0, 0.5)
  for (const [side, x] of [
    ['Left', 0.1],
    ['Right', -0.1],
  ] as const) {
    const leg = bone(`${side}Leg`, bone(`${side}UpLeg`, hips, x, -0.05), 0, -0.45)
    leg.rotation.x = 0.1
    const foot = bone(`${side}Foot`, leg, 0, -0.45)
    if (mid) bone(`${side}ToeBase`, bone(`${side}FootTwist`, foot, 0, -0.025, 0.07), 0, -0.025, 0.08)
    else bone(`${side}ToeBase`, foot, 0, -0.05, 0.15)
  }
  root.updateMatrixWorld(true)
  const helper = new CustomSkeletonHelper(root, {
    body: Object.keys(bones).filter((name) => !name.endsWith('Twist')),
    hips: 'Hips',
    hingeJoints: ['LeftLeg', 'RightLeg'],
    head: 'Head',
    feet: ['LeftFoot', 'RightFoot'],
  }) as unknown as { setFootLock(on: boolean): void; captureFootLock(): void; applyFootLock(moving?: Bone): void }
  helper.setFootLock(true)
  return { bones, helper }
}

describe('CustomSkeletonHelper — 발 고정 중 발가락 끌기', () => {
  it.each([
    ['발 바로 아래에 발가락', false],
    ['발과 발가락 사이에 본이 하나 더', true],
  ])('%s — 끄는 쪽 다리는 그대로 두고, 다른 다리만 발을 제자리에 둔다', (_name, mid) => {
    const { bones, helper } = makeRig(mid)
    const at = (name: string) => bones[name].getWorldPosition(new Vector3())
    helper.captureFootLock()
    const right = at('RightFoot')
    bones.Hips.position.y -= 0.15
    bones.Hips.updateMatrixWorld(true)
    const left = at('LeftFoot')
    helper.applyFootLock(bones.LeftToeBase)
    expect(at('LeftFoot').distanceTo(left)).toBeLessThan(1e-9)
    expect(at('RightFoot').distanceTo(right)).toBeLessThan(0.002)
  })
})
