package queue

import "errors"

var (
	// ErrEmpty 表示这次没取到任务（正常现象，worker 会继续轮询）。
	ErrEmpty = errors.New("queue empty")
	// errFull 内存队列满。
	errFull = errors.New("queue full")
)
