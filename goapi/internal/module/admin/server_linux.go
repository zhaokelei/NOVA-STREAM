//go:build linux

package admin

import "syscall"

// platformStatfs 返回磁盘总量与可用量。只在 linux 编译，Windows 下走另一份桩实现。
func platformStatfs(path string) (total, free uint64, ok bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, false
	}
	return st.Blocks * uint64(st.Bsize), st.Bfree * uint64(st.Bsize), true
}
