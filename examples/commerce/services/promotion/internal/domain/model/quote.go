package model

import "errors"

// ErrNotCombinable은 한 상품에 1차 쿠폰을 두 장 쓰거나 한 주문에 2차 쿠폰을 두 장 쓸 때의 오류다.
var ErrNotCombinable = errors.New("함께 쓸 수 없는 쿠폰입니다. 1차 쿠폰은 상품마다 한 장, 2차 쿠폰은 주문마다 한 장까지 쓸 수 있습니다.")

const (
	shippingFee      = 3000
	freeShippingFrom = 30000
)

type Line struct {
	SkuID, ProductID string
	SellerID         string // 직매입 상품이면 비어 있다.
	Quantity         int32
	UnitPrice        int64
}

func (l Line) amount() int64 { return int64(l.Quantity) * l.UnitPrice }

// LineDiscount의 Seller는 Total 가운데 셀러가 부담하는 금액이다.
type LineDiscount struct {
	SkuID         string
	Total, Seller int64
}

type CouponResult string

const (
	Applied       CouponResult = "APPLIED"
	NotApplicable CouponResult = "NOT_APPLICABLE" // 적용할 상품이 없거나 최소 금액에 못 미쳤다.
	Unavailable   CouponResult = "UNAVAILABLE"    // 이미 썼거나 기한이 지났다.
)

type CouponQuote struct {
	CouponID string
	Result   CouponResult
	Discount int64
}

type Quote struct {
	Items, Discount, ShippingFee int64
	Lines                        []LineDiscount // 계산을 요청한 상품과 순서가 같다.
	Coupons                      []CouponQuote
}

// NewQuote는 1차 쿠폰을 모두 적용한 뒤, 남은 금액에 2차 쿠폰을 적용한다. 쿠폰을 적은 순서는 결과에 영향을 주지 않는다.
// 할인은 상품 금액을 넘지 않는다. 배송비는 할인 전 상품 금액으로 정한다.
func NewQuote(lines []Line, coupons []Coupon) (Quote, error) {
	q := Quote{Lines: make([]LineDiscount, len(lines)), Coupons: []CouponQuote{}}
	first := make([]*Campaign, len(lines)) // 상품에 적용한 1차 쿠폰
	for i, l := range lines {
		q.Lines[i].SkuID = l.SkuID
		q.Items += l.amount()
	}
	if len(lines) > 0 && q.Items < freeShippingFrom {
		q.ShippingFee = shippingFee
	}
	seconds := 0
	for _, tier := range []Tier{First, Second} {
		for _, c := range coupons {
			if c.Campaign.Tier != tier {
				continue
			}
			if tier == Second {
				if seconds++; seconds > 1 {
					return Quote{}, ErrNotCombinable
				}
			}
			covered := q.covered(lines, first, c)
			amount := q.discountFor(lines, covered, c.Campaign)
			if tier == First && amount > 0 {
				for _, i := range covered {
					if first[i] != nil {
						return Quote{}, ErrNotCombinable
					}
					first[i] = &c.Campaign
				}
			}
			result := NotApplicable
			if amount > 0 {
				result = Applied
				q.spread(lines, covered, c.Campaign.SellerRate, amount)
			}
			q.Coupons = append(q.Coupons, CouponQuote{c.ID, result, amount})
		}
	}
	return q, nil
}

// covered는 쿠폰을 적용할 상품을 고른다. 2차 쿠폰은 함께 쓸 수 없는 1차 쿠폰을 적용한 상품을 뺀다.
func (q *Quote) covered(lines []Line, first []*Campaign, c Coupon) []int {
	var found []int
	for i, l := range lines {
		exclusive := c.Campaign.Tier == Second && first[i] != nil && !(first[i].Combinable && c.Campaign.Combinable)
		if c.covers(l) && !exclusive {
			found = append(found, i)
		}
	}
	return found
}

// discountFor는 1차면 판매 금액, 2차면 1차 할인을 뺀 금액으로 할인을 계산한다.
func (q *Quote) discountFor(lines []Line, covered []int, c Campaign) int64 {
	var base int64
	for _, i := range covered {
		base += lines[i].amount()
		if c.Tier == Second {
			base -= q.Lines[i].Total
		}
	}
	if base == 0 || base < c.MinAmount {
		return 0
	}
	return c.Discount.of(base)
}

// spread는 할인을 금액의 비율로 상품에 나눈다. 원 미만의 차이가 생기지 않도록 누적 금액으로 나눈다.
func (q *Quote) spread(lines []Line, covered []int, sellerRate int32, discount int64) {
	var base, passed, given int64
	for _, i := range covered {
		base += lines[i].amount() - q.Lines[i].Total
	}
	for _, i := range covered {
		passed += lines[i].amount() - q.Lines[i].Total
		share := discount*passed/base - given
		given += share
		q.Lines[i].Total += share
		if lines[i].SellerID != "" {
			q.Lines[i].Seller += share * int64(sellerRate) / 100
		}
	}
	q.Discount += discount
}
