/**
 * 消耗活动管理器
 * 处理宝箱、钓鱼、招募、火把等消耗活动的批量执行
 * 包含宝箱积分计算功能
 * 
 * 重构说明：将前端的业务逻辑和配置数据移至此处
 */

class ConsumeActivityManager {
  constructor() {
    // 消耗活动任务名称映射
    this.taskNames = {
      1: '招募',
      2: '宝箱',
      3: '鱼竿',
      4: '盐罐',
      5: '金砖'
    };

    // 消耗活动任务档位配置 (参考 ConsumptionTask.ts)
    this.missionTypes = {
      1: [ // 招募
        { num: 80 }, { num: 160 }, { num: 240 }, { num: 320 }, { num: 400 },
        { num: 560 }, { num: 720 }, { num: 880 }, { num: 1040 }, { num: 1200 },
        { num: 1440 }, { num: 1680 }, { num: 1920 }, { num: 2160 }, { num: 2400 },
        { num: 2720 }, { num: 3040 }, { num: 3360 }, { num: 3680 }, { num: 4000 }
      ],
      2: [ // 宝箱
        { num: 2000 }, { num: 4000 }, { num: 6000 }, { num: 8000 }, { num: 10000 },
        { num: 14000 }, { num: 18000 }, { num: 22000 }, { num: 26000 }, { num: 30000 },
        { num: 36000 }, { num: 42000 }, { num: 48000 }, { num: 54000 }, { num: 60000 },
        { num: 68000 }, { num: 76000 }, { num: 84000 }, { num: 92000 }, { num: 100000 }
      ],
      3: [ // 鱼竿
        { num: 25 }, { num: 50 }, { num: 75 }, { num: 125 }, { num: 175 },
        { num: 225 }, { num: 300 }, { num: 375 }, { num: 450 }, { num: 525 },
        { num: 625 }, { num: 725 }, { num: 825 }, { num: 925 }, { num: 1050 },
        { num: 1175 }, { num: 1300 }, { num: 1450 }, { num: 1600 }, { num: 1750 }
      ],
      4: [ // 盐罐
        { num: 3 }, { num: 6 }, { num: 9 }, { num: 12 }, { num: 15 },
        { num: 18 }, { num: 21 }, { num: 24 }, { num: 27 }, { num: 30 },
        { num: 33 }, { num: 36 }, { num: 39 }, { num: 42 }, { num: 45 },
        { num: 48 }, { num: 51 }, { num: 54 }, { num: 57 }, { num: 60 }
      ],
      5: [ // 金砖
        { num: 10000 }, { num: 20000 }, { num: 30000 }, { num: 40000 }, { num: 50000 },
        { num: 70000 }, { num: 90000 }, { num: 110000 }, { num: 130000 }, { num: 150000 },
        { num: 180000 }, { num: 210000 }, { num: 240000 }, { num: 270000 }, { num: 300000 },
        { num: 340000 }, { num: 380000 }, { num: 420000 }, { num: 460000 }, { num: 500000 }
      ]
    };

    // 消耗活动奖励配置 (每档奖励的普通道具数量)
    this.rewardConfigs = {
      1: [ // 招募
        { num: 8 }, { num: 8 }, { num: 8 }, { num: 8 }, { num: 8 },
        { num: 16 }, { num: 16 }, { num: 16 }, { num: 16 }, { num: 16 },
        { num: 24 }, { num: 24 }, { num: 24 }, { num: 24 }, { num: 24 },
        { num: 32 }, { num: 32 }, { num: 32 }, { num: 32 }, { num: 32 }
      ],
      2: [ // 宝箱
        { num: 4 }, { num: 4 }, { num: 4 }, { num: 4 }, { num: 4 },
        { num: 8 }, { num: 8 }, { num: 8 }, { num: 8 }, { num: 8 },
        { num: 12 }, { num: 12 }, { num: 12 }, { num: 12 }, { num: 12 },
        { num: 16 }, { num: 16 }, { num: 16 }, { num: 16 }, { num: 16 }
      ],
      3: [ // 鱼竿
        { num: 4 }, { num: 4 }, { num: 4 }, { num: 8 }, { num: 8 },
        { num: 8 }, { num: 12 }, { num: 12 }, { num: 12 }, { num: 12 },
        { num: 16 }, { num: 16 }, { num: 16 }, { num: 16 }, { num: 20 },
        { num: 20 }, { num: 20 }, { num: 24 }, { num: 24 }, { num: 24 }
      ],
      4: [ // 盐罐
        { num: 1 }, { num: 1 }, { num: 1 }, { num: 1 }, { num: 1 },
        { num: 1 }, { num: 1 }, { num: 1 }, { num: 1 }, { num: 1 },
        { num: 1 }, { num: 1 }, { num: 1 }, { num: 1 }, { num: 1 },
        { num: 1 }, { num: 1 }, { num: 1 }, { num: 1 }, { num: 1 }
      ],
      5: [ // 金砖
        { num: 3 }, { num: 3 }, { num: 3 }, { num: 3 }, { num: 3 },
        { num: 6 }, { num: 6 }, { num: 6 }, { num: 6 }, { num: 6 },
        { num: 9 }, { num: 9 }, { num: 9 }, { num: 9 }, { num: 9 },
        { num: 12 }, { num: 12 }, { num: 12 }, { num: 12 }, { num: 12 }
      ]
    };

    // 消耗活动配置
    this.config = {
      globalDelay: 500,  // 全局延迟（ms）
      upgradeStarDelay: 1200,  // 升星任务专用延迟（ms）
      
      // 宝箱类型配置（包含积分比例）
      chestTypes: {
        2001: { name: '木质宝箱', itemId: 2001, pointRatio: 1 },
        2002: { name: '青铜宝箱', itemId: 2002, pointRatio: 10 },
        2003: { name: '黄金宝箱', itemId: 2003, pointRatio: 20 },
        2004: { name: '铂金宝箱', itemId: 2004, pointRatio: 50 },
        2005: { name: '钻石宝箱', itemId: 2005, pointRatio: 0 }
      },
      
      // 宝箱积分奖励阶梯（每达到一个阶梯奖励100分）
      pointMilestones: [1000, 2000, 4000, 6000, 8000],
      
      // 宝箱积分奖励配置（按顺序循环）
      pointRewards: [
        { label: '青铜宝箱', value: 10, reward: 10 },
        { label: '青铜宝箱', value: 20, reward: 10 },
        { label: '黄金宝箱', value: 30, reward: 20 },
        { label: '铂金宝箱', value: 40, reward: 50 },
        { label: '铂金宝箱', value: 80, reward: 50 },
        { label: '铂金宝箱', value: 100, reward: 50 },
        { label: '黄金宝箱', value: 70, reward: 20 },
        { label: '铂金宝箱', value: 50, reward: 50 },
        { label: '钻石宝箱', value: 100, reward: 0 }
      ],
      
      // 钓鱼类型配置
      fishingTypes: {
        1: { name: '普通鱼竿', type: 1, itemId: 1011 },
        2: { name: '黄金鱼竿', type: 2, itemId: 1012 }
      },
      
      // 招募类型配置
      recruitTypes: {
        3: { name: '免费招募', recruitType: 3 },
        1: { name: '付费招募', recruitType: 1, itemId: 1001 }
      },
      
      // 火把类型配置
      torchTypes: {
        1008: { name: '普通火把', itemId: 1008 },
        1009: { name: '青铜火把', itemId: 1009 },
        1010: { name: '咸神火把', itemId: 1010 }
      },
      
      // 升星配置
      upgradeStarConfig: {
        globalDelay: 300,           // 升星操作延迟（ms）
        maxAttemptsPerHero: 30,     // 每个英雄最大升星尝试次数
        maxBookUpgradeAttempts: 30, // 图鉴升星最大尝试次数
        fishUpgradeDelay: 200,      // 鱼灵升星延迟（ms）
        maxStarLevel: 30,           // 最大星级
        forbiddenHeroIds: [223, 304, 305, 310], // 禁止升星的英雄ID
        // 升星消耗碎片数量（按星级索引）
        fallbackStarSpend: [8,8,8,8,8,40,40,40,40,40,80,80,80,80,80,200,200,200,200,200,400,400,400,400,400,400,400,400,400,400],
        // 英雄ID范围
        heroIdRanges: {
          purple: { start: 101, end: 120, synthesizeFragments: 8 },   // 紫将
          orange: { start: 201, end: 228, synthesizeFragments: 4 },   // 橙将
          red: { start: 301, end: 314, synthesizeFragments: 1 }       // 红将
        }
      }
    };
    
    // 任务指令映射
    this.taskCommands = {
      chest: {
        cmd: 'item_openbox',
        getParams: (typeId, quantity) => ({ itemId: parseInt(typeId), number: quantity })
      },
      fishing: {
        cmd: 'artifact_lottery',
        getParams: (typeId, quantity) => ({ lotteryNumber: quantity, newFree: true, type: parseInt(typeId) })
      },
      recruit: {
        cmd: 'hero_recruit',
        getParams: (typeId, quantity) => ({ byClub: false, recruitNumber: quantity, recruitType: parseInt(typeId) })
      },
      torch: {
        cmd: 'item_consume',
        getParams: (typeId, quantity) => ({ itemId: parseInt(typeId), quantity: quantity })
      },
      // 升星相关指令
      heroSynthetic: {
        cmd: 'hero_synthetic',
        getParams: (itemId) => ({ itemId: parseInt(itemId) })
      },
      heroUpgradeStar: {
        cmd: 'hero_heroupgradestar',
        getParams: (heroId) => ({ heroId: parseInt(heroId) })
      },
      bookUpgrade: {
        cmd: 'book_upgrade',
        getParams: (heroId) => ({ heroId: parseInt(heroId) })
      },
      bookClaimReward: {
        cmd: 'book_claimpointreward',
        getParams: () => ({})
      },
      artifactUpgradeStar: {
        cmd: 'artifact_upgradestar',
        getParams: (heroId, itemId) => ({ heroId: parseInt(heroId), itemId: parseInt(itemId) })
      },
      bookUpgradeArtifact: {
        cmd: 'book_upgradeartifact',
        getParams: (artifactId) => ({ artifactId: parseInt(artifactId) })
      }
    };
    
    // 任务状态管理（按用户ID）
    this.taskStates = new Map();
  }
  
  /**
   * 获取消耗活动配置
   */
  getConfig() {
    return {
      success: true,
      config: this.config
    };
  }
  
  /**
   * 更新全局延迟设置
   */
  updateDelay(userId, delay, type = 'global') {
    const delayValue = Math.max(0, parseInt(delay) || 0);
    
    if (type === 'upgrade') {
      this.config.upgradeStarDelay = delayValue;
    } else {
      this.config.globalDelay = delayValue;
    }
    
    return {
      success: true,
      delay: delayValue,
      type: type
    };
  }
  
  /**
   * 获取用户任务状态
   */
  getTaskState(userId) {
    if (!this.taskStates.has(userId)) {
      this.taskStates.set(userId, {
        isRunning: false,
        isPaused: false,
        isStopped: false,
        currentTask: null,
        logs: []
      });
    }
    return this.taskStates.get(userId);
  }
  
  /**
   * 暂停任务
   */
  pauseTask(userId) {
    const state = this.getTaskState(userId);
    state.isPaused = !state.isPaused;
    return {
      success: true,
      isPaused: state.isPaused
    };
  }
  
  /**
   * 停止任务
   */
  stopTask(userId) {
    const state = this.getTaskState(userId);
    state.isStopped = true;
    state.isPaused = false;
    state.isRunning = false;
    state.currentTask = null;
    return {
      success: true,
      message: '任务已停止'
    };
  }
  
  /**
   * 获取任务执行参数
   * @param {string} moduleType - 模块类型：chest/fishing/recruit/torch
   * @param {string} typeId - 类型ID
   * @param {number} quantity - 数量
   */
  getTaskParams(moduleType, typeId, quantity) {
    const taskConfig = this.taskCommands[moduleType];
    if (!taskConfig) {
      return { success: false, error: '无效的模块类型' };
    }
    
    // 确保 typeId 和 quantity 是正确的类型
    const numTypeId = parseInt(typeId) || 0;
    const numQuantity = parseInt(quantity) || 0;
    
    if (numQuantity <= 0) {
      return { success: false, error: '数量必须大于0' };
    }
    
    // 获取类型配置
    let typeConfig;
    switch (moduleType) {
      case 'chest':
        typeConfig = this.config.chestTypes[numTypeId];
        break;
      case 'fishing':
        typeConfig = this.config.fishingTypes[numTypeId];
        break;
      case 'recruit':
        typeConfig = this.config.recruitTypes[numTypeId];
        break;
      case 'torch':
        typeConfig = this.config.torchTypes[numTypeId];
        break;
    }
    
    if (!typeConfig) {
      return { success: false, error: '无效的类型ID' };
    }
    
    // 计算执行次数和每次数量
    let execCount, singleQty;
    if (numQuantity <= 10) {
      execCount = 1;
      singleQty = numQuantity;
    } else {
      execCount = Math.floor(numQuantity / 10);
      singleQty = 10;
      if (numQuantity % 10 > 0) {
        execCount++;
      }
    }
    
    const result = {
      success: true,
      cmd: taskConfig.cmd,
      name: typeConfig.name,
      moduleType: moduleType,
      typeId: numTypeId,  // 确保是数字类型
      itemId: typeConfig.itemId,  // 已经是数字类型
      execCount: execCount,
      singleQty: singleQty,
      totalQty: numQuantity,  // 确保是数字类型
      getParams: (qty) => taskConfig.getParams(numTypeId, qty),
      delay: this.config.globalDelay
    };
    
    return result;
  }
  
  /**
   * 获取升星任务参数
   * 返回升星任务所需的配置和指令信息
   */
  getUpgradeStarParams() {
    const config = this.config.upgradeStarConfig;
    const ranges = config.heroIdRanges;
    
    // 生成英雄ID列表（排除禁止升星的英雄）
    const heroIds = [
      ...Array.from({length: ranges.purple.end - ranges.purple.start + 1}, (_, i) => ranges.purple.start + i),
      ...Array.from({length: ranges.orange.end - ranges.orange.start + 1}, (_, i) => ranges.orange.start + i),
      ...Array.from({length: ranges.red.end - ranges.red.start + 1}, (_, i) => ranges.red.start + i)
    ].filter(id => !config.forbiddenHeroIds.includes(id));
    
    return {
      success: true,
      heroIds: heroIds,
      config: {
        globalDelay: config.globalDelay,
        maxAttemptsPerHero: config.maxAttemptsPerHero,
        maxBookUpgradeAttempts: config.maxBookUpgradeAttempts,
        fishUpgradeDelay: config.fishUpgradeDelay,
        maxStarLevel: config.maxStarLevel,
        forbiddenHeroIds: config.forbiddenHeroIds,
        fallbackStarSpend: config.fallbackStarSpend,
        heroIdRanges: ranges
      },
      commands: {
        heroSynthetic: this.taskCommands.heroSynthetic.cmd,
        heroUpgradeStar: this.taskCommands.heroUpgradeStar.cmd,
        bookUpgrade: this.taskCommands.bookUpgrade.cmd,
        bookClaimReward: this.taskCommands.bookClaimReward.cmd,
        artifactUpgradeStar: this.taskCommands.artifactUpgradeStar.cmd,
        bookUpgradeArtifact: this.taskCommands.bookUpgradeArtifact.cmd
      }
    };
  }
  
  /**
   * 获取升星任务指令参数
   * @param {string} taskType - 任务类型：heroSynthetic/heroUpgradeStar/bookUpgrade/bookClaimReward/artifactUpgradeStar/bookUpgradeArtifact
   * @param {Object} params - 参数对象
   */
  getUpgradeTaskParams(taskType, params = {}) {
    const taskConfig = this.taskCommands[taskType];
    if (!taskConfig) {
      return { success: false, error: '无效的升星任务类型' };
    }
    
    let cmdParams;
    switch (taskType) {
      case 'heroSynthetic':
        cmdParams = taskConfig.getParams(params.itemId);
        break;
      case 'heroUpgradeStar':
      case 'bookUpgrade':
        cmdParams = taskConfig.getParams(params.heroId);
        break;
      case 'bookClaimReward':
        cmdParams = taskConfig.getParams();
        break;
      case 'artifactUpgradeStar':
        cmdParams = taskConfig.getParams(params.heroId, params.itemId);
        break;
      case 'bookUpgradeArtifact':
        cmdParams = taskConfig.getParams(params.artifactId);
        break;
      default:
        return { success: false, error: '未知的任务类型' };
    }
    
    return {
      success: true,
      cmd: taskConfig.cmd,
      params: cmdParams,
      delay: this.config.upgradeStarConfig.globalDelay
    };
  }
  
  /**
   * 获取物品数量（从角色数据中提取）
   */
  getItemCount(items, itemId) {
    if (!items) return 0;
    
    // 数组结构
    if (Array.isArray(items)) {
      const found = items.find(it => 
        Number(it.id ?? it.itemId) === itemId
      );
      if (!found) return 0;
      return Number(found.num ?? found.count ?? found.quantity ?? 0);
    }
    
    // 对象结构
    const node = items[String(itemId)] ?? items[itemId];
    if (node == null) {
      const match = Object.values(items).find(
        (v) => Number(v?.itemId ?? v?.id) === itemId
      );
      if (match) return Number(match.num ?? match.count ?? match.quantity ?? 0);
      return 0;
    }
    
    if (typeof node === 'number') return Number(node);
    if (typeof node === 'object') return Number(node.num ?? node.count ?? node.quantity ?? 0);
    return Number(node) || 0;
  }
  
  /**
   * 从角色数据中获取所有资源数量
   * @deprecated 使用 getResourceCounts 代替
   */
  getAllResourceQuantities(roleData) {
    const items = roleData?.role?.items || roleData?.items || roleData?.itemList || roleData?.bag?.items || roleData?.inventory || null;
    
    return {
      // 宝箱
      chest_2001: this.getItemCount(items, 2001),
      chest_2002: this.getItemCount(items, 2002),
      chest_2003: this.getItemCount(items, 2003),
      chest_2004: this.getItemCount(items, 2004),
      chest_2005: this.getItemCount(items, 2005),
      
      // 鱼竿
      fishing_1: this.getItemCount(items, 1011),
      fishing_2: this.getItemCount(items, 1012),
      
      // 招募令
      recruit_1: this.getItemCount(items, 1001),
      recruit_3: roleData?.recruit?.freeRecruitNum || 0,
      
      // 火把
      torch_1008: this.getItemCount(items, 1008),
      torch_1009: this.getItemCount(items, 1009),
      torch_1010: this.getItemCount(items, 1010)
    };
  }

  /**
   * 获取所有资源数量（符合设计文档规范）
   * @param {Object} roleData - 角色数据
   * @returns {Object} 资源数量数据，按类型分组
   */
  getResourceCounts(roleData) {
    const items = roleData?.role?.items || roleData?.items || roleData?.itemList || roleData?.bag?.items || roleData?.inventory || null;
    
    return {
      success: true,
      data: {
        // 宝箱数量
        chests: {
          2001: this.getItemCount(items, 2001),  // 木质宝箱
          2002: this.getItemCount(items, 2002),  // 青铜宝箱
          2003: this.getItemCount(items, 2003),  // 黄金宝箱
          2004: this.getItemCount(items, 2004),  // 铂金宝箱
          2005: this.getItemCount(items, 2005)   // 钻石宝箱
        },
        // 鱼竿数量
        fishing: {
          1011: this.getItemCount(items, 1011),  // 普通鱼竿
          1012: this.getItemCount(items, 1012)   // 黄金鱼竿
        },
        // 招募相关
        recruit: {
          1001: this.getItemCount(items, 1001),  // 招募令
          freeNum: roleData?.recruit?.freeRecruitNum || 0  // 免费招募次数
        },
        // 火把数量
        torch: {
          1008: this.getItemCount(items, 1008),  // 普通火把
          1009: this.getItemCount(items, 1009),  // 青铜火把
          1010: this.getItemCount(items, 1010)   // 咸神火把
        },
        // 消耗活动道具
        consumeItems: {
          5261: this.getItemCount(items, 5261),  // 普通道具
          5262: this.getItemCount(items, 5262),  // 金道具
          5278: this.getItemCount(items, 5278),  // 消耗助威道具道具
          5279: this.getItemCount(items, 5279),  // 消耗活动道具（可打开）
          5280: this.getItemCount(items, 5280)   // 活动金道具
        }
      }
    };
  }
  
  /**
   * 添加任务日志
   */
  addLog(userId, message, type = 'info') {
    const state = this.getTaskState(userId);
    const log = {
      time: new Date().toISOString(),
      message: message,
      type: type
    };
    state.logs.push(log);
    
    // 只保留最近100条日志
    if (state.logs.length > 100) {
      state.logs = state.logs.slice(-100);
    }
    
    return log;
  }
  
  /**
   * 获取任务日志
   */
  getLogs(userId, limit = 50) {
    const state = this.getTaskState(userId);
    return {
      success: true,
      logs: state.logs.slice(-limit)
    };
  }
  
  /**
   * 清空任务日志
   */
  clearLogs(userId) {
    const state = this.getTaskState(userId);
    state.logs = [];
    return { success: true };
  }

  /**
   * 计算宝箱总积分
   * @param {Object} chestCounts - 各类宝箱数量 { 2001: 数量, 2002: 数量, ... }
   * @param {string} mode - 计算模式: 'all'(全开), 'noWood'(不开木质), 'noPlat'(不开铂金)
   * @returns {number} 总积分
   */
  calculateTotalPoints(chestCounts, mode = 'all') {
    let total = 0;
    for (const [itemId, count] of Object.entries(chestCounts)) {
      // 根据模式跳过特定宝箱
      if (mode === 'noWood' && itemId === '2001') continue;
      if (mode === 'noPlat' && itemId === '2004') continue;
      
      const config = this.config.chestTypes[itemId];
      if (config && config.pointRatio) {
        total += (count || 0) * config.pointRatio;
      }
    }
    return total;
  }

  /**
   * 递归计算宝箱积分和钻石宝箱（参考星驰.js的BoxCalculator逻辑）
   * @param {number} points - 当前积分
   * @param {number} required - 当前档位所需积分
   * @param {string} boxType - 当前档位宝箱类型
   * @param {boolean} skipPlatinum - 是否跳过铂金宝箱奖励
   * @param {number} diamondBoxes - 累计钻石宝箱数
   * @param {number} totalEarnedPoints - 累计获得的奖励积分
   * @returns {Object} 计算结果
   */
  calculateRecursive(points, required, boxType, skipPlatinum = false, diamondBoxes = 0, totalEarnedPoints = 0) {
    const stagesConfig = {
      values: [10, 20, 30, 40, 80, 100, 70, 50, 100],
      boxes: ['青铜宝箱', '青铜宝箱', '黄金宝箱', '铂金宝箱', '铂金宝箱', '铂金宝箱', '黄金宝箱', '铂金宝箱', '钻石宝箱']
    };
    
    const boxPointMap = {
      '青铜宝箱': 10,
      '黄金宝箱': 20,
      '铂金宝箱': 50,
      '钻石宝箱': 0
    };
    
    // 找到当前档位索引
    let stageIndex = stagesConfig.boxes.findIndex((box, index) => 
      box === boxType && stagesConfig.values[index] === required
    );
    
    if (stageIndex === -1) {
      // 默认从第一个档位开始
      stageIndex = 0;
      required = stagesConfig.values[0];
      boxType = stagesConfig.boxes[0];
    }
    
    // 积分不足，返回当前状态
    if (points < required) {
      return {
        totalEarnedPoints: totalEarnedPoints,
        diamondBoxes: diamondBoxes,
        remainingPoints: points,
        finalStageInfo: `积分值：${points}/${required} (${boxType})`
      };
    }
    
    // 统计各类宝箱获得数量
    const boxCounts = {
      '青铜宝箱': 0,
      '黄金宝箱': 0,
      '铂金宝箱': 0,
      '钻石宝箱': 0
    };
    
    let remainingPoints = points;
    
    // 模拟开箱过程
    while (remainingPoints >= stagesConfig.values[stageIndex]) {
      remainingPoints -= stagesConfig.values[stageIndex];
      boxCounts[stagesConfig.boxes[stageIndex]]++;
      stageIndex = (stageIndex + 1) % stagesConfig.values.length;
    }
    
    // 计算获得的奖励积分
    let earnedPoints = boxCounts['青铜宝箱'] * boxPointMap['青铜宝箱'] +
                       boxCounts['黄金宝箱'] * boxPointMap['黄金宝箱'] +
                       (skipPlatinum ? 0 : boxCounts['铂金宝箱'] * boxPointMap['铂金宝箱']);
    
    // 递归计算
    return this.calculateRecursive(
      remainingPoints + earnedPoints,
      stagesConfig.values[stageIndex],
      stagesConfig.boxes[stageIndex],
      skipPlatinum,
      diamondBoxes + boxCounts['钻石宝箱'],
      totalEarnedPoints + earnedPoints
    );
  }

  /**
   * 计算宝箱积分奖励（使用递归算法，参考星驰.js）
   * @param {number} basePoints - 宝箱裸分
   * @param {number} currentBoxPoint - 当前累计积分（从角色数据获取）
   * @param {number} lastRewardIndex - 上次领取奖励的索引（从角色数据获取）
   * @param {boolean} skipPlatinum - 是否跳过铂金宝箱奖励（不开铂金模式）
   * @returns {Object} 计算结果
   */
  calculatePointRewards(basePoints, currentBoxPoint = 0, lastRewardIndex = 0, skipPlatinum = false) {
    const stagesConfig = {
      values: [10, 20, 30, 40, 80, 100, 70, 50, 100],
      boxes: ['青铜宝箱', '青铜宝箱', '黄金宝箱', '铂金宝箱', '铂金宝箱', '铂金宝箱', '黄金宝箱', '铂金宝箱', '钻石宝箱']
    };
    
    // 计算初始积分（宝箱裸分 + 当前累计积分）
    const totalPoints = basePoints + currentBoxPoint;
    
    // 获取当前档位信息
    const currentRequired = stagesConfig.values[lastRewardIndex] || stagesConfig.values[0];
    const currentBoxType = stagesConfig.boxes[lastRewardIndex] || stagesConfig.boxes[0];
    
    // 递归计算
    const result = this.calculateRecursive(totalPoints, currentRequired, currentBoxType, skipPlatinum);
    
    // 计算最终总积分
    const finalPoints = basePoints + result.totalEarnedPoints;
    
    // 计算可完成轮数
    const completedRounds = (finalPoints / 8000).toFixed(2);
    const nextRoundNeed = 8000 - (finalPoints % 8000);
    
    return {
      basePoints: basePoints,                    // 宝箱裸分
      totalEarnedPoints: result.totalEarnedPoints, // 获得的奖励积分
      finalPoints: finalPoints,                  // 最终总积分
      completedRounds: completedRounds,          // 可完成轮数
      diamondBoxes: result.diamondBoxes,         // 可获得钻石宝箱数
      nextRoundNeed: nextRoundNeed,              // 下轮还需积分
      finalStageInfo: result.finalStageInfo      // 最终档位信息
    };
  }

  /**
   * 解析活动数据，提取消耗活动任务数据
   * @param {Object} commonActivityInfo - 活动信息
   * @returns {Object|null} 活动数据
   */
  /**
   * 定位「消耗活动」条目：在所有活动条目里找带任务进度（task 键 1~5）的那个
   * 说明：现在活动条目有多个（…1/…2 消耗活动、…3 兑换商店、…4 免费道具、…5 里程碑），
   * 单纯取「第一个含 task 键的条目」可能命中别的活动，导致进度读成 0 或别人的数据；
   * 这里改为按「命中任务ID数量」排序，命中最多者优先（数量相同时取ID较小的条目）。
   * @returns {{key:string|null, activity:Object|null, taskKeys:number[]}}
   */
  resolveConsumeEntry(commonActivityInfo) {
    const empty = { key: null, activity: null, taskKeys: [] };
    if (!commonActivityInfo || typeof commonActivityInfo !== "object") return empty;

    const matches = [];
    for (const [key, activity] of Object.entries(commonActivityInfo)) {
      const task = getTaskMap(activity);
      if (!task) continue;
      const ids = Object.keys(task)
        .map((k) => Number(k))
        .filter((id) => Number.isFinite(id) && id >= 1 && id <= 5);
      if (ids.length > 0) matches.push({ key, activity, taskKeys: ids });
    }
    if (matches.length === 0) return empty;

    matches.sort((a, b) => b.taskKeys.length - a.taskKeys.length || Number(a.key) - Number(b.key));
    return matches[0];
  }

  /**
   * 解析活动数据（取消耗活动条目）
   * @param {Object} commonActivityInfo - 活动Map
   * @returns {Object|null} 消耗活动条目
   */
  parseActivityData(commonActivityInfo) {
    return this.resolveConsumeEntry(commonActivityInfo).activity || null;
  }

  /**
   * 计算单个任务已获得的普通道具数量
   * @param {number} taskId - 任务ID
   * @param {number} consumed - 已消耗数量
   * @returns {number} 已获得的普通道具数量
   */
  calcObtainedForTask(taskId, consumed) {
    const rewardCfg = this.rewardConfigs[taskId];
    if (!rewardCfg || !rewardCfg.length || !consumed || consumed <= 0) return 0;
    
    const missionCfg = this.missionTypes[taskId] || [];
    
    // 计算已完成的档位数：missionCfg 中 num <= consumed 的数量
    let completedRounds = 0;
    for (let i = 0; i < missionCfg.length; i++) {
      const threshold = missionCfg[i]?.num || 0;
      if (consumed >= threshold) completedRounds++;
      else break;
    }
    
    // 累加 rewardCfg 前 completedRounds 项
    const len = rewardCfg.length;
    const lastVal = rewardCfg[len - 1]?.num || 0;
    let total = 0;
    for (let i = 0; i < completedRounds; i++) {
      if (i < len) total += rewardCfg[i]?.num || 0;
      else total += lastVal;
    }
    
    return total;
  }

  /**
   * 计算消耗活动进度列表
   * @param {Object} commonActivityInfo - 活动信息
   * @returns {Array} 进度列表
   */
  calculateProgressList(commonActivityInfo) {
    if (!commonActivityInfo) return [];
    
    // 解析活动数据
    const activityData = this.parseActivityData(commonActivityInfo);
    if (!activityData) return [];
    
    const tasks = getTaskMap(activityData) || {};
    
    return Object.keys(this.taskNames).map(key => {
      const id = Number(key);
      const current = tasks[id] || 0;
      const configs = this.missionTypes[id] || [];
      
      // 找到下一个未完成的目标
      let nextTarget = 0;
      let isCompleted = false;
      
      const nextConfig = configs.find(c => c.num > current);
      if (nextConfig) {
        nextTarget = nextConfig.num;
      } else {
        // 如果都完成了，取最后一个作为目标
        if (configs.length > 0) {
          nextTarget = configs[configs.length - 1].num;
          isCompleted = true;
        }
      }
      
      return {
        id,
        name: this.taskNames[id],
        current,
        nextTarget,
        isCompleted,
        obtainedItems: this.calcObtainedForTask(id, current)
      };
    });
  }

  /**
   * 获取消耗活动进度数据（供前端使用）
   * @param {Object} commonActivityInfo - 活动信息
   * @param {number} goldItem - 金道具数量
   * @param {number} ordinaryItem - 普通道具数量
   * @returns {Object} 完整的进度数据
   */
  getConsumeProgressData(commonActivityInfo, goldItem = 0, ordinaryItem = 0) {
    const progressList = this.calculateProgressList(commonActivityInfo);
    
    // 计算累计获得的普通道具
    const totalObtained = progressList.reduce((sum, item) => sum + (item.obtainedItems || 0), 0);
    
    // 计算金道具获取率
    let goldRate = 4; // 默认值
    if (goldItem > 0 && totalObtained > 0 && totalObtained > ordinaryItem) {
      goldRate = (totalObtained - ordinaryItem) / goldItem;
    }
    
    return {
      success: true,
      data: {
        progressList,
        totalObtained,
        goldItem,
        ordinaryItem,
        goldRate,
        // 目标金道具数量
        targetGold: 250,
        remainingGold: Math.max(0, 250 - goldItem)
      }
    };
  }

  /**
   * 获取宝箱积分计算数据
   * @param {Object} roleData - 角色数据
   * @returns {Object} 积分计算结果（包含三种模式）
   */
  getChestPointData(roleData) {
    const items = roleData?.role?.items || roleData?.items || roleData?.itemList || roleData?.bag?.items || {};
    const role = roleData?.role || roleData || {};
    
    // 获取各类宝箱数量
    const chestCounts = {
      2001: this.getItemCount(items, 2001),
      2002: this.getItemCount(items, 2002),
      2003: this.getItemCount(items, 2003),
      2004: this.getItemCount(items, 2004),
      2005: this.getItemCount(items, 2005)
    };
    
    // 获取当前累计积分和上次奖励索引
    const currentBoxPoint = Number(role.boxPoint || 0);
    const lastRewardIndex = Number(role.boxPointLastReward || 0);
    const openBoxCount = Number(role.statistics?.['activity:open:box'] || 0);
    
    // 计算三种模式的宝箱裸分
    const allPoints = this.calculateTotalPoints(chestCounts, 'all');       // 全开
    const noWoodPoints = this.calculateTotalPoints(chestCounts, 'noWood'); // 不开木质
    const noPlatPoints = this.calculateTotalPoints(chestCounts, 'noPlat'); // 不开铂金
    
    // 计算三种模式的奖励结果
    const allResult = this.calculatePointRewards(allPoints, currentBoxPoint, lastRewardIndex, false);
    const noWoodResult = this.calculatePointRewards(noWoodPoints, currentBoxPoint, lastRewardIndex, false);
    const noPlatResult = this.calculatePointRewards(noPlatPoints, currentBoxPoint, lastRewardIndex, true);
    
    // 获取下一个奖励信息
    const stagesConfig = {
      values: [10, 20, 30, 40, 80, 100, 70, 50, 100],
      boxes: ['青铜宝箱', '青铜宝箱', '黄金宝箱', '铂金宝箱', '铂金宝箱', '铂金宝箱', '黄金宝箱', '铂金宝箱', '钻石宝箱'],
      rewards: [10, 10, 20, 50, 50, 50, 20, 50, 0]
    };
    const nextRewardValue = stagesConfig.values[lastRewardIndex] || stagesConfig.values[0];
    const nextRewardLabel = stagesConfig.boxes[lastRewardIndex] || stagesConfig.boxes[0];
    const nextRewardPoints = stagesConfig.rewards[lastRewardIndex] || stagesConfig.rewards[0];
    const pointsToNextReward = Math.max(0, nextRewardValue - currentBoxPoint);
    
    return {
      success: true,
      data: {
        // 宝箱数量
        chestCounts: chestCounts,
        // 当前累计积分（已开箱获得的积分）
        currentBoxPoint: currentBoxPoint,
        // 上次奖励索引
        lastRewardIndex: lastRewardIndex,
        // 历史开箱总数
        openBoxCount: openBoxCount,
        
        // 【全开】模式结果
        allMode: {
          basePoints: allResult.basePoints,
          finalPoints: allResult.finalPoints,
          completedRounds: allResult.completedRounds,
          diamondBoxes: allResult.diamondBoxes,
          nextRoundNeed: allResult.nextRoundNeed,
          finalStageInfo: allResult.finalStageInfo
        },
        
        // 【不开木质】模式结果
        noWoodMode: {
          basePoints: noWoodResult.basePoints,
          finalPoints: noWoodResult.finalPoints,
          completedRounds: noWoodResult.completedRounds,
          diamondBoxes: noWoodResult.diamondBoxes,
          nextRoundNeed: noWoodResult.nextRoundNeed,
          finalStageInfo: noWoodResult.finalStageInfo
        },
        
        // 【不开铂金】模式结果
        noPlatMode: {
          basePoints: noPlatResult.basePoints,
          finalPoints: noPlatResult.finalPoints,
          completedRounds: noPlatResult.completedRounds,
          diamondBoxes: noPlatResult.diamondBoxes,
          nextRoundNeed: noPlatResult.nextRoundNeed,
          finalStageInfo: noPlatResult.finalStageInfo
        },
        
        // 兼容旧版本（使用全开模式数据）
        totalPoints: allResult.basePoints,
        finalPoints: allResult.finalPoints,
        earnedReward: allResult.totalEarnedPoints,
        completedRounds: allResult.completedRounds,
        diamondChests: allResult.diamondBoxes,
        
        // 下一个奖励信息
        nextReward: {
          label: nextRewardLabel,
          value: nextRewardValue,
          reward: nextRewardPoints,
          progress: currentBoxPoint,
          remaining: pointsToNextReward
        },
        // 里程碑配置
        milestones: this.config.pointMilestones,
        // 积分比例配置
        pointRatios: {
          2001: 1,
          2002: 10,
          2003: 20,
          2004: 50,
          2005: 0
        }
      }
    };
  }
}

/**
 * 从 activity_get 返回体 / gameData 中解析出「活动Map」（activityId -> 活动数据）
 * 兼容多种嵌套结构：body.activity.commonActivityInfo / body.commonActivityInfo / body.activity / body
 * @param {Object} data - 原始返回体或 gameData.commonActivityInfo
 * @returns {Object|null} 活动Map，未识别到则返回 null
 */
export const extractActivityMap = (data) => {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const candidates = [
    data?.activity?.commonActivityInfo,
    data?.commonActivityInfo,
    data?.body?.activity?.commonActivityInfo,
    data?.body?.commonActivityInfo,
    data?.activity,
    data?.body?.activity,
    data?.body,
    data,
  ];
  for (const c of candidates) {
    if (!c || typeof c !== "object" || Array.isArray(c)) continue;
    const hasIdEntry = Object.entries(c).some(
      ([k, v]) => /^\d+$/.test(String(k)) && v && typeof v === "object",
    );
    if (hasIdEntry) return c;
  }
  return null;
};

/**
 * 解析消耗活动相关ID
 * - consumeActivityId：档位任务奖励所属活动（含任务ID 1~5 的活动，取不到时回退第1个条目）
 * - freeActivityId / freeGoodsId：免费道具活动与商品ID（优先沿用第4个条目，取不到时在其它含 record 的条目里找）
 * 不再依赖「固定第1个/第4个条目」的位置假设，活动顺序或数量变化后依然能正确识别
 * @param {Object} data - activity_get 返回体或 gameData.commonActivityInfo
 * @returns {{consumeActivityId:number|null, freeActivityId:number|null, freeGoodsId:number|null, entryKeys:string[], activityMap:Object|null}}
 */
export const resolveConsumeActivityIds = (data) => {
  const empty = {
    consumeActivityId: null,
    freeActivityId: null,
    freeGoodsId: null,
    entryKeys: [],
    activityMap: null,
  };
  const activityMap = extractActivityMap(data);
  if (!activityMap) return empty;

  const entries = Object.entries(activityMap).filter(
    ([k, v]) => /^\d+$/.test(String(k)) && v && typeof v === "object",
  );
  if (entries.length === 0) return { ...empty, activityMap };

  // 消耗活动：包含任务ID 1~5 的活动
  let consumeActivityId = null;
  for (const [k, v] of entries) {
    const task = v?.task;
    if (task && typeof task === "object") {
      const hasTask = Object.keys(task).some((key) => {
        const id = Number(key);
        return Number.isFinite(id) && id >= 1 && id <= 5;
      });
      if (hasTask) {
        consumeActivityId = Number(k);
        break;
      }
    }
  }
  // 回退：沿用「第1个条目」
  if (!consumeActivityId) consumeActivityId = Number(entries[0][0]);

  // 免费道具：抓包确认 goodsId = 免费礼包界面ID(活动key) + "1"
  // 例：commonActivityInfo 里的 key 2609254 → activity_commonbuygoods { goodsId: 26092541 }
  // 识别顺序（全部来自 activity_get 的游戏数据，不再写死）：
  //   1. 与消耗活动同日期前缀的「...4」槽位（优先，最贴近本期）
  //   2. 其它日期前缀的「...4」槽位，取数值最大（最新）的那个
  //   3. 回退「第4个条目」的 key
  // record 里的键多为已购买记录，不作为 goodsId 来源，避免拿到错误ID
  let freeActivityId = null;
  const slotKeys = entries.map(([k]) => String(k));
  const prefixMatch = /^(\d{6,7})\d$/.exec(String(consumeActivityId || ""));
  const consumePrefix = prefixMatch ? prefixMatch[1] : null;
  if (consumePrefix && slotKeys.includes(`${consumePrefix}4`)) {
    freeActivityId = Number(`${consumePrefix}4`);
  } else {
    const dateSlot4 = slotKeys
      .filter((k) => /^\d{6,7}4$/.test(k))
      .sort((a, b) => Number(b) - Number(a));
    if (dateSlot4.length > 0) {
      freeActivityId = Number(dateSlot4[0]);
    } else if (entries.length >= 4) {
      freeActivityId = Number(entries[3][0]);
    }
  }
  const freeGoodsId = freeActivityId ? Number(`${freeActivityId}1`) : null;

  return {
    consumeActivityId,
    freeActivityId,
    freeGoodsId,
    entryKeys: slotKeys,
    activityMap,
  };
};

/* ==================== 兑换商店（activity_exchange）动态解析 ====================
 * 抓包依据（购买「回响」）：activity_exchange { activityId: 2609253, goodsId: 260925303, quantity: 1 }
 * - activityId 与 goodsId 都是本期活动数据里的真实 ID（随活动期变化），必须从 activity_get 动态解析，
 *   不能写死、也不能依赖「第几个条目」这类位置假设（不同期条目数量/顺序会变）。
 * - goodsId = activityId + 两位商品序号（与抓包一致），但优先直接使用数据里解析出的真实 goodsId。
 * ============================================================================ */

/**
 * 兑换商店商品表（固定，顺序即 goodsId 末两位序号）
 * 抓包确认（2026-09-25）：goodsId = 兑换商店 activityId + 两位序号，本期为 260925301 ~ 260925314
 *   260925301 惊雷 / 260925302 月华 / 260925303 回响 / 260925304 琴心公 / 260925305 琴心母
 *   260925306 璇玑 / 260925307 剑胆公 / 260925308 剑胆母 / 260925309 阵容编组 / 260925310 珍珠
 *   260925311 万能红将碎片 / 260925312 随机红将碎片 / 260925313 白玉 / 260925314 精铁
 */
export const EXCHANGE_GOODS_FALLBACK = [
  { index: 1, name: '惊雷', maxCount: 1 },
  { index: 2, name: '月华', maxCount: 1 },
  { index: 3, name: '回响', maxCount: 1 },
  { index: 4, name: '琴心公', maxCount: 1 },
  { index: 5, name: '琴心母', maxCount: 1 },
  { index: 6, name: '璇玑', maxCount: 1 },
  { index: 7, name: '剑胆公', maxCount: 1 },
  { index: 8, name: '剑胆母', maxCount: 1 },
  { index: 9, name: '阵容编组', maxCount: 1 },
  { index: 10, name: '珍珠', maxCount: 30 },
  { index: 11, name: '万能红将碎片', maxCount: 200 },
  { index: 12, name: '随机红将碎片', maxCount: 200 },
  { index: 13, name: '白玉', maxCount: 999 },
  { index: 14, name: '精铁', maxCount: 999 },
];

const GOODS_FIELD_HINT = /(goods|shop|exchange|mall|store|commodity|product|item|list|reward|购买|兑换|商品|商店)/i;
// 里程碑字段名特征（收紧：只认明确的里程碑/阶段奖励字段，避免命中消耗活动条目里的通用「进度」字段）
const MILESTONE_FIELD_HINT = /(milestone|milestoneReward|stageReward|progressReward|pointReward|scoreReward|里程碑)/i;
// 真实 goodsId 形如 260925303（>= 7 位），用于区分「商品序号」与「真实ID」
const REAL_ID_MIN = 1000000;

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * 活动条目里的「任务进度容器」字段名候选（不同期活动字段名可能变化，优先 task）
 * 形如 { 1: 120, 2: 3000, ... }，键为任务ID 1~5
 */
export const getTaskMap = (entry) => {
  if (!entry || typeof entry !== "object") return null;
  const container =
    entry.task ?? entry.tasks ?? entry.taskInfo ?? entry.taskMap ?? entry.missions;
  return container && typeof container === "object" && !Array.isArray(container) ? container : null;
};

/** 从容器（数组或对象）里抽取商品项；返回 [{ goodsId|null, index, name, maxCount }] */
const collectGoods = (container) => {
  const out = [];
  const items = Array.isArray(container)
    ? container.map((v, i) => [i + 1, v])
    : Object.entries(container || {});

  for (const [key, val] of items) {
    if (isObj(val)) {
      const realId = toNum(val.goodsId ?? val.goodId ?? val.goodsid);
      const idLike = toNum(val.id ?? val.index ?? val.no ?? val.seq);
      const goodsId = realId && realId >= REAL_ID_MIN
        ? realId
        : (toNum(key) >= REAL_ID_MIN ? toNum(key) : null);
      const index = realId && realId >= REAL_ID_MIN && String(realId).length >= 3
        ? Number(String(realId).slice(-2))
        : (idLike && idLike < REAL_ID_MIN ? idLike : toNum(key));
      out.push({
        goodsId,
        index: index && index < REAL_ID_MIN ? index : null,
        name: val.name ?? val.goodsName ?? val.itemName ?? null,
        maxCount: toNum(val.maxCount ?? val.limit ?? val.buyLimit ?? val.max ?? val.times) || null,
      });
    } else {
      // 形如 { 260925303: 1 }（已购买记录/次数表）：键即真实 goodsId
      const gid = toNum(key);
      if (gid && gid >= REAL_ID_MIN) {
        out.push({ goodsId: gid, index: Number(String(gid).slice(-2)), name: null, maxCount: null });
      }
    }
  }
  return out;
};

/**
 * 从 activity_get 数据中动态解析「兑换商店」：activityId + 真实商品列表
 * 识别顺序（全部来自游戏数据，不写死任何ID、不依赖固定条目位置）：
 *   1. 条目内存在商品容器（字段名含 goods/shop/exchange/商品… 且元素带 goodsId）→ 最可信
 *   2. 条目内存在购买记录（键为真实 goodsId）→ 由记录键反推 activityId 与商品ID
 *   3. 与消耗活动同日期前缀的「…3」槽位（抓包确认本期兑换商店为前缀+3）
 *   4. 最后回退「第3个条目」位置
 * @returns {{activityId:number|null, goods:Array, source:string, listKey:string|null, entryFields:string[]}}
 */
/** 按固定规律生成商品列表：goodsId = activityId + 两位序号（01~14），与抓包完全一致 */
const buildFixedGoods = (activityId) =>
  EXCHANGE_GOODS_FALLBACK.map((g) => ({
    index: g.index,
    name: g.name,
    maxCount: g.maxCount,
    goodsId: activityId
      ? Number(String(activityId) + String(g.index).padStart(2, "0"))
      : null,
  }));

export const resolveExchangeShop = (data) => {
  const empty = { activityId: null, goods: [], source: "none", listKey: null, entryFields: [] };
  const activityMap = extractActivityMap(data);
  if (!activityMap) return empty;

  const entries = Object.entries(activityMap).filter(
    ([k, v]) => /^\d+$/.test(String(k)) && isObj(v),
  );
  if (entries.length === 0) return empty;

  const entryFields = entries.map(([k, v]) => `${k}:${Object.keys(v).join("/")}`);
  const slotKeys = entries.map(([k]) => String(k));

  // 本期消耗活动的日期前缀：用于校验候选 activityId 是不是本期活动（避免命中玄武等其它活动的商品记录）
  const consumePrefix = (() => {
    for (const [k, v] of entries) {
      const task = getTaskMap(v);
      if (task && Object.keys(task).some((key) => {
        const id = Number(key);
        return Number.isFinite(id) && id >= 1 && id <= 5;
      })) {
        const m = /^(\d{5,8})\d$/.exec(String(k));
        if (m) return m[1];
      }
    }
    const m = /^(\d{5,8})\d$/.exec(slotKeys[0] || "");
    return m ? m[1] : null;
  })();
  const prefixOf = (id) => {
    const m = /^(\d{5,8})\d\d$/.exec(String(id || ""));
    return m ? m[1] : null;
  };
  // 候选 activityId 必须属于本期（前缀一致）；无法判断前缀时才放行
  const isCurrentPeriod = (id) => !consumePrefix || prefixOf(id) === consumePrefix;

  const done = (activityId, source, listKey = null) => ({
    activityId,
    goods: buildFixedGoods(activityId),
    source,
    listKey,
    entryFields,
  });

  // 1) 商品容器（字段名含 goods/shop/商品…）
  for (const [key, entry] of entries) {
    for (const [field, val] of Object.entries(entry)) {
      if (!val || typeof val !== "object") continue;
      if (!GOODS_FIELD_HINT.test(field)) continue;
      const raw = collectGoods(val);
      if (raw.filter((g) => g.goodsId).length === 0) continue;
      if (!isCurrentPeriod(Number(key))) continue;
      return done(Number(key), "list", field);
    }
  }

  // 2) 购买记录（键为真实 goodsId，如 260925303）：由记录键反推 activityId（去掉末两位）
  for (const [key, entry] of entries) {
    for (const [field, val] of Object.entries(entry)) {
      if (!isObj(val)) continue;
      const ids = Object.keys(val)
        .map((k) => toNum(k))
        .filter((n) => n && n >= REAL_ID_MIN);
      if (ids.length === 0) continue;
      const activityId = Number(String(ids[0]).slice(0, -2)) || Number(key);
      if (!isCurrentPeriod(activityId)) continue;
      return done(activityId, "record", field);
    }
  }

  // 3) 同日期前缀的「…3」槽位（抓包确认兑换商店为前缀+3，如 2609253）
  if (consumePrefix && slotKeys.includes(`${consumePrefix}3`)) {
    return done(Number(`${consumePrefix}3`), "slot");
  }

  // 4) 位置兜底：第3个条目
  if (entries.length >= 3) return done(Number(entries[2][0]), "position");

  return { ...empty, entryFields };
};

/**
 * 里程碑进度奖励（activity_claimmilestone）相关判定
 * 请求体只有 activityId（抓包确认），无档位参数；达标多档时需要重复调用逐档领取
 */

/** 「暂无可领取/未达标/已领取」这类无害错误：跳过即可，不算失败 */
export const isMilestoneSkipError = (msg = "") =>
  /700010|3200010|3200020|700011|-10006|无可领取|未达标|已领取|没有可领取|已达成|no reward|already/i.test(
    String(msg || ""),
  );

/**
 * 里程碑「当前奖励未达标」：服务器没有专用错误码，直接返回通用错误
 * 200020「出了点小问题，请尝试重启游戏解决」，按「未达标」处理，不算失败
 */
export const isMilestoneNotReachedError = (msg = "") => /200020/.test(String(msg || ""));

/** 里程碑类领取的统一判定：未达标 / 无可领取 / 已领取，均属正常跳过 */
export const isMilestoneClaimSkipError = (msg = "") =>
  isMilestoneNotReachedError(msg) || isMilestoneSkipError(msg);

/**
 * 里程碑最多重复领取次数（每调用一次领一档，全部领完会返回「无可领取」）
 * 档位上限已放开到 100 档，确保跨档位（中间档已领取、后面仍有可达标的档）也能全部领完
 */
export const MILESTONE_CLAIM_MAX_TIMES = 100;

/**
 * 动态解析「里程碑进度奖励」的 activityId
 *
 * 抓包依据（2026-09-25 本期活动，前缀 260925）：
 *   activity_claimmilestone { activityId: 2609255 }
 *   activity_exchange       { activityId: 2609253, goodsId: 260925303 }  ← 兑换商店 = 前缀+3
 *   activity_commonbuygoods { goodsId: 26092541 }                        ← 免费道具 = 前缀+4
 * 即本期活动条目的槽位固定为：…1/…2 消耗活动、…3 兑换商店、…4 免费道具、…5 里程碑，
 * 请求体只有 activityId 一个字段（没有 missionId / 档位参数）。
 *
 * 识别顺序（抓包确认的槽位规律优先，避免被字段名猜测带偏）：
 *   1. 与兑换商店同日期前缀的「…5」槽位（本期实测 2609255，最可靠）
 *   2. 兑换 activityId + 2（抓包规律：里程碑 = 兑换 + 2）
 *   3. 条目内字段名明确含 milestone / stageReward… 的条目
 *   4. 第5个条目位置（不同期条目数量可能变化，仅兜底）
 * @param {Object} data - activity_get 返回体 / gameData.commonActivityInfo
 * @param {number|null} exchangeActivityId - 已解析出的兑换商店 activityId
 * @param {boolean} withSource - 为 true 时返回 { activityId, source }，否则只返回 activityId
 */
export const resolveMilestoneActivityId = (data, exchangeActivityId = null, withSource = false) => {
  const finish = (activityId, source) =>
    (withSource ? { activityId: activityId ?? null, source } : activityId ?? null);

  const activityMap = extractActivityMap(data);
  if (!activityMap) return finish(exchangeActivityId ? exchangeActivityId + 2 : null, "derive");

  const entries = Object.entries(activityMap).filter(
    ([k, v]) => /^\d+$/.test(String(k)) && isObj(v),
  );
  if (entries.length === 0) return finish(exchangeActivityId ? exchangeActivityId + 2 : null, "derive");

  const slotKeys = entries.map(([k]) => String(k));
  // 日期前缀：优先取兑换商店ID的前缀，其次取含 task 的消耗活动条目
  const prefixFrom = (id) => {
    const m = /^(\d{5,8})\d$/.exec(String(id || ""));
    return m ? m[1] : null;
  };
  const prefix = prefixFrom(exchangeActivityId)
    || prefixFrom(entries.find(([k, v]) => isObj(v?.task))?.[0]);

  // 1) 同日期前缀的「…5」槽位（抓包确认）
  if (prefix && slotKeys.includes(`${prefix}5`)) {
    return finish(Number(`${prefix}5`), "slot5");
  }
  // 2) 兑换 activityId + 2（抓包规律）
  if (exchangeActivityId) return finish(Number(exchangeActivityId) + 2, "exchange+2");

  // 3) 字段名明确含里程碑特征
  for (const [key, entry] of entries) {
    if (Object.keys(entry).some((f) => MILESTONE_FIELD_HINT.test(f))) {
      return finish(Number(key), "field");
    }
  }
  // 4) 位置兜底：第5个条目
  if (entries.length >= 5) return finish(Number(entries[4][0]), "position5");

  return finish(null, "none");
};

/**
 * 计算兑换商品的 goodsId（固定规律，抓包确认）：
 *   goodsId = 兑换商店 activityId + 两位商品序号（01~14）
 *   例：本期 activityId 2609253 → 260925301 惊雷、260925302 月华、260925303 回响 … 260925314 精铁
 * @param {{activityId:number, goods:Array}|null} shop - resolveExchangeShop 的结果
 * @param {number|string} suffixOrName - 商品序号（1~14）或商品名称
 */
export const resolveExchangeGoodsId = (shop, suffixOrName) => {
  const activityId = shop?.activityId;
  if (!activityId) return null;
  let idx = toNum(suffixOrName);
  if (idx === null) {
    // 商品名 → 序号（兜底表顺序即固定顺序）
    idx = EXCHANGE_GOODS_FALLBACK.find((g) => g.name === String(suffixOrName))?.index ?? null;
  }
  // 商品表里有对应项时以表里的序号为准（与抓包顺序一致）
  const byName = idx === null
    ? shop?.goods?.find((g) => g.name && g.name === String(suffixOrName))?.index
    : null;
  if (idx === null) idx = byName ?? null;
  if (!idx) return null;
  return Number(String(activityId) + String(idx).padStart(2, "0"));
};

export default ConsumeActivityManager;
