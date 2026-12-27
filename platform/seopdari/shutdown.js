/**
 * 종료 신호를 받으면 새 연결을 받지 않고, 답하던 요청과 돌고 있는 계약 시험을 마친 뒤 끝낸다.
 * graceMs는 Kubernetes가 강제로 끝내기까지의 30초보다 짧게 둔다.
 */
export function stopOnSignal(server, { graceMs = 25_000, exit = process.exit } = {}) {
  const stop = () => {
    let closed = false;
    server.close(() => { closed = true; });
    setInterval(() => {
      // 답을 마친 연결은 브라우저가 이어 두더라도 닫는다.
      server.closeIdleConnections();
      if (closed && !server.busy?.()) exit(0);
    }, 50);
    setTimeout(() => exit(0), graceMs);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
}
