import type { Client, Page } from '../../model/page.ts';

export interface DisplayUseCase {
  page(slug: string, client: Client): Promise<Page | null>;
  productPage(productId: string, client: Client): Promise<Page | null>;
}

/** 상품이 바뀌었을 때 옛 정보를 버린다. */
export interface RefreshProductUseCase {
  productChanged(productId: string): Promise<void>;
}

export type PageVersion = { slug: string; version: number; status: 'DRAFT' | 'PUBLISHED' };

/** 백오피스 전용 */
export interface EditPageUseCase {
  saveDraft(slug: string, title: string, sectionsJson: string): Promise<PageVersion>;
  publish(slug: string): Promise<PageVersion>;
}
