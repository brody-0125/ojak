package service

import (
	"context"
	"errors"
	"testing"

	"commerce/promotion/internal/domain/model"
)

type campaignMemory struct {
	groups    map[string]model.Group
	campaigns map[string]model.Campaign
}

func (m campaignMemory) PutGroup(_ context.Context, g model.Group) (bool, error) {
	if old, ok := m.groups[g.ID]; ok && old.Type != g.Type {
		return false, nil
	}
	m.groups[g.ID] = g
	return true, nil
}
func (m campaignMemory) FindGroup(_ context.Context, id string) (*model.Group, error) {
	if g, ok := m.groups[id]; ok {
		return &g, nil
	}
	return nil, nil
}
func (m campaignMemory) AddCampaign(_ context.Context, c model.Campaign) (model.Campaign, error) {
	if old, ok := m.campaigns[c.ID]; ok {
		return old, nil
	}
	m.campaigns[c.ID] = c
	return c, nil
}
func (m campaignMemory) FindCampaign(_ context.Context, id string) (*model.Campaign, error) {
	if c, ok := m.campaigns[id]; ok {
		return &c, nil
	}
	return nil, nil
}

func TestCampaign(t *testing.T) {
	s := NewCampaigns(campaignMemory{map[string]model.Group{}, map[string]model.Campaign{}},
		&memory{coupons: map[string]model.Coupon{}})
	c := model.WelcomeCampaign
	c.ID, c.Target = "GROUP", model.Target{Type: model.TargetSellerGroup, ID: "G"}
	expect := func(what string, err, want error) {
		t.Helper()
		if !errors.Is(err, want) {
			t.Errorf("%s: %v", what, err)
		}
	}
	expect("없는 그룹", s.PutCampaign(ctx, c), model.ErrTargetGroupAbsent)
	ok(t, s.PutGroup(ctx, model.Group{ID: "G", Type: model.TargetProduct}))
	expect("종류가 다른 그룹", s.PutCampaign(ctx, c), model.ErrTargetGroupAbsent)
	expect("그룹의 종류 변경", s.PutGroup(ctx, model.Group{ID: "G", Type: model.TargetSeller}), model.ErrGroupTypeFixed)
	c.Target.Type = model.TargetProductGroup
	ok(t, s.PutCampaign(ctx, c))
	ok(t, s.PutCampaign(ctx, c))
	c.SellerRate = 50
	expect("조건 변경", s.PutCampaign(ctx, c), model.ErrCampaignFixed)

	first, err := s.Issue(ctx, "GROUP", "mem")
	ok(t, err)
	if again, _ := s.Issue(ctx, "GROUP", "mem"); again.ID != first.ID {
		t.Error("같은 회원에게 다시 발급하면 기존 쿠폰을 돌려줘야 한다")
	}
	_, err = s.Issue(ctx, "NONE", "mem")
	expect("없는 조건", err, model.ErrCampaignNotFound)
}
