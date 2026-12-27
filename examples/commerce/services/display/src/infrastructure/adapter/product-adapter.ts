import type { Redis } from 'ioredis';
import type { ProductSource } from '../../domain/model/layout.ts';
import type { Product, ReviewSummary } from '../../domain/model/page.ts';
import type { ForgetProductPort, LoadProductsPort, LoadReviewsPort } from '../../domain/port/outbound/ports.ts';
import { GetProductResultFromJSON, GetProductResultToJSON, ResponseError, type GetProductResult as CatalogProduct } from '../client/catalog/generated/index.ts';
import type { Clients } from './clients.ts';

const CACHE_SECONDS = 600;
const cacheKey = (productId: string) => `product:${productId}`;

/** catalog의 상품에 promotion의 할인가와 inventory의 판매 가능 수량을 합친다. 상품만 Redis에 두고, 바뀌면 지운다. */
export class ProductAdapter implements LoadProductsPort, ForgetProductPort {
  readonly #api: Clients;
  readonly #redis: Redis;

  constructor(api: Clients, redis: Redis) {
    this.#api = api;
    this.#redis = redis;
  }

  /** 지우지 못하면 실패시켜 이벤트를 다시 받게 한다. */
  async forget(productId: string): Promise<void> {
    await this.#redis.del(cacheKey(productId));
  }

  async load(source: ProductSource): Promise<Product[]> {
    const ids = 'productIds' in source
      ? source.productIds
      : (await this.#api.search.searchProducts({ categoryId: source.categoryId, limit: source.limit })).items.map((hit) => hit.productId);
    const found = await Promise.all(ids.map((id) => this.#catalogProduct(id)));
    return this.#complete(found.filter((p) => p !== null));
  }

  async find(productId: string): Promise<Product | null> {
    const product = await this.#catalogProduct(productId);
    return product && (await this.#complete([product]))[0];
  }

  async #catalogProduct(productId: string): Promise<CatalogProduct | null> {
    // Redis가 멈춰도 catalog에서 읽어 화면을 보낸다.
    const cached = await this.#redis.get(cacheKey(productId)).catch(() => null);
    if (cached) return GetProductResultFromJSON(JSON.parse(cached));
    try {
      const product = await this.#api.catalog.getProduct({ productId });
      await this.#redis.set(cacheKey(productId), JSON.stringify(GetProductResultToJSON(product)), 'EX', CACHE_SECONDS).catch(() => null);
      return product;
    } catch (e) {
      if (e instanceof ResponseError && e.response.status === 404) return null;
      throw e;
    }
  }

  async #complete(products: CatalogProduct[]): Promise<Product[]> {
    const sellable = products.filter((p) => p.skus.length > 0);
    if (sellable.length === 0) return [];
    const [availability, discounts] = await Promise.all([
      this.#api.inventory.getAvailability({ skuIds: sellable.flatMap((p) => p.skus.map((s) => s.skuId)) }),
      Promise.all(sellable.map((p) => this.#discount(p))),
    ]);
    const available = new Map(availability.items.map((i) => [i.skuId, i.available]));
    return sellable.map((p, i) => ({
      productId: p.productId, name: p.name, description: p.description, imageUrl: p.imageUrl,
      price: p.skus[0].price,
      discountedPrice: discounts[i] > 0 ? p.skus[0].price - discounts[i] : undefined,
      soldOut: p.skus.every((s) => (available.get(s.skuId) ?? 0) <= 0),
      skuIds: p.skus.map((s) => s.skuId),
    }));
  }

  async #discount(p: CatalogProduct): Promise<number> {
    const quote = await this.#api.promotion.quote({ quoteRequest: { lines: [{ skuId: p.skus[0].skuId, quantity: 1, unitPrice: p.skus[0].price }] } });
    return quote.discount;
  }
}

export class ReviewAdapter implements LoadReviewsPort {
  readonly #api: Clients;

  constructor(api: Clients) {
    this.#api = api;
  }

  async summary(productId: string): Promise<ReviewSummary> {
    const page = await this.#api.review.getProductReviews({ productId });
    return { averageRating: page.averageRating, reviewCount: page.reviewCount };
  }
}
