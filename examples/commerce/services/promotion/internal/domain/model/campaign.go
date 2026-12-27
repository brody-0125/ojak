package model

import (
	"errors"
	"slices"
	"time"
)

var (
	ErrInvalidCampaign   = errors.New("쿠폰의 발행 조건이 올바르지 않습니다.")
	ErrCampaignFixed     = errors.New("이미 등록한 발행 조건은 바꿀 수 없습니다. 새 번호로 등록하세요.")
	ErrCampaignNotFound  = errors.New("등록하지 않은 발행 조건입니다.")
	ErrGroupTypeFixed    = errors.New("그룹의 종류는 바꿀 수 없습니다.")
	ErrTargetGroupAbsent = errors.New("적용 대상 그룹이 없거나 종류가 다릅니다.")
)

// Tier는 쿠폰을 적용하는 차례다. 2차 쿠폰은 1차 할인을 뺀 금액에 적용한다.
type Tier string

const (
	First  Tier = "FIRST"
	Second Tier = "SECOND"
)

type TargetType string

const (
	TargetAll          TargetType = "ALL"
	TargetProduct      TargetType = "PRODUCT"
	TargetSeller       TargetType = "SELLER"
	TargetProductGroup TargetType = "PRODUCT_GROUP"
	TargetSellerGroup  TargetType = "SELLER_GROUP"
)

type Target struct {
	Type TargetType
	ID   string // ALL이면 비어 있다.
}

// GroupType은 대상이 그룹일 때 그 그룹에 들어 있어야 하는 것의 종류다. 그룹이 아니면 비어 있다.
func (t Target) GroupType() TargetType {
	switch t.Type {
	case TargetProductGroup:
		return TargetProduct
	case TargetSellerGroup:
		return TargetSeller
	}
	return ""
}

// Group은 쿠폰 대상으로 묶은 상품이나 셀러다.
type Group struct {
	ID        string
	Type      TargetType
	Name      string
	MemberIDs []string
}

// Discount는 Rate가 0이면 정액, 아니면 정률이다. 정률의 Amount는 최대 할인 금액이다.
type Discount struct {
	Amount int64
	Rate   int32
}

func (d Discount) of(base int64) int64 {
	if d.Rate > 0 {
		return min(base*int64(d.Rate)/100, d.Amount)
	}
	return min(d.Amount, base)
}

// Campaign은 쿠폰의 발행 조건이다. 발급한 쿠폰의 할인과 정산이 달라지지 않도록 등록한 뒤에는 바꾸지 않는다.
type Campaign struct {
	ID, Name   string
	Tier       Tier
	Combinable bool // false면 같은 상품에 다른 단계의 쿠폰을 함께 적용하지 않는다.
	Discount   Discount
	MinAmount  int64
	Target     Target
	SellerRate int32 // 할인 가운데 셀러가 부담하는 비율(%). 나머지는 플랫폼이 부담한다.
	ValidDays  int32
}

func (c Campaign) Validate() error {
	valid := c.ID != "" && c.Name != "" && (c.Tier == First || c.Tier == Second) &&
		c.Discount.Amount > 0 && c.Discount.Rate >= 0 && c.Discount.Rate <= 100 &&
		c.MinAmount >= 0 && c.SellerRate >= 0 && c.SellerRate <= 100 && c.ValidDays >= 1 && c.ValidDays <= 365 &&
		slices.Contains([]TargetType{TargetAll, TargetProduct, TargetSeller, TargetProductGroup, TargetSellerGroup}, c.Target.Type) &&
		(c.Target.Type == TargetAll) == (c.Target.ID == "")
	if !valid {
		return ErrInvalidCampaign
	}
	return nil
}

// WelcomeCampaign은 가입한 회원에게 주는 쿠폰이다. 플랫폼이 할인을 모두 부담한다.
var WelcomeCampaign = Campaign{ID: "WELCOME", Name: "가입 축하 쿠폰", Tier: Second, Combinable: true, Discount: Discount{Amount: 3000}, Target: Target{Type: TargetAll}, ValidDays: 30}

type Coupon struct {
	ID, MemberID string
	Campaign     Campaign
	GroupMembers []string // 대상이 그룹일 때 지금 그룹에 든 상품이나 셀러
	ExpiresAt    time.Time
}

func (c Campaign) Issue(couponID, memberID string, at time.Time) Coupon {
	return Coupon{ID: couponID, MemberID: memberID, Campaign: c, ExpiresAt: at.Add(time.Duration(c.ValidDays) * 24 * time.Hour)}
}

func (c Coupon) covers(l Line) bool {
	switch t := c.Campaign.Target; t.Type {
	case TargetAll:
		return true
	case TargetProduct:
		return l.ProductID == t.ID
	case TargetSeller:
		return l.SellerID == t.ID
	case TargetProductGroup:
		return l.ProductID != "" && slices.Contains(c.GroupMembers, l.ProductID)
	case TargetSellerGroup:
		return l.SellerID != "" && slices.Contains(c.GroupMembers, l.SellerID)
	}
	return false
}
