package controller

import (
	"encoding/json"
	"net/http"

	"commerce/promotion/internal/domain/model"
	"commerce/promotion/internal/domain/port/inbound"
)

type campaignRequest struct {
	Name       string     `json:"name"`
	Tier       model.Tier `json:"tier"`
	Combinable *bool      `json:"combinable"`
	Discount   struct {
		Type      string `json:"type"`
		Amount    int64  `json:"amount"`
		Rate      int32  `json:"rate"`
		MaxAmount int64  `json:"maxAmount"`
	} `json:"discount"`
	MinAmount *int64 `json:"minAmount"`
	Target    struct {
		Type model.TargetType `json:"type"`
		ID   string           `json:"id"`
	} `json:"target"`
	CostShare struct {
		Platform *int32 `json:"platform"`
		Seller   *int32 `json:"seller"`
	} `json:"costShare"`
	ValidDays int32 `json:"validDays"`
}

// campaign은 요청의 형식이 잘못됐으면 false를 돌려준다. 값의 범위는 domain이 확인한다.
func (r campaignRequest) campaign(id string) (model.Campaign, bool) {
	share := r.CostShare
	if r.Combinable == nil || r.MinAmount == nil || share.Platform == nil || share.Seller == nil || *share.Platform+*share.Seller != 100 {
		return model.Campaign{}, false
	}
	var discount model.Discount
	switch d := r.Discount; {
	case d.Type == "AMOUNT" && d.Rate == 0 && d.MaxAmount == 0:
		discount = model.Discount{Amount: d.Amount}
	case d.Type == "RATE" && d.Rate > 0 && d.Amount == 0:
		discount = model.Discount{Amount: d.MaxAmount, Rate: d.Rate}
	default:
		return model.Campaign{}, false
	}
	return model.Campaign{ID: id, Name: r.Name, Tier: r.Tier, Combinable: *r.Combinable, Discount: discount, MinAmount: *r.MinAmount,
		Target: model.Target{Type: r.Target.Type, ID: r.Target.ID}, SellerRate: *share.Seller, ValidDays: r.ValidDays}, true
}

func campaignRoutes(mux *http.ServeMux, s inbound.CampaignUseCase) {
	mux.HandleFunc("PUT /api/v1/target-groups/{groupId}", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "backoffice") {
			return
		}
		var req struct {
			Type      model.TargetType `json:"type"`
			Name      string           `json:"name"`
			MemberIDs []string         `json:"memberIds"`
		}
		if json.NewDecoder(r.Body).Decode(&req) != nil || (req.Type != model.TargetProduct && req.Type != model.TargetSeller) || req.Name == "" || req.MemberIDs == nil {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "type(PRODUCT나 SELLER), name, memberIds가 필요합니다.")
			return
		}
		id := r.PathValue("groupId")
		if err := s.PutGroup(r.Context(), model.Group{ID: id, Type: req.Type, Name: req.Name, MemberIDs: req.MemberIDs}); err != nil {
			fail(w, r, err)
			return
		}
		write(w, http.StatusOK, "application/json", map[string]string{"groupId": id})
	})
	mux.HandleFunc("PUT /api/v1/campaigns/{campaignId}", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "backoffice") {
			return
		}
		var req campaignRequest
		if json.NewDecoder(r.Body).Decode(&req) != nil {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "JSON 형식이 아닙니다.")
			return
		}
		campaign, valid := req.campaign(r.PathValue("campaignId"))
		if !valid {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "할인 방식과 필수 항목을 확인하세요. costShare의 합은 100이어야 합니다.")
			return
		}
		if err := s.PutCampaign(r.Context(), campaign); err != nil {
			fail(w, r, err)
			return
		}
		write(w, http.StatusOK, "application/json", map[string]string{"campaignId": campaign.ID})
	})
	mux.HandleFunc("POST /api/v1/campaigns/{campaignId}/coupons", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "backoffice") {
			return
		}
		var req struct {
			MemberID string `json:"memberId"`
		}
		if json.NewDecoder(r.Body).Decode(&req) != nil || req.MemberID == "" {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "memberId가 필요합니다.")
			return
		}
		coupon, err := s.Issue(r.Context(), r.PathValue("campaignId"), req.MemberID)
		if err != nil {
			fail(w, r, err)
			return
		}
		write(w, http.StatusCreated, "application/json", couponOf(coupon))
	})
}
