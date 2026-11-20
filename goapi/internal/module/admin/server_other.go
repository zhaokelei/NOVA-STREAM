//go:build !linux

package admin

// platformStatfs 在非 linux 平台返回未知，前端会隐藏磁盘卡片。
func platformStatfs(path string) (total, free uint64, ok bool) { return 0, 0, false }
