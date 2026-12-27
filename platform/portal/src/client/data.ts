/** 포털의 데이터 파일을 받는다. 페이지를 열어 둔 사이에 로그인이 끝났으면 back을 새로 열어 다시 로그인하게 한다. */
export async function getJson<T>(path: string, back = location.href): Promise<T> {
  const response = await fetch(path);
  if (response.status === 401) {
    if (back === location.href) location.reload();
    else location.assign(back);
    return new Promise(() => undefined);
  }
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}
