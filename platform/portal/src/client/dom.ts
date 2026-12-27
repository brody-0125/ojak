// 브라우저에서 요소를 만들고 찾는다.
/** 요소를 만든다. 다른 팀이 쓴 글이 태그가 되지 않게 글자는 언제나 텍스트로 넣는다. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | undefined> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) if (value !== undefined) made.setAttribute(name, value);
  made.append(...children.filter((c): c is Node | string => Boolean(c)));
  return made;
}
export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  props: Record<string, string | number | undefined> = {},
  ...children: (Node | string | null | undefined | false)[]
): SVGElementTagNameMap[K] {
  const made = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(props)) if (value !== undefined) made.setAttribute(name, String(value));
  made.append(...children.filter((c): c is Node | string => Boolean(c)));
  return made;
}
/** 화면에 반드시 있는 요소. 없으면 화면과 스크립트가 어긋난 것이므로 바로 멈춘다. */
export function need<E extends Element = HTMLElement>(selector: string, root: ParentNode = document): E {
  const found = root.querySelector<E>(selector);
  if (!found) throw new Error(`${selector} is not on this page`);
  return found;
}

/** 처리하는 동안 버튼을 다시 누르지 못하게 한다. disabled로 막으면 누른 버튼이 초점을 잃는다. */
export const isBusy = (button: Element) => button.getAttribute('aria-disabled') === 'true';
export function busy(button: Element, now: boolean) {
  if (now) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
}
