import type { Handlers } from '@commerce/gateway/kafka';
import type { RefreshProductUseCase } from '../../domain/port/inbound/display-use-case.ts';
import { topics, type readers } from '../../events/generated/topics.ts';

/** 생성된 메시지 타입을 여기서 끝내고 domain에는 값만 넘긴다. 같은 이벤트를 두 번 받아도 결과가 같아 중복을 따로 거르지 않는다. */
export const handlers = (products: RefreshProductUseCase): Handlers<typeof readers> => ({
  [topics.catalogProductChanged]: (event) => products.productChanged(event.productId),
});
