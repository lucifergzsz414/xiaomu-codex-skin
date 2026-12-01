# 9335 启停记录

用于比对 Codex 完整退出前后、再次打开时的监听与进程身份。工具只读取元数据，不连接调试接口，不退出、启动或终止应用。

输出写在当前隔离目录旁的 `evidence` 中，不写安装目录。记录包含时间、地址、端口、TCP 表绑定 PID、进程查询结果与进程创建时间；不记录聊天、命令行或环境变量。

## 当前状态快照

在 Windows PowerShell 5.1 中运行：

```powershell
powershell.exe -NoProfile -File .\qa\port-lifecycle.ps1 -OutputDirectory 'E:\XiaomuCodexSkin\github\local-acceptance\startup-idle-perf-20261201\evidence\port-lifecycle'
```

默认只采一次。输出文件名自动生成，保留每次结果。

## 一次自然启停

确认其他任务结束后，在完整退出 Codex 前启动：

```powershell
powershell.exe -NoProfile -File .\qa\port-lifecycle.ps1 -OutputDirectory 'E:\XiaomuCodexSkin\github\local-acceptance\startup-idle-perf-20261201\evidence\port-lifecycle' -Watch -TimeoutSeconds 120
```

随后在 Codex 里选「文件 → 退出」，再从桌面「小睦 Codex」打开。DSH 保持原样。

工具等待自然发生的变化，记录：

1. `before-exit`：原始进程身份和监听。
2. `after-exit`、`after-exit-3s`：原始身份退出后立即及三秒后的监听。
3. `after-launch`：后续官方 Codex 实例出现后的状态。

若只出现新的监听行，会另记 `listener-change`，继续等待官方实例；这条变化本身不算重新启动。

超过观察期限会记录 `timeout`。没有退出或没有观察到重新启动时，结果不算完整启停验收。

## 如何判断

- 端口查询成功且监听为空，才能记为该次采样未发现监听；查询失败不能当作端口空闲。
- 进程不存在、查询失败、进程存在但路径不可读分别保留。
- 对比进程创建时间与监听创建时间，防止把复用的 PID 认成原进程。
- TCP 表提供的是绑定 PID。若该 PID 已退出但监听仍在，这份快照不能单独证明哪个存活进程仍持有 socket，需要在当次现场继续做句柄归属取证。
- 只有确认并修正实际遗留来源、再观察到完整退出后监听自动释放，才能将这一问题记为修复。皮肤暂停后监听仍在属于正常职责划分。
