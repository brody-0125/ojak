package controller

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"commerce/point/internal/domain/model"
	"commerce/point/internal/domain/port/inbound"
)

type balanceResponse struct {
	Balance int64 `json:"balance"`
}

type transactionResponse struct {
	Amount    int64     `json:"amount"`
	Reason    string    `json:"reason"`
	CreatedAt time.Time `json:"createdAt"`
}

type transactionsResponse struct {
	Items []transactionResponse `json:"items"`
}

type holdRequest struct {
	OrderID  string `json:"orderId"`
	MemberID string `json:"memberId"`
	Amount   int64  `json:"amount"`
}

type holdResponse struct {
	HoldID    string    `json:"holdId"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func Router(s inbound.PointUseCase) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("GET /api/v1/points/balance", func(w http.ResponseWriter, r *http.Request) {
		member := allowMember(w, r)
		if member == "" {
			return
		}
		balance, err := s.Balance(r.Context(), member)
		if err != nil {
			fail(w, r, err)
			return
		}
		write(w, http.StatusOK, "application/json", balanceResponse{balance})
	})
	mux.HandleFunc("GET /api/v1/points/transactions", func(w http.ResponseWriter, r *http.Request) {
		member := allowMember(w, r)
		if member == "" {
			return
		}
		found, err := s.Transactions(r.Context(), member)
		if err != nil {
			fail(w, r, err)
			return
		}
		res := transactionsResponse{Items: []transactionResponse{}}
		for _, t := range found {
			res.Items = append(res.Items, transactionResponse(t))
		}
		write(w, http.StatusOK, "application/json", res)
	})
	mux.HandleFunc("POST /api/v1/point-holds", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "order") {
			return
		}
		var req holdRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "JSON 형식이 아닙니다.")
			return
		}
		if r.Header.Get("Idempotency-Key") == "" || req.OrderID == "" || req.MemberID == "" || req.Amount <= 0 {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "Idempotency-Key 헤더, orderId, memberId와 0보다 큰 amount가 필요합니다.")
			return
		}
		hold, err := s.Hold(r.Context(), inbound.HoldPoints{OrderID: req.OrderID, MemberID: req.MemberID, Amount: req.Amount})
		if err != nil {
			fail(w, r, err)
			return
		}
		write(w, http.StatusCreated, "application/json", holdResponse{hold.ID, hold.ExpiresAt})
	})
	mux.HandleFunc("DELETE /api/v1/point-holds/{holdId}", func(w http.ResponseWriter, r *http.Request) {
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
	case errors.Is(err, model.ErrInsufficientPoints):
		problem(w, http.StatusConflict, "INSUFFICIENT_POINTS", err.Error())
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
