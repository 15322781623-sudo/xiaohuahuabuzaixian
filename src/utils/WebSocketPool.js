/**
 * WebSocket连接池管理器 - 信号量模式
 * 
 * 核心功能：
 * 1. 限制同时存在的WebSocket连接数量（可配置）
 * 2. 超出限制的Token排队等待
 * 3. 连接释放时自动通知等待队列中的下一个Token
 * 
 * 设计说明：
 * - 本类作为并发控制信号量，不直接管理WebSocket连接的生命周期
 * - WebSocket连接的创建/关闭由调用方（ensureConnection等）负责
 * - 每个acquire必须有对应的release，通常在finally块中完成
 */

export class WebSocketPool {
  constructor(options = {}) {
    // 配置参数
    this.poolSize = options.poolSize || 20
    this.connectionInterval = options.connectionInterval || 0  // 连接间隔时间（ms），0表示不限制

    // 状态
    this.activeCount = 0
    this.isShuttingDown = false
    this.lastConnectionTime = 0

    // 等待队列
    this.waitingQueue = []

    // ✅ 槽位持有者列表：acquire 时压入、release 时移除。
    //    用于让 release 幂等 —— 同一个槽位被释放两次（ensureConnection 失败时已释放一次，
    //    任务函数的 finally 又释放一次；25 分钟强制超时分支同理）会把 activeCount 打低，
    //    实际并发悄悄超过 poolSize，服务端开始拒连，表现为「后面的账号一批批连不上被跳过」。
    this.activeOwners = []

    // ✅ 槽位获取时间戳（与 activeOwners 同步增删）：用于「僵尸槽位」自愈。
    //    典型故障：某处调用 ensureConnection 后既没释放也没抛错（漏写 finally），
    //    该槽位将永久占用，池子被逐步耗尽后所有账号都卡在
    //    「等待连接槽位超时（60秒）」，且只有刷新页面（内存状态重置）才能恢复。
    //    这里记录每个槽位的获取时刻，超过 staleSlotMs 未被归还即视为泄漏并自动回收。
    this.activeSlotTimes = []
    // 单个槽位最长允许占用时长。批量任务里单账号最长执行 25 分钟（含卡点等待），
    // 这里给到 40 分钟上限，超过即判定为泄漏，避免误杀正常长任务。
    this.staleSlotMs = options.staleSlotMs || 40 * 60 * 1000

    // 统计信息
    this.stats = {
      totalAcquired: 0,
      totalReleased: 0,
      totalWaiting: 0,
      totalFailed: 0,
      maxWaitTime: 0,
      avgWaitTime: 0,
      totalWaitTime: 0
    }
  }

  /**
   * ✅ 回收「僵尸槽位」：持有时间超过 staleSlotMs 仍未归还的槽位。
   *
   * 背景：只要有一处调用 ensureConnection 后既没释放也没抛错（漏写 finally），
   * 该槽位就永久占用。池子被逐步耗尽后，所有账号都会卡在
   * 「等待连接槽位超时（60秒）」，而且只有刷新页面才能恢复——
   * 因为刷新会重建 pool 实例、把内存计数清零。
   *
   * 这里在每次 acquire 前做一次惰性检查：把超时的槽位释放掉并唤醒等待者，
   * 使故障可以自愈，无需用户手动刷新。
   *
   * @returns {number} 本次回收的槽位数
   */
  reclaimStaleSlots() {
    if (this.activeOwners.length === 0) return 0
    const now = Date.now()
    // 倒序遍历，便于安全 splice
    for (let i = this.activeOwners.length - 1; i >= 0; i--) {
      const acquiredAt = this.activeSlotTimes[i]
      if (typeof acquiredAt !== 'number' || now - acquiredAt <= this.staleSlotMs) continue
      const owner = this.activeOwners[i]
      this.activeOwners.splice(i, 1)
      this.activeSlotTimes.splice(i, 1)
      if (this.activeCount > 0) this.activeCount--
      this.stats.totalReleased++
      this.stats.totalStaleReclaimed = (this.stats.totalStaleReclaimed || 0) + 1
      console.warn(
        `[连接池] 回收僵尸槽位 owner=${owner || '(unknown)'}，已占用 ${Math.round((now - acquiredAt) / 60000)} 分钟未释放`,
      )
      // 回收一个就唤醒一个等待者
      this._wakeNextWaiter()
    }
    return this.stats.totalStaleReclaimed || 0
  }

  /**
   * 唤醒等待队列中的下一个有效等待者（跳过已超时的）
   * @returns {boolean} 是否成功唤醒
   */
  _wakeNextWaiter() {
    while (this.waitingQueue.length > 0) {
      const waiting = this.waitingQueue.shift()
      if (waiting.timerId) clearTimeout(waiting.timerId)
      if (waiting.heartbeatId) clearInterval(waiting.heartbeatId)
      // 已超时的等待者直接拒绝，继续试下一个
      if (Date.now() - waiting.startTime > waiting.timeout) {
        this.stats.totalFailed++
        waiting.reject(new Error(`等待连接槽位超时（${waiting.timeout / 1000}秒）`))
        continue
      }
      this.activeCount++
      this.activeOwners.push(waiting.tokenId ?? null)
      this.activeSlotTimes.push(Date.now())
      this.stats.totalAcquired++
      const waitTime = Date.now() - waiting.startTime
      this.stats.totalWaitTime += waitTime
      if (waitTime > this.stats.maxWaitTime) this.stats.maxWaitTime = waitTime
      this.stats.avgWaitTime = this.stats.totalWaitTime / this.stats.totalAcquired
      waiting.resolve()
      return true
    }
    return false
  }

  /**
   * 获取一个可用槽位（信号量 acquire）
   * 如果已达上限则排队等待，直到有槽位释放
   * @param {string} tokenId - Token ID（用于日志追踪）
   * @param {number} timeout - 超时时间（ms），默认60秒
   * @returns {Promise<void>}
   */
  async acquire(tokenId, timeout = 60000) {
    if (this.isShuttingDown) {
      throw new Error('连接池正在关闭，无法获取新连接')
    }

    // ✅ 先做一次僵尸槽位回收：若此前有调用方漏还槽位，这里能自动修复，
    //    不必等用户刷新页面。放在 acquire 入口是为了保证「卡住之后的下一次获取」即可自愈。
    this.reclaimStaleSlots()

    const startTime = Date.now()

    return new Promise((resolve, reject) => {
      const tryAcquire = async () => {
        // 检查是否达到上限
        if (this.activeCount >= this.poolSize) {
          return null // 需要等待
        }

        // ✅ 先「占位」再去等连接间隔：
        //    原实现是先检查 activeCount、再 await 建连间隔、最后才 activeCount++。
        //    由于 await 期间其它并发调用也会通过同一个上限检查，
        //    N 个并发 acquire 会在同一刻全部判定「没满」，各自 await 之后各自自增，
        //    实际并发可远超 poolSize（批量页配置 connectionInterval=300 时最明显）。
        //    后果是服务端限流/拒连，表现为「前几个连上，后面成批连接超时」。
        //    这里改为先自增占位，再按间隔顺序放行，保证 activeCount 永不超过 poolSize。
        this.activeCount++
        this.activeOwners.push(tokenId ?? null)
        this.activeSlotTimes.push(Date.now())
        this.stats.totalAcquired++

        // 连接间隔控制（避免同时创建太多连接）
        if (this.connectionInterval > 0) {
          const now = Date.now()
          const timeSinceLastConnection = now - this.lastConnectionTime
          if (timeSinceLastConnection < this.connectionInterval) {
            const waitTime = this.connectionInterval - timeSinceLastConnection
            this.lastConnectionTime = now + waitTime
            await new Promise(r => setTimeout(r, waitTime))
          } else {
            this.lastConnectionTime = now
          }
        }

        const waitTime = Date.now() - startTime
        this.stats.totalWaitTime += waitTime
        if (waitTime > this.stats.maxWaitTime) {
          this.stats.maxWaitTime = waitTime
        }
        this.stats.avgWaitTime = this.stats.totalWaitTime / this.stats.totalAcquired

        return true
      }

      // 立即尝试获取
      tryAcquire()
        .then(result => {
          if (result) {
            resolve()
          } else {
            // 达到上限，加入等待队列
            const waiter = {
              tokenId,
              resolve,
              reject,
              startTime,
              timeout,
              timerId: null,
              heartbeatId: null,
            }
            // ✅ 超时定时器，防止无 release 时等待者永久挂起
            waiter.timerId = setTimeout(() => {
              const idx = this.waitingQueue.indexOf(waiter)
              if (idx !== -1) {
                this.waitingQueue.splice(idx, 1)
                if (waiter.heartbeatId) clearInterval(waiter.heartbeatId)
                this.stats.totalFailed++
                reject(new Error(`等待连接槽位超时（${timeout / 1000}秒）`))
              }
            }, timeout)

            // ✅ 自愈心跳：排队期间每 5 秒主动检查一次是否有可回收的僵尸槽位。
            //    没有这个心跳时，若槽位全部被泄漏（且无人调用 release），
            //    等待者只能干等到 60 秒超时，用户看到的就是「一直连不上，刷新才好」。
            //    有它之后，最迟约 40 分钟（staleSlotMs）会自动恢复；正常任务不受影响。
            waiter.heartbeatId = setInterval(() => {
              if (this.waitingQueue.indexOf(waiter) === -1) {
                if (waiter.heartbeatId) clearInterval(waiter.heartbeatId)
                return
              }
              this.reclaimStaleSlots()
            }, 5000)

            this.waitingQueue.push(waiter)
            this.stats.totalWaiting++
          }
        })
        .catch(error => {
          this.stats.totalFailed++
          reject(error)
        })
    })
  }

  /**
   * 释放一个槽位（信号量 release）
   * 如果有等待中的任务，自动唤醒下一个
   *
   * ⚠️ 关于 tokenId 参数：
   *   理想情况下每次 release 都应带上与 acquire 相同的 owner，做到精确匹配。
   *   但历史实现里大量调用方（tasksBottle / tasksItem / tasksStore 等 90+ 处）
   *   写的是 `releaseConnectionSlot()` 不带参数。这类调用若严格按 owner 匹配会
   *   全部匹配失败 → 槽位永不释放 → 池子被第一批占满，第二批起全部
   *   报「等待连接槽位超时」。为兼容这种写法，`release()` 在未传 tokenId 时
   *   退化为「释放任意一个槽位」，保证计数一定能回落。
   *
   * @param {string} tokenId - Token ID（用于日志追踪）；不传则释放任一槽位
   */
  release(tokenId) {
    const hasOwner = tokenId !== undefined && tokenId !== null
    const owner = hasOwner ? tokenId : null
    let idx = hasOwner ? this.activeOwners.lastIndexOf(owner) : -1

    if (idx === -1) {
      if (hasOwner) {
        // 指定了 owner 但找不到持有记录：
        // 说明该槽位已在此前释放过（重复释放），不能再递减计数，否则并发上限形同虚设。
        return
      }
      // ✅ 未指定 owner（历史调用写法）：释放任意一个槽位。
      //    这是「按数量归还」语义，与 acquire 时的「按数量占用」对称，
      //    能兜住所有忘记传 tokenId 的调用点，避免池子被永久占满。
      if (this.activeOwners.length === 0) return
      idx = this.activeOwners.length - 1
    }

    this.activeOwners.splice(idx, 1)
    // 时间戳与持有者同步移除，保证两个数组一一对应
    if (this.activeSlotTimes.length > idx) this.activeSlotTimes.splice(idx, 1)
    if (this.activeCount > 0) {
      this.activeCount--
    }
    this.stats.totalReleased++

    // 如果有等待的token，唤醒下一个
    // ✅ 复用 _wakeNextWaiter：它会跳过已超时的等待者，避免队首过期时槽位被丢弃
    this._wakeNextWaiter()
  }

  /**
   * 清理连接池，拒绝所有等待中的请求
   */
  async cleanup() {
    this.isShuttingDown = true

    // 拒绝所有等待的任务
    while (this.waitingQueue.length > 0) {
      const waiting = this.waitingQueue.shift()
      if (waiting.timerId) clearTimeout(waiting.timerId)
      if (waiting.heartbeatId) clearInterval(waiting.heartbeatId)
      waiting.reject(new Error('连接池已清理'))
    }

    this.activeCount = 0
    this.activeOwners = []
    this.activeSlotTimes = []
    this.isShuttingDown = false
  }

  /**
   * 动态更新连接池大小
   */
  setPoolSize(size) {
    this.poolSize = size
  }

  /**
   * 获取连接池状态
   */
  getStatus() {
    const now = Date.now()
    // 当前占用最久的槽位已持有多少毫秒（用于排查「槽位被谁长期占着」）
    let oldestHeldMs = 0
    for (const t of this.activeSlotTimes) {
      if (typeof t === 'number') {
        const held = now - t
        if (held > oldestHeldMs) oldestHeldMs = held
      }
    }
    return {
      poolSize: this.poolSize,
      activeConnections: this.activeCount,
      waitingTasks: this.waitingQueue.length,
      oldestHeldMs,
      activeOwners: [...this.activeOwners],
      stats: {
        ...this.stats,
        maxWaitTime: `${this.stats.maxWaitTime.toFixed(0)}ms`,
        avgWaitTime: `${this.stats.avgWaitTime.toFixed(0)}ms`,
        totalStaleReclaimed: this.stats.totalStaleReclaimed || 0,
      }
    }
  }

  /**
   * 打印连接池状态
   */
  printStatus() {
    const status = this.getStatus()
    console.log(`
[连接池状态]
连接池大小: ${status.poolSize}
活跃连接: ${status.activeConnections}
等待任务: ${status.waitingTasks}
总获取: ${status.stats.totalAcquired} | 总释放: ${status.stats.totalReleased}
总等待: ${status.stats.totalWaiting} | 总失败: ${status.stats.totalFailed}
最大等待: ${status.stats.maxWaitTime} | 平均等待: ${status.stats.avgWaitTime}
`)
  }
}
