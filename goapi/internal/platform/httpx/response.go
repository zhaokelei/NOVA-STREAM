// Package httpx 放 HTTP 层的通用件：统一响应、业务错误、中间件。
//
// 约定：所有 handler 只返回 (data, error)，由 Response 包装成
// {"data":..., "backend":"go", "version":...} / {"error":{"code","message"}}，
// 与 Laravel 灰度版的结构保持一致，前端不用改一行。
package httpx

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
)

// Version 会写进每个响应，方便灰度对比时确认请求落到了哪个实现。
const Version = "2026.11.19-go"

// Error 是带 HTTP 状态码的业务错误。
type Error struct {
	Status int    `json:"-"`
	Code   string `json:"code"`
	Msg    string `json:"message"`
}

func (e *Error) Error() string { return e.Msg }

// E 构造业务错误。
func E(status int, code, msg string) *Error {
	return &Error{Status: status, Code: code, Msg: msg}
}

// 常用错误，避免每个 handler 自己拼字符串。
var (
	ErrNotFound   = func(what string) *Error { return E(http.StatusNotFound, "not_found", what+" 不存在") }
	ErrBadRequest = func(msg string) *Error { return E(http.StatusBadRequest, "bad_request", msg) }
	ErrUnauth     = func() *Error { return E(http.StatusUnauthorized, "unauthorized", "请先登录") }
	ErrInternal   = func() *Error { return E(http.StatusInternalServerError, "internal", "服务内部错误") }
)

// OK 输出业务数据。meta 里带 backend 字段，前端页脚据此确认后端实现。
func OK(c *gin.Context, data interface{}, meta gin.H) {
	body := gin.H{
		"data":    data,
		"backend": "go",
		"version": Version,
	}
	for k, v := range meta {
		body[k] = v
	}
	c.JSON(http.StatusOK, body)
}

// Fail 统一错误输出。非 *Error 一律按 500 处理，避免把内部细节泄漏给前端。
func Fail(c *gin.Context, err error) {
	var be *Error
	if !errors.As(err, &be) {
		be = ErrInternal()
	}
	c.AbortWithStatusJSON(be.Status, gin.H{
		"error":   gin.H{"code": be.Code, "message": be.Msg},
		"backend": "go",
		"version": Version,
	})
}
