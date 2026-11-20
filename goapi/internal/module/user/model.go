package user

// Admin 对应 admins 表（PHP 版用它做后台登录，密码是 bcrypt）。
type Admin struct {
	ID        int64  `gorm:"column:id;primaryKey" json:"id"`
	Username  string `gorm:"column:username" json:"username"`
	PassHash  string `gorm:"column:pass_hash" json:"-"`
	CreatedAt int64  `gorm:"column:created_at" json:"created_at"`
}

// TableName 固定表名。
func (Admin) TableName() string { return "admins" }
