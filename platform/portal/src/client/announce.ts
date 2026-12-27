// 화면 읽기 프로그램에 결과를 알린다. 글자를 입력할 때마다 읽으면 입력을 방해하므로 멈춘 뒤에 한 번만 알린다.
const PAUSE = 700;
const waiting = new WeakMap<Element, number>();

export function announce(status: Element, text: string) {
  clearTimeout(waiting.get(status));
  waiting.set(
    status,
    window.setTimeout(() => {
      status.textContent = text;
    }, PAUSE),
  );
}
