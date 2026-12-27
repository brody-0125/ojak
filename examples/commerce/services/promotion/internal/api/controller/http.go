package controller

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"commerce/promotion/internal/domain/model"
	"commerce/promotion/internal/domain/port/inbound"
)

type couponResponse struct {
	CouponID     string         `json:"couponId"`
	Name         string         `json:"name"`
	Discount     int64          `json:"discount"`
	DiscountRate int32          `json:"discountRate,omitempty"`
	ExpiresAt    time.Time      `json:"expiresAt"`
	Tier         model.Tier     `json:"tier"`
	Combinable   bool           `json:"combinable"`
	MinAmount    int64          `json:"minAmount"`
	Target       targetResponse `json:"target"`
}

type targetResponse struct {
	Type model.TargetType `json:"type"`
	ID   string           `json:"id,omitempty"`
}

// 비용 분담률은 고객 화면까지 전달되므로 넣지 않는다.
func couponOf(c model.Coupon) couponResponse {
	p := c.Campaign
	return couponResponse{c.ID, p.Name, p.Discount.Amount, p.Discount.Rate, c.ExpiresAt, p.Tier, p.Combinable, p.MinAmount, targetResponse(p.Target)}
}

type couponsResponse struct {
	Items []couponResponse `json:"items"`
}

type lineRequest struct {
	SkuID     string `json:"skuId"`
	ProductID string `json:"productId"`
	SellerID  string `json:"sellerId"`
	Quantity  int32  `json:"quantity"`
	UnitPrice int64  `json:"unitPrice"`
}

type quoteRequest struct {
	Lines     []lineRequest `json:"lines"`
	CouponID  string        `json:"couponId"`
	CouponIDs []string      `json:"couponIds"`
}

type lineResponse struct {
	SkuID    string `json:"skuId"`
	Discount int64  `json:"discount"`
}

type couponResult struct {
	CouponID string             `json:"couponId"`
	Result   model.CouponResult `json:"result"`
	Discount int64              `json:"discount"`
}

type quoteResponse struct {
	Items       int64          `json:"items"`
	Discount    int64          `json:"discount"`
	ShippingFee int64          `json:"shippingFee"`
	Lines       []lineResponse `json:"lines"`
	Coupons     []couponResult `json:"coupons"`
}

type holdRequest struct {
	OrderID   string        `json:"orderId"`
	MemberID  string        `json:"memberId"`
	CouponID  string        `json:"couponId"`
	CouponIDs []string      `json:"couponIds"`
	Lines     []lineRequest `json:"lines"`
}

type heldLineResponse struct {
	SkuID          string `json:"skuId"`
	Discount       int64  `json:"discount"`
	SellerDiscount int64  `json:"sellerDiscount"`
}

type holdResponse struct {
	HoldID    string             `json:"holdId"`
	ExpiresAt time.Time          `json:"expiresAt"`
	Lines     []heldLineResponse `json:"lines,omitempty"`
}

const (
	maxCoupons = 10
	maxTotal   = 1_000_000_000 // 할인을 나눌 때 두 금액을 곱해도 int64를 넘지 않는 값
)

// linesOf는 잘못된 상품이 있으면 false를 돌려준다.
func linesOf(requests []lineRequest) ([]model.Line, bool) {
	lines := make([]model.Line, 0, len(requests))
	var total int64
	for _, l := range requests {
		if l.SkuID == "" || l.Quantity < 1 || l.UnitPrice < 0 || l.UnitPrice > maxTotal {
			return nil, false
		}
		if total += int64(l.Quantity) * l.UnitPrice; total > maxTotal {
			return nil, false
		}
		lines = append(lines, model.Line{SkuID: l.SkuID, ProductID: l.ProductID, SellerID: l.SellerID, Quantity: l.Quantity, UnitPrice: l.UnitPrice})
	}
	return lines, true
}

// couponsOf는 이전 필드 couponId와 couponIds를 합치고 번호 순서로 정렬한다. 너무 많거나 빈 번호가 있으면 false를 돌려준다.
func couponsOf(one string, many []string) ([]string, bool) {
	ids := slices.Clone(many)
	if one != "" {
		ids = append(ids, one)
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	return ids, len(ids) <= maxCoupons && !slices.Contains(ids, "")
}

const invalidLines = "상품마다 skuId, 1 이상의 quantity, 0 이상의 unitPrice가 필요하고 합계는 10억 원까지입니다."
const invalidCoupons = "couponIds에는 쿠폰 번호를 10개까지 적을 수 있습니다."

func Router(s inbound.PromotionUseCase, campaigns inbound.CampaignUseCase) http.Handler {
	mux := http.NewServeMux()
	campaignRoutes(mux, campaigns)
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("GET /api/v1/coupons", func(w http.ResponseWriter, r *http.Request) {
		member := allowMember(w, r)
		if member == "" {
			return
		}
		found, err := s.Coupons(r.Context(), member)
		if err != nil {
			fail(w, r, err)
			return
		}
		res := couponsResponse{Items: []couponResponse{}}
		for _, c := range found {
			res.Items = append(res.Items, couponOf(c))
		}
		write(w, http.StatusOK, "application/json", res)
	})
	mux.HandleFunc("POST /api/v1/quotes", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "") {
			return
		}
		var req quoteRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "JSON 형식이 아닙니다.")
			return
		}
		lines, valid := linesOf(req.Lines)
		if !valid {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", invalidLines)
			return
		}
		coupons, valid := couponsOf(req.CouponID, req.CouponIDs)
		if !valid {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", invalidCoupons)
			return
		}
		quote, err := s.Quote(r.Context(), lines, coupons)
		if err != nil {
			fail(w, r, err)
			return
		}
		res := quoteResponse{Items: quote.Items, Discount: quote.Discount, ShippingFee: quote.ShippingFee, Lines: []lineResponse{}, Coupons: []couponResult{}}
		for _, l := range quote.Lines {
			res.Lines = append(res.Lines, lineResponse{l.SkuID, l.Total})
		}
		for _, c := range quote.Coupons {
			res.Coupons = append(res.Coupons, couponResult(c))
		}
		write(w, http.StatusOK, "application/json", res)
	})
	mux.HandleFunc("POST /api/v1/coupon-holds", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "order") {
			return
		}
		var req holdRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "JSON 형식이 아닙니다.")
			return
		}
		coupons, valid := couponsOf(req.CouponID, req.CouponIDs)
		if r.Header.Get("Idempotency-Key") == "" || req.OrderID == "" || req.MemberID == "" || !valid || len(coupons) == 0 {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "Idempotency-Key 헤더, orderId, memberId와 1~10개의 couponIds가 필요합니다.")
			return
		}
		lines, valid := linesOf(req.Lines)
		if !valid {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", invalidLines)
			return
		}
		hold, discounts, err := s.Hold(r.Context(), inbound.HoldCoupons{OrderID: req.OrderID, MemberID: req.MemberID, CouponIDs: coupons, Lines: lines})
		if err != nil {
			fail(w, r, err)
			return
		}
		res := holdResponse{HoldID: hold.ID, ExpiresAt: hold.ExpiresAt}
		for _, l := range discounts {
			res.Lines = append(res.Lines, heldLineResponse{l.SkuID, l.Total, l.Seller})
		}
		write(w, http.StatusCreated, "application/json", res)
	})
	mux.HandleFunc("DELETE /api/v1/coupon-holds/{holdId}", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "order") {
			return
		}
		if err := s.Release(r.Context(), r.PathValue("holdId")); err != nil {
			fail(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	return mux
}

// allow는 서비스 자격 증명을 확인한다. only가 비어 있으면 모든 등록 서비스가 호출할 수 있다.
func allow(w http.ResponseWriter, r *http.Request, only string) bool {
	key := r.Header.Get("X-Service-Key")
	caller := strings.TrimSuffix(strings.TrimPrefix(key, "temp-"), "-key")
	if key != "temp-"+caller+"-key" {
		problem(w, http.StatusUnauthorized, "UNAUTHENTICATED", "서비스 자격 증명이 필요합니다.")
		return false
	}
	if only != "" && caller != only {
		problem(w, http.StatusForbidden, "CALLER_NOT_ALLOWED", caller+"은 승인된 호출자가 아닙니다.")
		return false
	}
	return true
}

// allowMember는 호출 서비스가 인증한 회원을 돌려준다. 거절했으면 빈 값이다.
func allowMember(w http.ResponseWriter, r *http.Request) string {
	if !allow(w, r, "") {
		return ""
	}
	member := r.Header.Get("X-Member-Id")
	if member == "" {
		problem(w, http.StatusUnauthorized, "UNAUTHENTICATED", "X-Member-Id 헤더가 필요합니다.")
	}
	return member
}

func fail(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, model.ErrCouponUnavailable):
		problem(w, http.StatusConflict, "COUPON_UNAVAILABLE", err.Error())
	case errors.Is(err, model.ErrCouponNotApplicable):
		problem(w, http.StatusUnprocessableEntity, "COUPON_NOT_APPLICABLE", err.Error())
	case errors.Is(err, model.ErrNotCombinable):
		problem(w, http.StatusUnprocessableEntity, "COUPON_NOT_COMBINABLE", err.Error())
	case errors.Is(err, model.ErrInvalidCampaign), errors.Is(err, model.ErrTargetGroupAbsent):
		problem(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
	case errors.Is(err, model.ErrCampaignFixed), errors.Is(err, model.ErrGroupTypeFixed):
		problem(w, http.StatusConflict, "ALREADY_REGISTERED", err.Error())
	case errors.Is(err, model.ErrCampaignNotFound):
		problem(w, http.StatusNotFound, "CAMPAIGN_NOT_FOUND", err.Error())
	case errors.Is(err, model.ErrHoldEnded):
		problem(w, http.StatusConflict, "HOLD_ENDED", err.Error())
	case errors.Is(err, model.ErrHoldNotFound):
		problem(w, http.StatusNotFound, "HOLD_NOT_FOUND", err.Error())
	default:
		slog.ErrorContext(r.Context(), "요청 처리 실패", "error", err)
		problem(w, http.StatusInternalServerError, "INTERNAL", "처리하지 못했습니다.")
	}
}

func problem(w http.ResponseWriter, status int, code, detail string) {
	write(w, status, "application/problem+json", map[string]any{"type": "about:blank", "title": code, "status": status, "code": code, "detail": detail})
}

func write(w http.ResponseWriter, status int, contentType string, body any) {
	w.Header().Set("Content-Type", contentType)
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
