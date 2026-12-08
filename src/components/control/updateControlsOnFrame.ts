type FrameControl = { updateOnFrame(): void }

/** 뷰어 프레임마다 컨트롤 갱신(modelViewer useFrame). 순서가 계약이다 — 애니메이션 먼저:
 *  구간 루프가 끝을 넘어 감는 프레임에서 animationControl.updateOnFrame 이 감은 시각으로 포즈를 다시 적용한다(mixer.update(0)).
 *  믹서 포즈 위에 얹는 IK 홀드·루트 편집(model)과 포즈를 따라가는 카메라는 그 뒤에 와야 감는 프레임에서도 구간 안 포즈 위에 얹힌다
 *  (c-109 2026-12-07, 순서 테스트는 파트라슈 리뷰 #1930) */
export function updateControlsOnFrame(controls: { animation?: FrameControl; model?: FrameControl; camera?: FrameControl }) {
  controls.animation?.updateOnFrame()
  controls.model?.updateOnFrame()
  controls.camera?.updateOnFrame()
}
