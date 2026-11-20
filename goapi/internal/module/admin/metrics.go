package admin

import (
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

/* 扩展指标：网络速率、进程数、CPU 型号、内存明细、每核心、挂载点。
 * 全部来自 /proc，没有外部依赖；网络速率用「上次采样」差分算，所以要留状态。 */

type netSample struct {
	rx, tx uint64
	at     time.Time
}

var (
	netMu   sync.Mutex
	netLast netSample
)

// ServerDetail 是「点击圆环看详情」弹层用的完整指标。
//
// 注意：不要在这里重复声明 net_rx / net_tx。ServerInfo 已内嵌且带同样的 tag，
// Go 的 JSON 编码会让外层字段遮蔽内嵌字段 —— 早先重复声明导致内嵌那份永远是 0，
// 而 readServer 里那次 netRate() 调用纯属浪费还污染了全局采样状态。
type ServerDetail struct {
	ServerInfo
	ProcsRun   int       `json:"procs_run"`
	ProcsTotal int       `json:"procs_total"`
	CPUModel   string    `json:"cpu_model"`
	MemFree    int64     `json:"mem_free"`
	MemCached  int64     `json:"mem_cached"`
	MemBuffers int64     `json:"mem_buffers"`
	SwapTotal  int64     `json:"swap_total"`
	SwapFree   int64     `json:"swap_free"`
	PerCore    []float64 `json:"per_core"`
	Mounts     []Mount   `json:"mounts"`
}

// Mount 是一个挂载点。
type Mount struct {
	Path  string `json:"path"`
	Total int64  `json:"total"`
	Free  int64  `json:"free"`
}

// readNet 读 /proc/net/dev，返回累计收发字节（跳过 lo 与空接口）。
func readNet() (rx, tx uint64) {
	raw, err := os.ReadFile("/proc/net/dev")
	if err != nil {
		return 0, 0
	}
	for _, line := range strings.Split(string(raw), "\n") {
		i := strings.Index(line, ":")
		if i < 0 {
			continue
		}
		iface := strings.TrimSpace(line[:i])
		if iface == "" || iface == "lo" || iface == "Inter-|" || strings.HasPrefix(iface, "face") {
			continue
		}
		f := strings.Fields(line[i+1:])
		if len(f) < 9 {
			continue
		}
		r, _ := strconv.ParseUint(f[0], 10, 64)
		t, _ := strconv.ParseUint(f[8], 10, 64)
		rx += r
		tx += t
	}
	return rx, tx
}

// netRate 用两次采样算瞬时速率（首次调用返回 0，因为还没有基准）。
func netRate() (float64, float64) {
	rx, tx := readNet()
	now := time.Now()

	netMu.Lock()
	defer netMu.Unlock()
	prev := netLast
	netLast = netSample{rx: rx, tx: tx, at: now}
	if prev.at.IsZero() {
		return 0, 0
	}
	sec := now.Sub(prev.at).Seconds()
	if sec <= 0 || rx < prev.rx || tx < prev.tx {
		return 0, 0
	}
	return float64(rx-prev.rx) / sec, float64(tx-prev.tx) / sec
}

// readProcs 返回 (运行中, 总进程数)。
func readProcs() (int, int) {
	raw, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0, 0
	}
	var run, total int
	for _, line := range strings.Split(string(raw), "\n") {
		f := strings.Fields(line)
		if len(f) < 2 {
			continue
		}
		switch f[0] {
		case "procs_running":
			run, _ = strconv.Atoi(f[1])
		case "processes":
			total, _ = strconv.Atoi(f[1])
		}
	}
	return run, total
}

// readCPUModel 取第一个 core 的 model name。
func readCPUModel() string {
	raw, err := os.ReadFile("/proc/cpuinfo")
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if strings.HasPrefix(line, "model name") {
			if i := strings.Index(line, ":"); i > 0 {
				return strings.TrimSpace(line[i+1:])
			}
		}
	}
	return ""
}

// readMemDetail 读内存明细（KB → 字节）。
func readMemDetail() (free, cached, buffers, swapTotal, swapFree int64) {
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return
	}
	for _, line := range strings.Split(string(raw), "\n") {
		f := strings.Fields(line)
		if len(f) < 2 {
			continue
		}
		v, _ := strconv.ParseInt(f[1], 10, 64)
		switch f[0] {
		case "MemFree:":
			free = v * 1024
		case "Cached:":
			cached = v * 1024
		case "Buffers:":
			buffers = v * 1024
		case "SwapTotal:":
			swapTotal = v * 1024
		case "SwapFree:":
			swapFree = v * 1024
		}
	}
	return
}

// perCorePercent 读各 cpuN 行，间隔 200ms 再读一次求差。
func perCorePercent() []float64 {
	read := func() ([][2]uint64, bool) {
		raw, err := os.ReadFile("/proc/stat")
		if err != nil {
			return nil, false
		}
		var out [][2]uint64
		for _, line := range strings.Split(string(raw), "\n") {
			if !strings.HasPrefix(line, "cpu") || strings.HasPrefix(line, "cpu ") {
				continue
			}
			f := strings.Fields(line)[1:]
			var total, idle uint64
			for i, x := range f {
				v, _ := strconv.ParseUint(x, 10, 64)
				total += v
				if i == 3 || i == 4 {
					idle += v
				}
			}
			out = append(out, [2]uint64{total - idle, total})
		}
		return out, len(out) > 0
	}

	a, ok := read()
	if !ok {
		return nil
	}
	time.Sleep(200 * time.Millisecond)
	b, ok := read()
	if !ok || len(a) != len(b) {
		return nil
	}
	pct := make([]float64, len(b))
	for i := range b {
		if b[i][1] <= a[i][1] {
			continue
		}
		pct[i] = float64(b[i][0]-a[i][0]) / float64(b[i][1]-a[i][1]) * 100
	}
	return pct
}

// readDetail 组装详情弹层需要的全部指标。
//
// 基础字段用 withSampling=false 取（不碰 CPU/网络的全局采样状态），
// 再由本函数自己采一次 —— 这样 netRate 的差分基准始终是「上一次详情请求」。
func readDetail(root string) ServerDetail {
	base := readServer(root, false)
	rx, tx := netRate()
	base.CPUPercent = cpuPercent()
	base.NetRx, base.NetTx = rx, tx
	run, total := readProcs()
	free, cached, buffers, swapTotal, swapFree := readMemDetail()

	mounts := []Mount{}
	seen := map[string]bool{}
	candidates := []string{"/"}
	if root != "" && root != "/" {
		candidates = append(candidates, root)
	}
	for _, p := range candidates {
		if seen[p] {
			continue
		}
		seen[p] = true
		if t, f, ok := platformStatfs(p); ok && t > 0 {
			mounts = append(mounts, Mount{Path: p, Total: int64(t), Free: int64(f)})
		}
	}

	return ServerDetail{
		ServerInfo: base, // 已含 CPUPercent / NetRx / NetTx
		ProcsRun:   run,
		ProcsTotal: total,
		CPUModel:   readCPUModel(),
		MemFree:    free,
		MemCached:  cached,
		MemBuffers: buffers,
		SwapTotal:  swapTotal,
		SwapFree:   swapFree,
		PerCore:    perCorePercent(),
		Mounts:     mounts,
	}
}

// goRSS 读本进程的常驻内存（VmRSS），用于在后台显示「Go 服务占用」。
func goRSS() int64 {
	raw, err := os.ReadFile("/proc/self/status")
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if strings.HasPrefix(line, "VmRSS:") {
			f := strings.Fields(line)
			if len(f) >= 2 {
				v, _ := strconv.ParseInt(f[1], 10, 64)
				return v * 1024
			}
		}
	}
	return 0
}
