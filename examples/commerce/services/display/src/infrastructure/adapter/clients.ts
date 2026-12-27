import { serviceConnection } from '@commerce/gateway';
import { callPolicies as catalogPolicies } from '../client/catalog/generated/policy.ts';
import { CatalogApi, Configuration as CatalogConfig } from '../client/catalog/generated/index.ts';
import { callPolicies as inventoryPolicies } from '../client/inventory/generated/policy.ts';
import { InventoryApi, Configuration as InventoryConfig } from '../client/inventory/generated/index.ts';
import { callPolicies as promotionPolicies } from '../client/promotion/generated/policy.ts';
import { PromotionApi, Configuration as PromotionConfig } from '../client/promotion/generated/index.ts';
import { callPolicies as reviewPolicies } from '../client/review/generated/policy.ts';
import { ReviewApi, Configuration as ReviewConfig } from '../client/review/generated/index.ts';
import { callPolicies as searchPolicies } from '../client/search/generated/policy.ts';
import { SearchApi, Configuration as SearchConfig } from '../client/search/generated/index.ts';

const URLS = {
  catalog: 'http://localhost:8092/api/v1',
  search: 'http://localhost:8093/api/v1',
  promotion: 'http://localhost:8095/api/v1',
  review: 'http://localhost:8096/api/v1',
  inventory: 'http://localhost:8085/api/v1',
};

/** 이 프로젝트가 소유한 파일이다. 생성된 클라이언트에 주소를 넣고, 다시 생성해도 바뀌지 않는다. */
export function createClients(env: NodeJS.ProcessEnv) {
  const connection = serviceConnection({ urls: URLS, env });
  return {
    catalog: new CatalogApi(new CatalogConfig(connection('catalog', catalogPolicies))),
    search: new SearchApi(new SearchConfig(connection('search', searchPolicies))),
    promotion: new PromotionApi(new PromotionConfig(connection('promotion', promotionPolicies))),
    review: new ReviewApi(new ReviewConfig(connection('review', reviewPolicies))),
    inventory: new InventoryApi(new InventoryConfig(connection('inventory', inventoryPolicies))),
  };
}
export type Clients = ReturnType<typeof createClients>;
