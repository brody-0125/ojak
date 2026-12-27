package controller

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"commerce/shipping/internal/domain/model"
	"commerce/shipping/internal/domain/port/inbound"
)

type createRequest struct {
	OrderID    string `json:"orderId"`
	PackageID  string `json:"packageId"`
	Recipient  string `json:"recipient"`
	Phone      string `json:"phone"`
	PostalCode string `json:"postalCode"`
	Line1      string `json:"line1"`
	Line2      string `json:"line2"`
}

type createdResponse struct {
	ShipmentID     string `json:"shipmentId"`
	TrackingNumber string `json:"trackingNumber"`
	LabelZPL       string `json:"labelZpl"`
}

type eventResponse struct {
	Status     model.Status `json:"status"`
	OccurredAt time.Time    `json:"occurredAt"`
}

type shipmentResponse struct {
	TrackingNumber string          `json:"trackingNumber"`
	OrderID        string          `json:"orderId"`
	Status         model.Status    `json:"status"`
	History        []eventResponse `json:"history"`
}

func Router(s inbound.ShipmentUseCase) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("POST /api/v1/shipments", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "wms") {
			return
		}
		if r.Header.Get("Idempotency-Key") == "" {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "Idempotency-Key 헤더가 필요합니다.")
			return
		}
		var req createRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "JSON 형식이 아닙니다.")
			return
		}
		if req.OrderID == "" || req.PackageID == "" || req.Recipient == "" || req.Phone == "" || req.PostalCode == "" || req.Line1 == "" {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "필수 항목이 비어 있습니다.")
			return
		}
		created, err := s.Create(r.Context(), inbound.CreateShipment{OrderID: req.OrderID, PackageID: req.PackageID,
			Address: model.Address{Recipient: req.Recipient, Phone: req.Phone, PostalCode: req.PostalCode, Line1: req.Line1, Line2: req.Line2}})
		if err != nil {
			fail(w, r, err)
			return
		}
		write(w, http.StatusCreated, "application/json", createdResponse{created.ID, created.TrackingNumber, created.LabelZPL})
	})
	mux.HandleFunc("GET /api/v1/shipments/{trackingNumber}", func(w http.ResponseWriter, r *http.Request) {
		if !allow(w, r, "") {
			return
		}
		found, err := s.Get(r.Context(), r.PathValue("trackingNumber"))
		if err != nil {
			fail(w, r, err)
			return
		}
		res := shipmentResponse{TrackingNumber: found.TrackingNumber, OrderID: found.OrderID, Status: found.Status}
		for _, e := range found.History {
			res.History = append(res.History, eventResponse(e))
		}
		write(w, http.StatusOK, "application/json", res)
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

func fail(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, model.ErrShipmentNotFound) {
		problem(w, http.StatusNotFound, "SHIPMENT_NOT_FOUND", err.Error())
		return
	}
	slog.ErrorContext(r.Context(), "요청 처리 실패", "error", err)
	problem(w, http.StatusInternalServerError, "INTERNAL", "처리하지 못했습니다.")
}

func problem(w http.ResponseWriter, status int, code, detail string) {
	write(w, status, "application/problem+json", map[string]any{"type": "about:blank", "title": code, "status": status, "code": code, "detail": detail})
}

func write(w http.ResponseWriter, status int, contentType string, body any) {
	w.Header().Set("Content-Type", contentType)
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
