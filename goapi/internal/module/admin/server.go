package admin

import (
	"os"
	"strconv"
	"strings"
	"time"
)

// ServerInfo 是总览页的机器指标（对照 PHP 后台的 admin.srv* 卡片）。
type ServerInfo struct {
	UptimeSec  int64   `json:"uptime_sec"`
	Load1      float64 `json:"load1"`
	Load5      float64 `json:"load5"`
	Load15     float64 `json:"load15"`
	Cores      int     `json:"cores"`
	CPUPercent float64 `json:"cpu_percent"`
	MemTotal   int64   `json:"mem_total"`
	MemAvail   int64   `json:"mem_avail"`
	DiskTotal  int64   `json:"disk_total"`
	DiskFree   int64   `json:"disk_free"`
	DiskUsed   int64   `json:"disk_used"`
	NetRx      float64 `json:"net_rx"` // bytes/s
	NetTx      float64 `json:"net_tx"` // bytes/s
	GoRSS      int64   `json:"go_rss"` // Go 服务进程常驻内存（字节）
}

// readServer 用 /proc 与 Statfs 采一次样；CPU 百分比用两次采样求差。
/* readServer 采集基础指标。
 *
 * withSampling=false 时跳过 CPU / 网络速率这两项。
 * 它们都是「用上一次采样做差分」的全局状态：detail 页自己会再采一次，
 * 如果这里也采，全局 netLast 会被更新两次，导致两次调用间隔越近数值越不准，
 * 而且每次各带一段 sleep。详情页因此传 false。 */
func readServer(root string, withSampling bool) ServerInfo {
	var s ServerInfo
	s.Cores = runtimeCores()

	if raw, err := os.ReadFile("/proc/uptime"); err == nil {
		if f := strings.Fields(string(raw)); len(f) > 0 {
			if v, err := strconv.ParseFloat(f[0], 64); err == nil {
				s.UptimeSec = int64(v)
			}
		}
	}
	if raw, err := os.ReadFile("/proc/loadavg"); err == nil {
		f := strings.Fields(string(raw))
		if len(f) >= 3 {
			s.Load1, _ = strconv.ParseFloat(f[0], 64)
			s.Load5, _ = strconv.ParseFloat(f[1], 64)
			s.Load15, _ = strconv.ParseFloat(f[2], 64)
		}
	}
	if raw, err := os.ReadFile("/proc/meminfo"); err == nil {
		for _, line := range strings.Split(string(raw), "\n") {
			f := strings.Fields(line)
			if len(f) < 2 {
				continue
			}
			v, _ := strconv.ParseInt(f[1], 10, 64)
			switch f[0] {
			case "MemTotal:":
				s.MemTotal = v * 1024
			case "MemAvailable:":
				s.MemAvail = v * 1024
			}
		}
	}
	if total, free, ok := platformStatfs(root); ok && total > 0 {
		s.DiskTotal = int64(total)
		s.DiskFree = int64(free)
		s.DiskUsed = int64(total - free)
	}
	if withSampling {
		s.CPUPercent = cpuPercent()
		s.NetRx, s.NetTx = netRate()
	}
	s.GoRSS = goRSS()
	return s
}

func runtimeCores() int {
	if raw, err := os.ReadFile("/proc/cpuinfo"); err == nil {
		n := 0
		for _, line := range strings.Split(string(raw), "\n") {
			if strings.HasPrefix(line, "processor") {
				n++
			}
		}
		if n > 0 {
			return n
		}
	}
	return 1
}

// cpuTotal 读 /proc/stat 第一行，返回 (busy, total)。
func cpuTotal() (uint64, uint64) {
	raw, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0, 0
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if !strings.HasPrefix(line, "cpu ") {
			continue
		}
		f := strings.Fields(line)[1:]
		var vals []uint64
		for _, x := range f {
			v, _ := strconv.ParseUint(x, 10, 64)
			vals = append(vals, v)
		}
		if len(vals) < 4 {
			return 0, 0
		}
		var total uint64
		for _, v := range vals {
			total += v
		}
		idle := vals[3]
		if len(vals) > 4 {
			idle += vals[4] // iowait 也算空闲
		}
		return total - idle, total
	}
	return 0, 0
}

// cpuPercent 间隔 200ms 采样一次，算出瞬时占用。
func cpuPercent() float64 {
	b1, t1 := cpuTotal()
	if t1 == 0 {
		return 0
	}
	time.Sleep(200 * time.Millisecond)
	b2, t2 := cpuTotal()
	if t2 <= t1 {
		return 0
	}
	return float64(b2-b1) / float64(t2-t1) * 100
}
