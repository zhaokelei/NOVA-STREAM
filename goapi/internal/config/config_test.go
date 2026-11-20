package config

import (
	"strings"
	"testing"
)

/* BUG-04 回归：安全相关的配置不能有硬编码默认值。
 *
 * 早先 GOAPI_JWT_SECRET 和 GOAPI_ADMIN_PASS 都带固定默认值，
 * 并且随代码推到了公开仓库 —— 等于把后台口令公开了。 */
func TestNoHardcodedDefaults(t *testing.T) {
	// 确保环境变量没被外部设置，否则测的是别人的值
	t.Setenv("GOAPI_JWT_SECRET", "")
	t.Setenv("GOAPI_ADMIN_PASS", "")

	c := Load()

	// 管理员密码必须为空（由 EnsureSeed 拒绝建号），绝不能是个固定字符串
	if c.AdminPass != "" {
		t.Errorf("GOAPI_ADMIN_PASS 不应有默认值，得到 %q", c.AdminPass)
	}

	// JWT 密钥必须随机生成：非空、足够长、且两次调用不同
	if c.JWTSecret == "" {
		t.Fatal("JWTSecret 不应为空")
	}
	if len(c.JWTSecret) < 32 {
		t.Errorf("随机 JWTSecret 太短: %d", len(c.JWTSecret))
	}
	if strings.Contains(c.JWTSecret, "dev-secret") || strings.Contains(c.JWTSecret, "change-me") {
		t.Errorf("JWTSecret 仍是已知的默认值: %q", c.JWTSecret)
	}
	c2 := Load()
	if c.JWTSecret == c2.JWTSecret {
		t.Error("两次 Load 生成了相同的随机密钥")
	}
}

// 显式配置时要原样采用
func TestExplicitSecretHonored(t *testing.T) {
	t.Setenv("GOAPI_JWT_SECRET", "a-very-long-explicit-secret-value")
	t.Setenv("GOAPI_ADMIN_PASS", "my-strong-pass-123")
	c := Load()
	if c.JWTSecret != "a-very-long-explicit-secret-value" {
		t.Errorf("应使用显式配置的密钥，得到 %q", c.JWTSecret)
	}
	if c.AdminPass != "my-strong-pass-123" {
		t.Errorf("应使用显式配置的密码，得到 %q", c.AdminPass)
	}
}
