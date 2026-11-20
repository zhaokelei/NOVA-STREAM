package httpx

import (
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

// Claims 是 JWT 载荷。只放后台账号信息，不放任何业务数据。
type Claims struct {
	UID  int64  `json:"uid"`
	User string `json:"usr"`
	jwt.RegisteredClaims
}

// Sign 签发 token。
func Sign(uid int64, user, secret string, hours int) (string, error) {
	now := time.Now()
	c := Claims{
		UID:  uid,
		User: user,
		RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Duration(hours) * time.Hour)),
			Issuer:    "nova-goapi",
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, c).SignedString([]byte(secret))
}

// Parse 校验并解出载荷。
func Parse(token, secret string) (*Claims, error) {
	parsed, err := jwt.ParseWithClaims(token, &Claims{}, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, ErrUnauth()
		}
		return []byte(secret), nil
	})
	if err != nil {
		return nil, ErrUnauth()
	}
	if c, ok := parsed.Claims.(*Claims); ok && parsed.Valid {
		return c, nil
	}
	return nil, ErrUnauth()
}

// CORS 允许灰度前端在别的端口/域名上调接口。
func CORS() gin.HandlerFunc {
	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" {
			c.Header("Access-Control-Allow-Origin", "*")
			c.Header("Access-Control-Allow-Headers", "Content-Type,Authorization")
			c.Header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
		}
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// Recover 把 panic 变成 500，不让进程被打断。
func Recover() gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			if r := recover(); r != nil {
				slog.Error("panic", "path", c.FullPath(), "err", r)
				Fail(c, ErrInternal())
			}
		}()
		c.Next()
	}
}

// AccessLog 结构化访问日志（slog），生产环境看得懂就够了。
func AccessLog() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		slog.Info("http",
			"method", c.Request.Method,
			"path", c.Request.URL.Path,
			"status", c.Writer.Status(),
			"ms", time.Since(start).Milliseconds(),
		)
	}
}

// Auth 校验 Bearer token；失败直接 401。
func Auth(secret string) gin.HandlerFunc {
	return func(c *gin.Context) {
		raw := c.GetHeader("Authorization")
		if !strings.HasPrefix(raw, "Bearer ") {
			Fail(c, ErrUnauth())
			return
		}
		claims, err := Parse(strings.TrimPrefix(raw, "Bearer "), secret)
		if err != nil {
			Fail(c, err)
			return
		}
		c.Set("uid", claims.UID)
		c.Set("user", claims.User)
		c.Next()
	}
}
