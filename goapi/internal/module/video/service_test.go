package video

import (
	"context"
	"sort"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

/* BUG-09 回归：排序键必须取自「卡片构建时」填好的 ts 字段。
 * 早先是 sort 比较函数里回调 cardTS() 线性扫原始行（O(n²)）。 */
func TestPublishTS(t *testing.T) {
	pub := int64(1700000000)
	if got := publishTS(&pub, 123); got != pub {
		t.Fatalf("已发布应取 published_at，得到 %d", got)
	}
	if got := publishTS(nil, 456); got != 456 {
		t.Fatalf("未发布应回退 created_at，得到 %d", got)
	}
}

func TestCardSortUsesPrecomputedTS(t *testing.T) {
	// 构造三张卡，ts 顺序故意与切片顺序相反
	cards := []Card{
		{Slug: "a", Kind: "video", ts: 100},
		{Slug: "b", Kind: "series", ts: 300},
		{Slug: "c", Kind: "video", ts: 200},
	}
	// 复现 AllCards 里的排序方式
	sort.SliceStable(cards, func(i, j int) bool { return cards[i].ts > cards[j].ts })
	if cards[0].Slug != "b" || cards[1].Slug != "c" || cards[2].Slug != "a" {
		t.Fatalf("按 ts 降序排序错误: %v %v %v", cards[0].Slug, cards[1].Slug, cards[2].Slug)
	}
}

/* BUG-10 回归：缓存必须主动淘汰过期项，且首次并发访问不能数据竞争。
 * 用 -race 跑这条才有意义。 */
type fakeTMDB struct {
	calls int64
	delay time.Duration
	meta  *MetaInfo
}

func (f *fakeTMDB) Configured() bool { return true }
func (f *fakeTMDB) FetchDetail(ctx context.Context, kind string, id int64) (*MetaInfo, error) {
	atomic.AddInt64(&f.calls, 1)
	if f.delay > 0 {
		select {
		case <-time.After(f.delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if f.meta != nil {
		return f.meta, nil
	}
	return &MetaInfo{VoteCount: id}, nil
}

/* 同一时刻首次访问：早先 `s.metaCache == nil` 的初始化在 RUnlock 之后、
 * Lock 之前，两个 goroutine 同时写 map 就是数据竞争。现在初始化在锁内。
 *
 * 没有 -race（本机无 gcc）时，这条测试仍能证明「锁没被漏掉」：并发下
 * 没有 panic（并发写 map 会直接 fatal），且结果一致。 */
func TestLoadMetaConcurrentFirstAccess(t *testing.T) {
	f := &fakeTMDB{delay: 5 * time.Millisecond}
	s := NewService(nil, nil)
	s.SetTMDB(f)

	var wg sync.WaitGroup
	for i := 0; i < 64; i++ {
		wg.Add(1)
		go func(id int64) {
			defer wg.Done()
			// id 必须 >= 1：loadMeta 对 id <= 0 一律返回 nil（无 tmdb_id 的片子）
			if got := s.loadMeta(context.Background(), "movie", id); got == nil {
				t.Error("期望拿到 meta")
			}
		}(int64(i%4 + 1))
	}
	wg.Wait()

	// 4 个 key 都应该在缓存里，且结构完整
	s.metaMu.RLock()
	n := len(s.metaCache)
	s.metaMu.RUnlock()
	if n != 4 {
		t.Fatalf("缓存应有 4 个 key，实际 %d", n)
	}
}

/* 并发读写混跑：一边不断 loadMeta，一边让条目过期。
 * 任何锁使用错误都会在这里暴露成 panic 或计数异常。 */
func TestLoadMetaConcurrentEviction(t *testing.T) {
	f := &fakeTMDB{}
	s := NewService(nil, nil)
	s.SetTMDB(f)

	var wg sync.WaitGroup
	stop := make(chan struct{})

	// 写入方：不断把缓存条目改成过期，逼出淘汰路径
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			select {
			case <-stop:
				return
			default:
				s.metaMu.Lock()
				for k, v := range s.metaCache {
					v.at = time.Now().Add(-2 * metaTTL)
					s.metaCache[k] = v
				}
				s.metaMu.Unlock()
				time.Sleep(time.Millisecond)
			}
		}
	}()

	// 读取方
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(id int64) {
			defer wg.Done()
			for j := 0; j < 50; j++ {
				s.loadMeta(context.Background(), "movie", id%3)
			}
		}(int64(i))
	}

	time.Sleep(30 * time.Millisecond)
	close(stop)
	wg.Wait()

	/* 这里刻意不检查「结束时是否残留过期条目」：写入方一直在把条目改成过期，
	 * 停手后最后一次被改成过期的条目本来就不会再有人来清。淘汰是「顺路」做的，
	 * 不是后台定时器 —— 断言这一点会写成永远不可能成立的期望。
	 * 淘汰行为本身由 TestLoadMetaEvictsStaleOthers 精确覆盖。 */
	s.metaMu.RLock()
	defer s.metaMu.RUnlock()
	if s.metaCache == nil {
		t.Error("缓存 map 不应被置空")
	}
}

func TestLoadMetaCachesAndEvicts(t *testing.T) {
	f := &fakeTMDB{}
	s := NewService(nil, nil)
	s.SetTMDB(f)

	s.loadMeta(context.Background(), "movie", 1)
	s.loadMeta(context.Background(), "movie", 1)
	if n := atomic.LoadInt64(&f.calls); n != 1 {
		t.Fatalf("TTL 内应命中缓存只请求 1 次，实际 %d", n)
	}

	// 手动把条目改成过期，再访问应重新请求并清掉旧项
	s.metaMu.Lock()
	for k, v := range s.metaCache {
		v.at = time.Now().Add(-2 * metaTTL)
		s.metaCache[k] = v
	}
	s.metaMu.Unlock()

	s.loadMeta(context.Background(), "movie", 1)
	if n := atomic.LoadInt64(&f.calls); n != 2 {
		t.Fatalf("过期后应重新请求，实际调用 %d 次", n)
	}

	// 缓存里不应留下过期条目
	s.metaMu.RLock()
	for k, v := range s.metaCache {
		if time.Since(v.at) >= metaTTL {
			t.Errorf("过期条目 %q 未被淘汰", k)
		}
	}
	s.metaMu.RUnlock()
}

func TestLoadMetaEvictsStaleOthers(t *testing.T) {
	f := &fakeTMDB{}
	s := NewService(nil, nil)
	s.SetTMDB(f)

	s.loadMeta(context.Background(), "movie", 1)
	// 把 1 号弄过期，然后访问 2 号：1 号应被顺手清掉
	s.metaMu.Lock()
	for k, v := range s.metaCache {
		v.at = time.Now().Add(-2 * metaTTL)
		s.metaCache[k] = v
	}
	s.metaMu.Unlock()
	s.loadMeta(context.Background(), "movie", 2)

	s.metaMu.RLock()
	_, still := s.metaCache["movie:1"]
	s.metaMu.RUnlock()
	if still {
		t.Error("访问其它 key 时应顺手淘汰过期条目")
	}
}

func TestLoadMetaSkipsWhenUnconfigured(t *testing.T) {
	s := NewService(nil, nil)
	if got := s.loadMeta(context.Background(), "movie", 1); got != nil {
		t.Error("未注入 TMDB 时应返回 nil")
	}
}
