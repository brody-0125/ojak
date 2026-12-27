import type { Layout, ProductSource, SectionConfig } from '../../model/layout.ts';
import type { Product, ReviewSummary } from '../../model/page.ts';

export interface LayoutRepository {
  findPublished(slug: string): Promise<Layout | null>;
  /** 초안은 화면마다 하나다. 이미 있으면 덮어쓴다. 저장한 버전 번호를 돌려준다. */
  saveDraft(slug: string, title: string, sections: SectionConfig[]): Promise<number>;
  /** 초안이 없으면 null */
  publishDraft(slug: string): Promise<number | null>;
}

export interface LoadProductsPort {
  load(source: ProductSource): Promise<Product[]>;
  find(productId: string): Promise<Product | null>;
}

export interface ForgetProductPort {
  forget(productId: string): Promise<void>;
}

export interface LoadReviewsPort {
  summary(productId: string): Promise<ReviewSummary>;
}

export interface FailureLogPort {
  sectionDropped(sectionId: string, cause: unknown): void;
}
