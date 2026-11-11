//go:build windows

package main

import "syscall"

// setConsoleUTF8 把控制台输出代码页切到 UTF-8，避免中文日志在 GBK 控制台里乱码
func setConsoleUTF8() {
	kernel32 := syscall.NewLazyDLL("kernel32.dll")
	if proc := kernel32.NewProc("SetConsoleOutputCP"); proc != nil {
		proc.Call(65001)
	}
}
