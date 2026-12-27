/** 서로 의존하지 않는 조회를 8개씩 함께 한다. 결과는 items의 순서대로다. */
export async function eachLimited(items, work, limit = 8) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i]); }
  }));
  return results;
}
