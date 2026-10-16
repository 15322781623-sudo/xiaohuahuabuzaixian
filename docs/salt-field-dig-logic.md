# 盐场刨地 逻辑说明

> 适用版本：v2.55.7
> 覆盖代码：`src/api/saltFieldApi.js`、`src/utils/batch/tasksSaltField.js`、`src/views/BatchDailyTasks.vue`、`src/views/SaltField.vue`

盐场刨地（游戏内周六 20:00-21:00 活动）在本项目里有 **两条相互独立的执行路径**：

| 路径 | 入口 | 驱动方式 | 是否支持「轮转」 |
| --- | --- | --- | --- |
| 单账号页 | `SaltField.vue` | 调服务端 REST 接口 `/api/salt-field/*` | 否（服务端控制） |
| 批量页 | `BatchDailyTasks.vue` → `batchSaltFieldDig` | 前端直接建 WebSocket（`SaltFieldWSClient`） | **是** |

用户提到的「轮跑 / 轮转」只存在于**批量页**路径，本文重点说明批量路径（含轮转）的完整逻辑。

---

## 1. 单账号路径（`SaltField.vue` + `saltFieldApi.js`）

`src/api/saltFieldApi.js` 是对服务端接口的封装，仅做转发：

- `start(tokenId, tokenName)` → `POST /api/salt-field/start`
- `stop(tokenId)` → `POST /api/salt-field/stop`
- `statusAll()` → `GET /api/salt-field/status`
- `getEnabled()` / `setEnabled(tokenIds)` → `GET/POST /api/salt-field/enabled`

`SaltField.vue` 负责：勾选参与账号、`tryAutoStart`（页面打开时若处于活动时间窗自动执行）、`startOne`/`startAll`（单开/全开）、`stopOne`/`stopAll`、`refreshStatus` 轮询各账号状态。该页**没有轮转逻辑**——轮转完全由服务端 `/api/salt-field/start` 内部决定。

> 因此「设置里的轮跑没生效」只可能发生在批量页路径，下文围绕它展开。

---

## 2. 批量路径设置项

设置对象 `batchSettings`（在 `BatchDailyTasks.vue` 中 `reactive`），盐场相关默认值：

| 字段 | 默认值 | UI 标签 | 说明 |
| --- | --- | --- | --- |
| `saltFieldRotateEnabled` | `false` | 轮转模式 | **总开关**；关=一次跑完所有勾选账号 |
| `saltFieldRotateMinutes` | `3` | 每批时长(分钟) | 每批（每个账号）持续刨地的分钟数 |
| `saltFieldRotateEndTime` | `"21:00"` | 结束时间(HH:MM) | 到达后停止轮转并关闭所有账号 |
| `saltFieldRotateLoop` | `true` | 轮完重头再来 | 全部账号轮完一轮后是否从第一批重新开始 |
| `saltFieldConcurrency` | `0` | 盐场并发数 | 0=跟随全局 `maxActive` |
| `saltFieldLaunchGapMs` | `1500` | 账号启动间隔(ms) | 同批相邻账号错开建连 |
| `saltFieldBatchGapMs` | `3000` | 批次间隔(ms) | 批次之间等待，避免重连过频 |

设置通过 `autoSaveBatchSettings`（每次开关/输入变更）写入 `localStorage`，`loadBatchSettings` 用 `Object.assign` 合并回 `batchSettings`，因此刷新后保留。

UI 位于「任务设置」里的「🧂 盐场刨地 / 盐场布阵（轮转 / 并发 / 延迟）」折叠区（`BatchDailyTasks.vue` 约 5491-5542 行）。

---

## 3. 入口与调用链

```
用户点「盐场刨地」按钮
  └─ executeManualTaskWithRecord('batchSaltFieldDig', '盐场刨地', () => batchSaltFieldDig({ skipWindowCheck: true }))
       └─ taskFunction()   // 无参（opts 仅含 skipWindowCheck）
            └─ batchSaltFieldDig(opts)

定时任务（每周六 20:00 等）
  └─ taskFunctionMap['batchSaltFieldDig']()   // 同样无参
       └─ batchSaltFieldDig()
```

- 手动按钮与定时调度最终都**无参**调用 `batchSaltFieldDig()`，因此 `rotate`/`loop`/时长等一律回退到 `batchSettings` 设置值（见第 5 节运算符细节）。
- `wrapTaskFunctions` 仅给每个任务函数包了一层**计时日志**，不影响入参。
- `taskFunctionMap`（约 21637 行）展开各任务模块并按属性名查找，解决生产构建混淆后 `eval` 取不到函数的问题；`batchSaltFieldDig` 即来自 `...tasksSaltField`。

> ⚠️ 历史坑：`saltFieldApi.js` 的 `/api/salt-field/*` 与批量路径的 `SaltFieldWSClient` 是两套机制，批量路径**不依赖**服务端 REST。

---

## 4. `batchSaltFieldDig`（主流程）

文件：`src/utils/batch/tasksSaltField.js`，约 1784 行。关键步骤：

1. **收集账号**：优先 `opts.tokenIds`，否则用 `selectedTokens`。为空直接告警返回。
2. **时间窗校验**（1794）：`skipWindowCheck=true` 时跳过；否则 `!inSaltFieldWindow()` 则打 `⚠️ 当前不在盐场活动时间窗内（每周六 20:00-21:00），已跳过批量执行` 并 return。
3. **解析参数**（1803-1817）：
   - `concurrency = min(opts.maxActive || saltFieldConcurrency || maxActive || 5, 账号数)`
   - `launchGap`、`batchGap` 类似回退
   - `rotate`、`rotateMinutes`、`rotateLoop`、`endAt` 见下
4. **复位状态**：`shouldStop.value=false`、`isRunning.value=true`。
5. **分支执行**（2002）：`rotate ? runRotateMode() : runOnceMode()`。
6. **finally**：`isRunning.value=false`。

### 轮转开关的取值（易错点）

```js
const rotate     = opts.rotate ?? batchSettings?.saltFieldRotateEnabled === true;
const rotateLoop = opts.loop   ?? batchSettings?.saltFieldRotateLoop   !== false;
```

- 运算符优先级：`===` / `!==` 高于 `??`，因此等价于 `opts.rotate ?? (saltFieldRotateEnabled === true)`。
- 因调用方无参，`opts.rotate` 为 `undefined`，`rotate` 直接等于开关 `saltFieldRotateEnabled` 的布尔值。
- 实测确认：`rotate= true / rotateLoop= true` 当开关开启；`rotateLoop=false` 当 `saltFieldRotateLoop` 关闭。

---

## 5. `runOnceMode`（一次性跑完）

约 1858 行：直接 `runDigPool(全部账号, { concurrency, launchGap, stopRef: stopFlag })`，结束后 `closeTokens(全部账号)`。即「关闭轮转模式」时的原有行为——所有勾选账号一次并发刨完。

---

## 6. `runRotateMode`（轮转模式，核心）

约 1871 行。逻辑骨架：

```
若 Date.now() >= endAt → 告警「已过结束时间」并 return

外层 while (!stop && now < endAt):        // 轮次循环
  round++
  内层 while (!stop && now < endAt):      // 单轮内的批次循环
    取一批 batchIds（游标 cursor 循环指向 tokenIds，不跨轮拼接）
    若 batchIds 空 → break
    batchMs = max(1000, min(rotateMinutes*60000, 剩余到 endAt 的毫秒))
    设 batchStop 计时器，rotateMinutes 分钟后 batchStop.value=true
    combinedStop = stopFlag || batchStop
    runDigPool(batchIds, { concurrency, launchGap, stopRef: combinedStop, deferUnstarted: true })
    清除计时器、closeTokens(batchIds)
    若 cursor % 账号数 == 0 → break（本轮所有账号轮完）
    若 stop 或 超时 → break
    batchGap>0 → safeDelay(batchGap)
  本轮完成日志
  若 !rotateLoop → 「只跑一轮」并 break   // 不重头再来
  若 stop 或 超时 → break
  否则日志「重新从第 1 批开始」

结束：closeTokens(全部账号)；未轮到的账号标记 completed（不计失败）
```

要点：
- **批次到点收尾**：每批起一个 `setTimeout` 把 `batchStop.value` 置 `true`，`combinedStop` 组合全局 `stopFlag` 与 `batchStop`，传给本批 `runDigPool` → `saltFieldDigForToken` 的 `stopRef`。账号主循环检测到 `stopFlag.value` 即收尾（1281 行 `while (!stopFlag.value && ...)`），实现「刨 X 分钟→关本批」。
- **轮完重头再来**：`cursor` 在轮次间不重置，靠 `cursor % 账号数 === 0` 判断一轮结束；`rotateLoop=true` 时外层继续下一轮，从第一批重新开始。
- **连接管理**：每批结束 `closeTokens` 关闭本批 WS 并归还连接槽位（`_releaseSlot`），下一批重新建连，避免连接/槽位堆积。
- `deferUnstarted: true`：本批未轮到的账号保持 `waiting`，交下一轮，不计入失败。

---

## 7. `runSaltFieldPool`（并发工作池）

约 1700 行，盐场刨地 / 盐场布阵共用。

- `poolStop = poolOpts.stopRef || shouldStop`。
- `worker` 循环从 `queue` 取号并发执行 `runOne`，`launchGap` 错开启动。
- `workerCount = max(1, min(concurrency, ids.length))`。
- `runOne` 调用 `saltFieldDigForToken(id, token, { stopRef: poolStop, skipWindowCheck: true, ...taskOpts })`，返回的 `ok=true` 包含「批次到点正常收尾」。
- 未跑完的账号：按 `deferUnstarted` 标记 `waiting` 或 `failed`。
- 返回 `{ success, failed, stopped, executed[] }`，`executed` 用于上层精确归还连接槽位。

> 注意：`saltFieldDigForToken` 内部固定 `skipWindowCheck: true`（1726 行），所以每账号的刨地循环**不受活动时间窗限制**；只有 `batchSaltFieldDig` 顶部的早期 `return`（1794）会整体拦截（已被手动按钮的 `skipWindowCheck:true` 绕过）。

---

## 8. `saltFieldDigForToken`（单账号执行 + 刨地循环）

约 940 行。这是真正与游戏服务器 WebSocket 交互的部分。

### 阶段

1. **获取盐场入口**：`legion_getbattlefield`，最多重试 4 次，取出 `sid` / `battlefieldId`。
2. **连接盐场 WS**：`new SaltFieldWSClient(token.token, sid, battlefieldId)` → `init()`。挂载 `messageListener` 解析推送（`battlefield` / `bf` / `tileDataMap` / 行军结束），维护本地快照 `snapshot`。
3. **进场检测**：先 `resolveMyCodeId` 反查「是否已布阵进场」；若已在场内（避免重复 `war_enterbattlefield` 触发 `3000560 ErrorDeploy`）则跳过，否则进场并解析 `roleCodeId`。
4. **布阵**：读取账号「盐场蟠桃阵容」预设（`daily-settings:<tokenId>.saltFieldPeachFormation`，1-6）或跟随当前出战阵容（`presetteam_getinfo`），失败回退吕布单将（`{0:107}`）。已布阵进场则跳过重复布阵（`3000560` 视为已就绪）。
5. **刨地循环**（`opts.lineupOnly===true` 时到此返回——这就是「盐场布阵」任务只做进场+布阵）。

### 刨地主循环（1281 行起）

```js
while (!stopFlag.value && (skipWindowCheck || inSaltFieldWindow()) && digCount < maxDigs /*2000*/) {
  // 1) 角色死亡 → 等待复活（最多 30s），仍不可用则 return false
  // 2) 位置归一化，识别不了位置则 continue
  // 3) 自身行军/战斗中 → 持续发送 war_speedup 加速（2s 频控），每 3s 拉全量，等待就绪
  // 4) 已站在建筑上：
  //    同格有敌人 → war_startbattle 开战
  //    无敌人     → 每 ~1.2s 发 war_startattackbuilding 就地刨地（服务端 1s 频控），占领后跳下一个
  // 5) 离开建筑 → 选目标：
  //    锁敌优先(lockedRoleId) → 否则 planDigTargets 选最优建筑（盐田/矿优先等策略）
  //    无目标 → 拉全量地图、诊断日志、原地等待
  // 6) 行军：war_startmarch 到目标建筑格
  //    到达判定循环（≤90s）：到位即 break；持续加速 + 每 3s 拉全量防通知丢失
  //    未到位 → 临时拉黑该格 60s 换目标
  // 7) 到位后转「持续刨地」分支（下一轮循环会在建筑上就地刨）
}
```

关键细节：
- **死循环防护**：`maxDigs = 2000`（每次发攻击建筑计数一次），到达上限自然退出。
- **状态同步鲁棒性**：`war_endmarchnotify` 可能丢失导致快照卡在 `march`，故每 3s 主动 `war_getbattlefieldinfo` 拉全量纠正；加速 `war_speedup` 有 2s 频控。
- **失败容错**：`3000560(ErrorDeploy)` 一律视为「已布阵/已进场」不中断；行军被拒不拉黑目标而改重新布阵（≤3 次）；连续刨地失败 4 次临时拉黑 60s。
- **目标合法性**：只选「建筑格」派兵，道路/空地派兵会被服务端 `200020` 拒绝，历史上专门修过。

循环正常结束 → `wsClient.disconnect()` 并 `return true`；异常 → 断开并 `return false`。

---

## 9. 「盐场布阵」任务 `batchSaltFieldLineup`

约 2038 行。与 `batchSaltFieldDig` 平行，但**始终校验活动时间窗**（2049 行 `if (!inSaltFieldWindow())` 直接跳过，没有 `skipWindowCheck` 入口——手动按钮传的 `skipWindowCheck:true` 对该函数无效）。按 `concurrency` 切批，每批进场+布阵完成后切下一批，最后 `closeTokens`。内部同样复用 `saltFieldDigForToken(..., { lineupOnly:true })`，只做到「进场+布阵」即返回（见第 8 节阶段 5）。

---

## 10. 辅助函数（`tasksSaltField.js`）

- `inSaltFieldWindow()`（831）：`day===6 && 20:00 ≤ 当前 < 21:00`（周六，使用本机时区）。
- `resolveSaltFieldEndTime(raw)`（842）：把 `"21:00"` / `"21点"` 解析为今天该时刻时间戳，非法回退 21:00。
- `fmtClock(ts)` / `fmtRemain(ms)`：日志用时间格式化。
- `safeDelay`、`callWithRetry`、`closeTokens`：延迟、带重试的命令调用、连接释放。

---

## 11. 已知问题与已做修复

### 问题：手动「盐场刨地」在非活动时段被静默跳过，表现为「轮跑设置没生效」
`batchSaltFieldDig` 顶部（1794）对非 `skipWindowCheck` 调用会在非周六 20:00-21:00 直接 `return`。原本手动「盐场刨地」按钮未传 `skipWindowCheck`，而「盐场布阵」按钮传了——两边行为不一致。用户在非活动时段点「盐场刨地」测试轮转设置时任务被静默跳过，看起来像「设置的轮跑没生效」。

### 修复（`BatchDailyTasks.vue` 手动按钮）
```js
@click="executeManualTaskWithRecord('batchSaltFieldDig', '盐场刨地', () => batchSaltFieldDig({ skipWindowCheck: true }))"
```
与「盐场布阵」按钮保持一致，使轮转/并发/延迟设置随时可验证生效（正式活动时段执行效果不变）。

### 排查确认（轮转逻辑本身正确）
- 设置绑定、`autoSaveBatchSettings`、`loadBatchSettings` 持久化一致；
- `rotate`/`rotateLoop` 取值经 Node 实测正确；
- `runRotateMode` 轮次推进（游标、`cursor % 账号数===0`、定时收尾）逐行推演正确；
- `saltFieldDigForToken` 主循环尊重 `stopFlag.value`，批次到点能正确收尾；
- 手动/定时路径最终都无参调用 `batchSaltFieldDig()`，`rotate` 正确回退到设置。

### 仍需注意
1. 「轮转模式」是**总开关**（默认关）。仅开「轮完重头再来」而没开「轮转模式」不会轮转。
2. `inSaltFieldWindow()` 用**本机时区**判断「北京时间」，时区不对的活动时段内也可能误判跳过（定时任务路径不传 `skipWindowCheck`，会受影响）。如需在非常规时区稳定运行，建议改为显式换算北京时间。
