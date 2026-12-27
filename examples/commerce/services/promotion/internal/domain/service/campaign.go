package service

import (
	"context"
	"time"

	"commerce/promotion/internal/domain/model"
	"commerce/promotion/internal/domain/port/inbound"
	"commerce/promotion/internal/domain/port/outbound"
)

type CampaignService struct {
	campaigns outbound.CampaignStore
	coupons   outbound.CouponStore
}

var _ inbound.CampaignUseCase = (*CampaignService)(nil)

func NewCampaigns(campaigns outbound.CampaignStore, coupons outbound.CouponStore) *CampaignService {
	return &CampaignService{campaigns: campaigns, coupons: coupons}
}

func (s *CampaignService) PutGroup(ctx context.Context, group model.Group) error {
	saved, err := s.campaigns.PutGroup(ctx, group)
	if err == nil && !saved {
		return model.ErrGroupTypeFixed
	}
	return err
}

func (s *CampaignService) PutCampaign(ctx context.Context, campaign model.Campaign) error {
	if err := campaign.Validate(); err != nil {
		return err
	}
	if want := campaign.Target.GroupType(); want != "" {
		group, err := s.campaigns.FindGroup(ctx, campaign.Target.ID)
		if err != nil {
			return err
		}
		if group == nil || group.Type != want {
			return model.ErrTargetGroupAbsent
		}
	}
	saved, err := s.campaigns.AddCampaign(ctx, campaign)
	if err == nil && saved != campaign {
		return model.ErrCampaignFixed
	}
	return err
}

func (s *CampaignService) Issue(ctx context.Context, campaignID, memberID string) (model.Coupon, error) {
	campaign, err := s.campaigns.FindCampaign(ctx, campaignID)
	if err != nil {
		return model.Coupon{}, err
	}
	if campaign == nil {
		return model.Coupon{}, model.ErrCampaignNotFound
	}
	var coupon model.Coupon
	err = s.coupons.InTx(ctx, func(tx outbound.Tx) error {
		coupon, err = tx.Issue(ctx, campaign.Issue(newID("cpn"), memberID, time.Now().UTC()))
		return err
	})
	return coupon, err
}
