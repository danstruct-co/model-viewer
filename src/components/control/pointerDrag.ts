/** 끌기 한 번 — move = 버튼을 누른 채 움직임, end = 끝(놓기면 놓은 이벤트, 다른 신호면 마지막으로 누른 채 본 포인터 — 놓기를 못 받았으니 거기가 놓은 자리) */
export type Drag = { move: (e: PointerEvent) => void; end: (last: PointerEvent) => void }

// 끝 신호 — 창의 잡는 단계에서 받는다. 캡처가 풀렸거나 쥔 요소가 사라져 신호가 다른 요소로 가도, 자리 핸들러가 전파를 막아도 받는다.
// 다음 누르기 = 놓기를 못 받은 채 다시 누름(누른 채 다른 버튼을 더 누르면 브라우저는 누르기가 아니라 이동을 준다)
const SIGNALS = ['pointerup', 'pointercancel', 'pointerdown'] as const

/**
 * 끌기 끝내기 규칙 하나 (c-146 — 대표님 "클릭했다 놓으면 제자리에 놔져야 하는데 커서에 계속 붙어 있다", 이슈 achid-web-front#1987).
 * 본체는 여기 하나다 — 뷰어 기즈모가 쓰고, 스튜디오(achid-web-front components/pages/studio/pointerDrag.ts)는 이것을 다시 내보낸다
 * (front 가 뷰어를 가져다 쓰는 쪽이라 반대로는 못 둔다. 전엔 두 저장소에 글자까지 같은 사본이 있었다 — #1989 리뷰).
 * 브라우저가 놓기를 안 주는 때가 있다 — 끄는 중 다른 창으로 포커스가 가거나, 우클릭 메뉴가 놓기를 먹거나, 터치가 취소되거나, 캡처를 쥔 요소가
 * 사라질 때. 전엔 자리마다 pointerup(몇 곳은 pointercancel 도)만 기다려 끌기 상태가 남았고, 버튼 없이 지나가기만 해도 값이 커서를 따라갔다
 * (스튜디오 실물 QA 13자리 중 11자리, 리깅 Alt 긋기는 뷰어 돌려 보기가 꺼진 채 남음).
 * 그래서 끝 신호를 모두 같은 끝내기로 보낸다: 놓기·취소·캡처 잃음·버튼 없는 이동·다음 누르기·창 포커스 잃음. 끝내기는 한 번만 돌고,
 * 리스너를 떼고, 쥔 캡처를 푼다.
 * capture = 끄는 동안 포인터를 쥘 요소(끄는 동안 사라지지 않는 것), null 이면 창 리스너만. 반환 = 끝내기 없이 떼기(끄는 중 그만둘 때·언마운트용)
 */
export function beginPointerDrag(down: PointerEvent, capture: Element | null, { move, end }: Drag): () => void {
  const id = down.pointerId
  let last = down
  // 창 포커스 잃음(blur)은 포인터 이벤트가 아니다
  const mine = (e: Event) => !('pointerId' in e) || (e as PointerEvent).pointerId === id
  const detach = () => {
    window.removeEventListener('pointermove', onMove, true)
    SIGNALS.forEach((s) => window.removeEventListener(s, finish, true))
    // 창 자신의 blur 만 — 잡는 단계로 달면 요소 blur(누르기로 포커스가 옮겨 가는 것)까지 받아 끌기가 바로 끝난다
    window.removeEventListener('blur', finish)
    capture?.removeEventListener('lostpointercapture', finish)
    if (capture?.hasPointerCapture(id)) capture.releasePointerCapture(id)
  }
  function finish(e: Event) {
    if (!mine(e)) return
    detach()
    end(e.type === 'pointerup' ? (e as PointerEvent) : last)
  }
  function onMove(e: PointerEvent) {
    if (!mine(e)) return
    if (e.buttons === 0) return finish(e)
    last = e
    move(e)
  }
  capture?.setPointerCapture(id)
  window.addEventListener('pointermove', onMove, true)
  SIGNALS.forEach((s) => window.addEventListener(s, finish, true))
  window.addEventListener('blur', finish)
  capture?.addEventListener('lostpointercapture', finish)
  return detach
}
