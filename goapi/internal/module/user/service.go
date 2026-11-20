package user

import (
	"context"
	"fmt"
	"strings"

	"golang.org/x/crypto/bcrypt"

	"github.com/zhaokelei/nova-stream/goapi/internal/config"
	"github.com/zhaokelei/nova-stream/goapi/internal/platform/httpx"
)

// Service 处理登录、签发 token、首次启动建号。
type Service struct {
	repo *Repository
	cfg  config.Config
}

// NewService 构造。
func NewService(repo *Repository, cfg config.Config) *Service {
	return &Service{repo: repo, cfg: cfg}
}

// LoginResult 是登录返回体。
type LoginResult struct {
	Token string `json:"token"`
	User  string `json:"username"`
	Exp   int    `json:"expires_in_hours"`
}

// Login 校验密码并签发 JWT。admins.pass_hash 是 PHP 的 bcrypt（$2y$），Go 可直接校验。
func (s *Service) Login(ctx context.Context, name, pass string) (*LoginResult, error) {
	name = strings.TrimSpace(name)
	if name == "" || pass == "" {
		return nil, httpx.ErrBadRequest("用户名和密码不能为空")
	}
	a, err := s.repo.ByUsername(ctx, name)
	if err != nil {
		return nil, err
	}
	if a == nil {
		return nil, httpx.E(401, "bad_credentials", "用户名或密码不正确")
	}
	if bcrypt.CompareHashAndPassword([]byte(a.PassHash), []byte(pass)) != nil {
		return nil, httpx.E(401, "bad_credentials", "用户名或密码不正确")
	}
	token, err := httpx.Sign(a.ID, a.Username, s.cfg.JWTSecret, s.cfg.JWTExpireHour)
	if err != nil {
		return nil, err
	}
	return &LoginResult{Token: token, User: a.Username, Exp: s.cfg.JWTExpireHour}, nil
}

// EnsureSeed 首次启动时如果没有账号，就用配置里的账号建一个，
// 保证全新部署也能进后台（已有账号则完全不动）。
//
// 如果 GOAPI_ADMIN_PASS 没配，这里直接报错而不是用空密码建号 ——
// 空密码的管理员等于没有后台防护。已有账号的部署不受影响。
func (s *Service) EnsureSeed(ctx context.Context) error {
	n, err := s.repo.Count(ctx)
	if err != nil || n > 0 {
		return err
	}
	if strings.TrimSpace(s.cfg.AdminPass) == "" {
		return fmt.Errorf("数据库中还没有管理员账号，且未设置 GOAPI_ADMIN_PASS 环境变量；" +
			"请设置一个强密码后重启（不要使用默认值）")
	}
	if len(s.cfg.AdminPass) < 8 {
		return fmt.Errorf("GOAPI_ADMIN_PASS 至少需要 8 位")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(s.cfg.AdminPass), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	return s.repo.Create(ctx, s.cfg.AdminUser, string(hash))
}

// ChangePassword 后台改密码：先校验旧密码，再校验新密码长度。
func (s *Service) ChangePassword(ctx context.Context, id int64, cur, next string) error {
	a, err := s.repo.ByID(ctx, id)
	if err != nil || a == nil {
		return httpx.ErrNotFound("账号")
	}
	if bcrypt.CompareHashAndPassword([]byte(a.PassHash), []byte(cur)) != nil {
		return httpx.E(400, "bad_password", "当前密码不正确")
	}
	if len(next) < 8 {
		return httpx.ErrBadRequest("新密码至少 8 位")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(next), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	return s.repo.UpdatePassword(ctx, id, string(hash))
}
