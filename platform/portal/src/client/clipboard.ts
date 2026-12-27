/** HTTPS가 아닌 주소에서는 클립보드를 쓸 수 없으므로, 직접 복사할 수 있게 글을 보여 준다. */
export async function copy(text: string, shown: HTMLTextAreaElement) {
  try {
    await navigator.clipboard.writeText(text);
    shown.hidden = true;
    return true;
  } catch {
    shown.value = text;
    shown.hidden = false;
    shown.focus();
    shown.select();
    return false;
  }
}
