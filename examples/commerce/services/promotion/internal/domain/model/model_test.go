package model

import (
	"errors"
	"reflect"
	"testing"
	"time"
)

var (
	own    = Line{SkuID: "own", ProductID: "P1", Quantity: 1, UnitPrice: 10000}
	seller = Line{SkuID: "s1", ProductID: "P2", SellerID: "S1", Quantity: 2, UnitPrice: 10000}
	other  = Line{SkuID: "s2", ProductID: "P3", SellerID: "S2", Quantity: 1, UnitPrice: 10000}
)

func issued(tier Tier, target Target, d Discount, change ...func(*Coupon)) Coupon {
	c := Coupon{ID: string(tier) + string(target.Type) + target.ID, Campaign: Campaign{Tier: tier, Combinable: true, Target: target, Discount: d}}
	for _, f := range change {
		f(&c)
	}
	return c
}

func TestQuote(t *testing.T) {
	all := Target{Type: TargetAll}
	exclusive := func(c *Coupon) { c.Campaign.Combinable = false }
	share := func(rate int32) func(*Coupon) { return func(c *Coupon) { c.Campaign.SellerRate = rate } }
	minimum := func(won int64) func(*Coupon) { return func(c *Coupon) { c.Campaign.MinAmount = won } }
	members := func(ids ...string) func(*Coupon) { return func(c *Coupon) { c.GroupMembers = ids } }
	won := func(amount int64) Discount { return Discount{Amount: amount} }
	bySeller := Target{TargetSeller, "S1"}

	for name, c := range map[string]struct {
		lines             []Line
		coupons           []Coupon
		totals, sellers   []int64
		discount, shipped int64
	}{
		"쿠폰 없음":              {[]Line{own}, nil, []int64{0}, []int64{0}, 0, 3000},
		"3만 원부터 무료 배송":       {[]Line{own, seller}, []Coupon{issued(Second, all, won(3000))}, []int64{1000, 2000}, []int64{0, 0}, 3000, 0},
		"상품 금액까지만 할인":        {[]Line{own}, []Coupon{issued(Second, all, won(99999))}, []int64{10000}, []int64{0}, 10000, 3000},
		"나누어떨어지지 않아도 합은 같음":  {[]Line{own, own, own}, []Coupon{issued(Second, all, won(1000))}, []int64{333, 333, 334}, []int64{0, 0, 0}, 1000, 0},
		"정률의 최대 금액":          {[]Line{seller}, []Coupon{issued(First, bySeller, Discount{1500, 10})}, []int64{1500}, []int64{0}, 1500, 3000},
		"상품 대상":              {[]Line{own, seller}, []Coupon{issued(First, Target{TargetProduct, "P2"}, Discount{5000, 10})}, []int64{0, 2000}, []int64{0, 0}, 2000, 0},
		"상품 그룹 대상":           {[]Line{own, seller, other}, []Coupon{issued(First, Target{TargetProductGroup, "G"}, won(2000), members("P1", "P3"))}, []int64{1000, 0, 1000}, []int64{0, 0, 0}, 2000, 0},
		"셀러 그룹 대상":           {[]Line{own, seller, other}, []Coupon{issued(First, Target{TargetSellerGroup, "G"}, won(3000), members("S1", "S2"))}, []int64{0, 2000, 1000}, []int64{0, 0, 0}, 3000, 0},
		"대상 밖":               {[]Line{own}, []Coupon{issued(First, bySeller, won(1000))}, []int64{0}, []int64{0}, 0, 3000},
		"최소 금액은 대상 상품만으로 계산": {[]Line{own, seller}, []Coupon{issued(First, bySeller, won(1000), minimum(20001))}, []int64{0, 0}, []int64{0, 0}, 0, 0},
		// 1차 2,000원을 뺀 28,000원의 10%인 2,800원을 1만 원과 1만 8천 원에 나눈다. 셀러는 1차의 절반과 2차의 30%를 부담한다.
		"1차 다음에 2차":                      {[]Line{own, seller}, []Coupon{issued(Second, all, Discount{9999, 10}, share(30)), issued(First, bySeller, won(2000), share(50))}, []int64{1000, 3800}, []int64{0, 1540}, 4800, 0},
		"직매입은 플랫폼이 모두 부담":                {[]Line{own}, []Coupon{issued(Second, all, won(1000), share(100))}, []int64{1000}, []int64{0}, 1000, 3000},
		"함께 쓸 수 없는 1차가 있으면 그 상품은 2차에서 뺌": {[]Line{own, seller}, []Coupon{issued(First, bySeller, won(2000), exclusive), issued(Second, all, won(3000))}, []int64{3000, 2000}, []int64{0, 0}, 5000, 0},
		"대상이 다른 1차는 여러 장":                {[]Line{seller, other}, []Coupon{issued(First, bySeller, won(100)), issued(First, Target{TargetSeller, "S2"}, won(200))}, []int64{100, 200}, []int64{0, 0}, 300, 0},
	} {
		got, err := NewQuote(c.lines, c.coupons)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		totals, sellers := []int64{}, []int64{}
		for _, l := range got.Lines {
			totals, sellers = append(totals, l.Total), append(sellers, l.Seller)
		}
		if !reflect.DeepEqual(totals, c.totals) || !reflect.DeepEqual(sellers, c.sellers) || got.Discount != c.discount || got.ShippingFee != c.shipped {
			t.Errorf("%s: %+v", name, got)
		}
	}
	for name, coupons := range map[string][]Coupon{
		"같은 상품에 1차 두 장": {issued(First, all, won(1)), issued(First, bySeller, won(1))},
		"2차 두 장":        {issued(Second, all, won(1)), issued(Second, bySeller, won(1))},
	} {
		if _, err := NewQuote([]Line{own, seller}, coupons); !errors.Is(err, ErrNotCombinable) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestCampaignValidate(t *testing.T) {
	if err := WelcomeCampaign.Validate(); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*Campaign){
		"모르는 단계":     func(c *Campaign) { c.Tier = "THIRD" },
		"할인 없음":      func(c *Campaign) { c.Discount.Amount = 0 },
		"100% 넘는 할인": func(c *Campaign) { c.Discount.Rate = 101 },
		"100% 넘는 분담": func(c *Campaign) { c.SellerRate = 101 },
		"대상 번호 없음":   func(c *Campaign) { c.Target.Type = TargetSeller },
		"필요 없는 번호":   func(c *Campaign) { c.Target.ID = "S1" },
	} {
		c := WelcomeCampaign
		change(&c)
		if !errors.Is(c.Validate(), ErrInvalidCampaign) {
			t.Errorf("%s: 거절해야 한다", name)
		}
	}
}

func TestHold(t *testing.T) {
	now := time.Now()
	h := Hold{Status: Held, ExpiresAt: now.Add(time.Minute)}
	if !h.Active(now) || h.Active(now.Add(time.Minute)) {
		t.Error("예약은 기한 전까지만 유효해야 한다")
	}
	if h.Confirm().Status != Used {
		t.Error("확정하면 사용으로 바뀌어야 한다")
	}
	if h.Cancel().Confirm().Status != Cancelled {
		t.Error("취소된 예약은 뒤늦은 확정으로 바뀌지 않아야 한다")
	}
}
