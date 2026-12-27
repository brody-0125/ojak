import { callerOf } from '@commerce/gateway';
import { ApiError, type Request } from './http.ts';

/** 고객의 토큰은 게이트웨이가 확인한다. 게이트웨이를 거치지 않은 요청은 X-Member-Id를 믿을 수 없으므로 받지 않는다. */
export function requireGateway(req: Pick<Request, 'headers'>): void {
  if (callerOf(req) !== 'auth-gateway') throw new ApiError(401, 'UNAUTHENTICATED', '게이트웨이를 거쳐 호출해야 합니다.');
}

/** 게이트웨이가 확인한 회원 ID */
export function memberId(req: Request): string {
  const id = req.headers['x-member-id'];
  if (typeof id !== 'string' || !id) throw new ApiError(401, 'UNAUTHENTICATED', '로그인이 필요합니다.');
  return id;
}
