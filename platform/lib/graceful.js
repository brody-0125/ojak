/**
 * 종료 신호를 받으면 새 연결을 받지 않고, 답하던 요청을 마친 뒤 끝낸다. 컨테이너의 첫 프로세스는 신호를 직접 처리하지 않으면 강제 종료될 때까지 멈추지 않는다.
 * 대화를 이어 두는 연결이 남아 있어도 graceMs가 지나면 끝낸다.
 */
export function stopOnSignal(http, { graceMs = 5000, exit = process.exit } = {}) {
  const stop = () => {
    http.close(() => exit(0));
    // 답을 마친 연결은 브라우저가 이어 두더라도 닫는다.
    setInterval(() => http.closeIdleConnections(), 50).unref();
    http.closeIdleConnections();
    setTimeout(() => exit(0), graceMs).unref();
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
}
