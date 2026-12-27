/** 앱과 웹이 순서대로 그리는 화면 */
export type Page = { id: string; title: string; sections: Section[] };

export type Section =
  | { kind: 'HeroBanner'; id: string; imageUrl: string; altText: string; action?: Action }
  | { kind: 'ProductCarousel'; id: string; heading: string; products: ProductCard[] }
  | { kind: 'ProductDetail'; id: string; product: ProductCard; description: string }
  | { kind: 'ReviewSummary'; id: string; averageRating?: number; reviewCount: number };

export type ProductCard = {
  productId: string; name: string; imageUrl: string; price: number; discountedPrice?: number; soldOut: boolean; action: Action;
};

export type Action = { kind: 'Navigate'; url: string } | { kind: 'AddToCart'; skuId: string };

/** 가격, 할인가, 재고를 모두 채운 상품 */
export type Product = {
  productId: string; name: string; description: string; imageUrl: string; price: number; discountedPrice?: number; soldOut: boolean; skuIds: string[];
};
export type ReviewSummary = { averageRating?: number; reviewCount: number };

export type Platform = 'WEB' | 'IOS' | 'ANDROID';
export type Client = { platform: Platform; appVersion: string };
