package handler

import (
	"errors"
	"time"

	"github.com/gofiber/fiber/v2"

	"filebox/internal/repository"
	"filebox/internal/service"
	"filebox/internal/utils"
)

// PublicHandler serves files whose owner turned on a public link. Visitors do
// not sign in and can only read basic details and download the file. A file
// password still applies: visitors must send the same password.
type PublicHandler struct {
	svc *service.ItemService
}

// NewPublicHandler creates a PublicHandler.
func NewPublicHandler(svc *service.ItemService) *PublicHandler {
	return &PublicHandler{svc: svc}
}

// publicFileResponse is what a visitor may see about a public file.
type publicFileResponse struct {
	Name      string    `json:"name"`
	Ext       string    `json:"ext,omitempty"`
	MIME      string    `json:"mime,omitempty"`
	Size      uint64    `json:"size"`
	IsLocked  bool      `json:"is_locked"`
	CreatedAt time.Time `json:"created_at"`
}

type publicPasswordRequest struct {
	Password string `json:"password" form:"password"`
}

func (h *PublicHandler) lookup(c *fiber.Ctx) (*publicFileResponse, error) {
	item, err := h.svc.GetPublic(c.Context(), c.Params("token"))
	if err != nil {
		return nil, err
	}
	resp := &publicFileResponse{Name: item.Name, Size: item.PlainLength(), IsLocked: item.IsLocked, CreatedAt: item.CreatedAt}
	if item.Ext != nil {
		resp.Ext = *item.Ext
	}
	if item.MIME != nil {
		resp.MIME = *item.MIME
	}
	return resp, nil
}

func publicError(c *fiber.Ctx, err error) error {
	if errors.Is(err, repository.ErrNotFound) {
		return utils.Error(c, fiber.StatusNotFound, "this link does not exist or is no longer public")
	}
	return respondError(c, err)
}

// Info godoc
// @Summary      Details of a public file
// @Tags         public
// @Produce      json
// @Param        token path string true "Public link token"
// @Success      200 {object} utils.Response
// @Router       /public/{token} [get]
func (h *PublicHandler) Info(c *fiber.Ctx) error {
	resp, err := h.lookup(c)
	if err != nil {
		return publicError(c, err)
	}
	return utils.JSON(c, "public file", resp)
}

// Verify godoc
// @Summary      Check the password of a locked public file
// @Tags         public
// @Accept       json
// @Produce      json
// @Param        token path string true "Public link token"
// @Param        body body publicPasswordRequest true "File password"
// @Success      200 {object} utils.Response
// @Router       /public/{token}/verify [post]
func (h *PublicHandler) Verify(c *fiber.Ctx) error {
	item, err := h.svc.GetPublic(c.Context(), c.Params("token"))
	if err != nil {
		return publicError(c, err)
	}
	var req publicPasswordRequest
	_ = c.BodyParser(&req)
	if err := h.svc.VerifyPassword(item, req.Password); err != nil {
		return utils.Error(c, fiber.StatusUnauthorized, err.Error())
	}
	return utils.JSON(c, "password accepted", nil)
}

// Download godoc
// @Summary      Download a public file
// @Description  GET works for files without a password. Locked files need a POST with the file password (JSON or form field "password").
// @Tags         public
// @Produce      octet-stream
// @Param        token path string true "Public link token"
// @Success      200 {file} file
// @Router       /public/{token}/download [get]
// @Router       /public/{token}/download [post]
func (h *PublicHandler) Download(c *fiber.Ctx) error {
	item, err := h.svc.GetPublic(c.Context(), c.Params("token"))
	if err != nil {
		return publicError(c, err)
	}
	password := ""
	if c.Method() == fiber.MethodPost {
		var req publicPasswordRequest
		_ = c.BodyParser(&req)
		password = req.Password
	}
	if err := h.svc.VerifyPassword(item, password); err != nil {
		return utils.Error(c, fiber.StatusUnauthorized, err.Error())
	}
	return serveItem(c, h.svc, item, "attachment")
}
