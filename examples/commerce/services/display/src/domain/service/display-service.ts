import { DisplayError, parseSections, visibleTo, type Layout, type SectionConfig } from '../model/layout.ts';
import type { Client, Page, Product, ProductCard, Section } from '../model/page.ts';
import type { DisplayUseCase, EditPageUseCase, PageVersion, RefreshProductUseCase } from '../port/inbound/display-use-case.ts';
import type { FailureLogPort, ForgetProductPort, LayoutRepository, LoadProductsPort, LoadReviewsPort } from '../port/outbound/ports.ts';

const PRODUCT_PAGE = 'product-detail';

export class DisplayService implements DisplayUseCase, EditPageUseCase, RefreshProductUseCase {
  readonly #layouts: LayoutRepository;
  readonly #products: LoadProductsPort & ForgetProductPort;
  readonly #reviews: LoadReviewsPort;
  readonly #failures: FailureLogPort;

  constructor(layouts: LayoutRepository, products: LoadProductsPort & ForgetProductPort, reviews: LoadReviewsPort, failures: FailureLogPort) {
    this.#layouts = layouts;
    this.#products = products;
    this.#reviews = reviews;
    this.#failures = failures;
  }

  async page(slug: string, client: Client): Promise<Page | null> {
    // 상품 상세 구성은 상품 없이 그릴 수 없다.
    if (slug === PRODUCT_PAGE) return null;
    const layout = await this.#layouts.findPublished(slug);
    return layout && this.#render(layout, client);
  }

  async productPage(productId: string, client: Client): Promise<Page | null> {
    const [layout, product] = await Promise.all([this.#layouts.findPublished(PRODUCT_PAGE), this.#products.find(productId)]);
    if (!layout || !product) return null;
    return { ...(await this.#render(layout, client, product)), id: `product:${productId}`, title: product.name };
  }

  productChanged(productId: string): Promise<void> {
    return this.#products.forget(productId);
  }

  async #render(layout: Layout, client: Client, product?: Product): Promise<Page> {
    const sections = await Promise.all(layout.sections.filter((s) => visibleTo(client, s)).map(async (config) => {
      try {
        return await this.#section(config, product);
      } catch (cause) {
        // 한 서비스가 응답하지 않아도 나머지 화면은 보낸다.
        this.#failures.sectionDropped(config.id, cause);
        return null;
      }
    }));
    return { id: `page:${layout.slug}`, title: layout.title, sections: sections.filter((s) => s !== null) };
  }

  async #section(config: SectionConfig, product?: Product): Promise<Section | null> {
    switch (config.type) {
      case 'HERO_BANNER':
        return { kind: 'HeroBanner', id: config.id, imageUrl: config.imageUrl, altText: config.altText, action: config.url ? { kind: 'Navigate', url: config.url } : undefined };
      case 'PRODUCT_CAROUSEL': {
        const products = await this.#products.load(config.source);
        return products.length === 0 ? null : { kind: 'ProductCarousel', id: config.id, heading: config.heading, products: products.map(card) };
      }
      case 'PRODUCT_DETAIL':
        return product ? { kind: 'ProductDetail', id: config.id, product: card(product), description: product.description } : null;
      case 'REVIEW_SUMMARY':
        return product ? { kind: 'ReviewSummary', id: config.id, ...(await this.#reviews.summary(product.productId)) } : null;
    }
  }

  async saveDraft(slug: string, title: string, sectionsJson: string): Promise<PageVersion> {
    if (!/^[a-z0-9-]{1,50}$/.test(slug)) throw new DisplayError('INVALID_SLUG', 'slug는 소문자, 숫자, 붙임표만 쓸 수 있습니다.');
    return { slug, version: await this.#layouts.saveDraft(slug, title, parseSections(sectionsJson)), status: 'DRAFT' };
  }

  async publish(slug: string): Promise<PageVersion> {
    const version = await this.#layouts.publishDraft(slug);
    if (version === null) throw new DisplayError('DRAFT_NOT_FOUND', '게시할 초안이 없습니다.');
    return { slug, version, status: 'PUBLISHED' };
  }
}

/** 옵션이 하나면 바로 담고, 여러 개면 상세 화면에서 고르게 한다. */
function card(p: Product): ProductCard {
  const single = p.skuIds.length === 1 && !p.soldOut;
  return {
    productId: p.productId, name: p.name, imageUrl: p.imageUrl, price: p.price, discountedPrice: p.discountedPrice, soldOut: p.soldOut,
    action: single ? { kind: 'AddToCart', skuId: p.skuIds[0] } : { kind: 'Navigate', url: `/products/${p.productId}` },
  };
}
