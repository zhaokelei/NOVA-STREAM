package site

// Setting 对应 settings 表（k/v 键值对，PHP 版用它存站点名、TMDB token 等）。
type Setting struct {
	K string `gorm:"column:k;primaryKey" json:"k"`
	V string `gorm:"column:v" json:"v"`
}

// TableName 固定表名。
func (Setting) TableName() string { return "settings" }
