// 폼에서 고른 조건과 주소의 ? 뒤를 맞춘다.
/** 고른 조건을 주소에 남겨 다른 사람에게 그대로 보낼 수 있게 한다. */
export function keep(form: HTMLFormElement, defaults: Record<string, string> = {}, step = false) {
  const query = new URLSearchParams(
    [...new FormData(form)].filter(([k, v]) => v && defaults[k] !== v) as [string, string][],
  );
  const to = query.size ? `?${query}` : location.pathname;
  // 고른 것이 바뀌면 브라우저의 뒤로 가기로 되돌아올 수 있게 기록을 하나 더한다.
  if (step && to !== (location.search || location.pathname)) history.pushState(null, '', to);
  else history.replaceState(null, '', to);
}
export function restore(form: HTMLFormElement, search = location.search) {
  for (const [name, value] of new URLSearchParams(search)) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement && field.type === 'checkbox') field.checked = field.value === value;
    else if (field instanceof HTMLInputElement) field.value = value;
    // 주소에 없는 값이 적혀 있으면 기본값을 그대로 둔다.
    else if (field instanceof HTMLSelectElement && [...field.options].some((o) => o.value === value))
      field.value = value;
  }
}
