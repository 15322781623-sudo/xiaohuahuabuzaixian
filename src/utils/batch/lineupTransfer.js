/**
 * 批量阵容迁移工具
 * 从 Unlimitedlineup.vue 提取的阵容采集/应用核心逻辑，供批量页面复用
 */
import {
  HERO_DICT,
  LEGION_TECH_MAX_LEVEL,
  LEGION_TECH_RESET_TYPE_MAP,
  LEGION_TECH_TYPE_MAP,
  weapon,
} from "@/utils/HeroList.js";

const DEFAULT_CMD_DELAY = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 瞬态服务器错误码：游戏官方客户端对 -10009 等错误是静默重试的
const RETRYABLE_CODES = ["-10009", "400340", "200750", "11800010", "2000150", "请求超时"];
const isRetryableError = (msg) => RETRYABLE_CODES.some(code => (msg || "").includes(code));

/**
 * 带重试的命令发送（瞬态服务器错误自动重试，递增延迟）
 */
const sendCmd = async ({
  tokenStore,
  tokenId,
  cmd,
  params = {},
  timeout = 8000,
  retries = 3,
  retryDelay = 1500,
}) => {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);
    } catch (err) {
      lastError = err;
      if (!isRetryableError(err?.message) || attempt === retries) {
        throw err;
      }
      await sleep(retryDelay * (attempt + 1));
    }
  }
  throw lastError;
};

const getHeroName = (heroId) => HERO_DICT[heroId]?.name || `武将${heroId}`;

const LEVEL_ORDER_THRESHOLDS = [
  { level: 100, order: 1 },
  { level: 200, order: 2 },
  { level: 300, order: 3 },
  { level: 500, order: 4 },
  { level: 700, order: 5 },
  { level: 900, order: 6 },
  { level: 1100, order: 7 },
  { level: 1300, order: 8 },
  { level: 1500, order: 9 },
  { level: 1800, order: 10 },
  { level: 2100, order: 11 },
  { level: 2400, order: 12 },
  { level: 2800, order: 13 },
  { level: 3200, order: 14 },
  { level: 3600, order: 15 },
  { level: 4000, order: 16 },
  { level: 4500, order: 17 },
  { level: 5000, order: 18 },
  { level: 5500, order: 19 },
];

const UPGRADE_OPTIONS = [50, 10, 5, 1];

const getNextOrderLevel = (currentLevel) => {
  for (const threshold of LEVEL_ORDER_THRESHOLDS) {
    if (currentLevel < threshold.level) {
      return threshold.level;
    }
  }
  return null;
};

const getOrder = (level) => {
  let order = 0;
  for (const threshold of LEVEL_ORDER_THRESHOLDS) {
    if (level >= threshold.level) {
      order = threshold.order;
    } else {
      break;
    }
  }
  return order;
};

/**
 * 采集指定阵容槽位的完整阵容数据
 * @returns {Promise<object>} lineup 数据对象（含 roleId/roleName/heroes/legionResearch/weaponId/petUId/petData/enchantMap）
 */
export const captureLineup = async ({
  tokenStore,
  tokenId,
  teamId,
  cmdDelay = DEFAULT_CMD_DELAY,
}) => {
  const roleInfo = await sendCmd({
    tokenStore,
    tokenId,
    cmd: "role_getroleinfo",
  });
  await sleep(cmdDelay);

  const role = roleInfo?.role || roleInfo;
  const roleId = role?.roleId || role?.id;
  const roleName = role?.name || "";
  const legionResearch = role?.legionResearch || {};
  const currentArtifactBooks = role?.artifactBooks || {};
  const currentHeroes = role?.heroes || {};
  const pearlMap = role?.pearlMap || {};
  const enchantMap = role?.enchantMap || {};
  const petData = role?.pet || {};
  const petUId = petData?.petUId || role?.petUId || null;

  let presetTeamResult = await sendCmd({
    tokenStore,
    tokenId,
    cmd: "presetteam_getinfo",
  });
  await sleep(cmdDelay);

  const originalUseTeamId = presetTeamResult?.presetTeamInfo?.useTeamId || null;

  let presetInfo
    = presetTeamResult?.presetTeamInfo?.presetTeamInfo
      || presetTeamResult?.presetTeamInfo
      || {};
  let teamData = presetInfo[teamId] || presetInfo[String(teamId)];

  // 目标槽位无数据时：游戏只下发当前使用槽位的阵容，
  // 需要先切到其他槽位再切回目标槽位，强制服务器下发完整数据（与阵容助手 refreshTeamInfo 一致）
  if (!teamData?.teamInfo || Object.keys(teamData.teamInfo).length === 0) {
    const gameTeamIds = Object.keys(presetInfo)
      .filter((k) => /^\d+$/.test(k))
      .map(Number)
      .sort((a, b) => a - b);
    const otherTeamId = gameTeamIds.find(id => id !== teamId) || (teamId === 1 ? 2 : 1);

    try {
      if (otherTeamId !== teamId) {
        await sendCmd({ tokenStore, tokenId, cmd: "presetteam_saveteam", params: { teamId: otherTeamId } });
        await sleep(cmdDelay);
      }
      await sendCmd({ tokenStore, tokenId, cmd: "presetteam_saveteam", params: { teamId } });
      await sleep(cmdDelay);

      presetTeamResult = await sendCmd({
        tokenStore,
        tokenId,
        cmd: "presetteam_getinfo",
      });
      await sleep(cmdDelay);
      presetInfo
        = presetTeamResult?.presetTeamInfo?.presetTeamInfo
          || presetTeamResult?.presetTeamInfo
          || {};
      teamData = presetInfo[teamId] || presetInfo[String(teamId)];

      // 恢复账号原使用槽位：保存操作不应改变用户当前阵容
      if (originalUseTeamId && originalUseTeamId !== teamId) {
        try {
          await sendCmd({ tokenStore, tokenId, cmd: "presetteam_saveteam", params: { teamId: originalUseTeamId } });
          await sleep(cmdDelay);
        } catch (err) {}
      }
    } catch (err) {
      // 切换失败（如槽位未解锁 200020）不阻塞，继续用已有数据
    }
  }

  const weaponId = teamData?.weapon?.weaponId || null;
  const teamInfo = teamData?.teamInfo || {};

  const fishAssignments = {};
  for (const [fishId, book] of Object.entries(currentArtifactBooks)) {
    if (book.artifactId && book.artifactId !== -1) {
      fishAssignments[book.artifactId] = Number(fishId);
    }
  }

  const teamHeroes = Object.entries(teamInfo)
    .map(([key, hero]) => ({
      position: hero?.battleTeamSlot ?? Number(key),
      heroId: hero?.heroId || hero?.id,
      attachmentUid: hero?.attachmentUid || null,
      raw: hero,
    }))
    .filter((h) => h.heroId)
    .sort((a, b) => a.position - b.position);

  const heroesData = teamHeroes.map((hero) => {
    const heroData = currentHeroes[String(hero.heroId)];
    const artifactId = heroData?.artifactId || null;
    // 优先用原始条目（teamInfo 的 key 与 battleTeamSlot 可能不一致）
    const teamHeroInfo = hero.raw || teamInfo[hero.position] || {};
    const fishId = artifactId ? fishAssignments[artifactId] : null;
    const pearlId = teamHeroInfo?.pearlId || null;
    const pearlData = pearlMap[pearlId];
    const slotMap = pearlData?.slotMap || null;
    return {
      position: hero.position,
      heroId: hero.heroId,
      level: heroData?.level ?? teamHeroInfo?.level ?? null,
      attachmentUid: hero.attachmentUid || null,
      fishId: fishId || null,
      pearlId,
      skillId: pearlData?.skillId || null,
      slotMap,
      power: heroData?.power || null,
      attack: heroData?.attack || null,
      hp: heroData?.hp || null,
      speed: heroData?.speed || null,
    };
  });

  return {
    roleId,
    roleName,
    teamId,
    savedAt: Date.now(),
    heroes: heroesData,
    legionResearch,
    weaponId,
    petUId,
    petData,
    enchantMap,
  };
};

const applyHeroLevel = async ({
  tokenStore,
  tokenId,
  heroId,
  targetLevel,
  currentLevel,
  currentOrder = 0,
  slot = -1,
  cmdDelay,
}) => {
  if (!targetLevel || targetLevel <= 0)
    return { success: true, message: "无目标等级" };

  let actualCurrentLevel = currentLevel;
  let actualCurrentOrder = currentOrder;

  if (actualCurrentLevel > targetLevel) {
    if (slot >= 0) {
      try {
        await sendCmd({ tokenStore, tokenId, cmd: "hero_gobackbattle", params: { slot } });
      } catch (err) {}
      await sleep(cmdDelay);
    }

    try {
      const result = await sendCmd({ tokenStore, tokenId, cmd: "hero_rebirth", params: { heroId } });
      if (result?.role?.heroes?.[heroId]?.level !== undefined) {
        actualCurrentLevel = result.role.heroes[heroId].level;
      } else {
        actualCurrentLevel = 1;
      }
      if (result?.role?.heroes?.[heroId]?.order !== undefined) {
        actualCurrentOrder = result.role.heroes[heroId].order;
      } else {
        actualCurrentOrder = 0;
      }
    } catch (err) {}
    await sleep(cmdDelay);

    if (slot >= 0) {
      try {
        await sendCmd({ tokenStore, tokenId, cmd: "hero_gointobattle", params: { heroId, slot } });
      } catch (err) {}
      await sleep(cmdDelay);
    }
  }

  const expectedOrder = getOrder(actualCurrentLevel);
  if (actualCurrentOrder < expectedOrder) {
    try {
      const result = await sendCmd({ tokenStore, tokenId, cmd: "hero_heroupgradeorder", params: { heroId } });
      if (result?.role?.heroes?.[heroId]?.order !== undefined) {
        actualCurrentOrder = result.role.heroes[heroId].order;
      } else {
        actualCurrentOrder = expectedOrder;
      }
    } catch (err) {}
    await sleep(cmdDelay);
  }

  if (actualCurrentLevel >= targetLevel) {
    return { success: true, message: "等级已达标" };
  }

  while (actualCurrentLevel < targetLevel) {
    const nextOrderLevel = getNextOrderLevel(actualCurrentLevel);
    const maxAllowed = nextOrderLevel
      ? nextOrderLevel - actualCurrentLevel
      : targetLevel - actualCurrentLevel;
    const remaining = targetLevel - actualCurrentLevel;
    const stepLimit = Math.min(maxAllowed, remaining);

    let upgradeNum = 1;
    for (const num of UPGRADE_OPTIONS) {
      if (num <= stepLimit) {
        upgradeNum = num;
        break;
      }
    }

    try {
      await sendCmd({ tokenStore, tokenId, cmd: "hero_heroupgradelevel", params: { heroId, upgradeNum } });
      actualCurrentLevel += upgradeNum;
    } catch (err) {}
    await sleep(cmdDelay);

    if (nextOrderLevel && actualCurrentLevel >= nextOrderLevel) {
      try {
        const result = await sendCmd({ tokenStore, tokenId, cmd: "hero_heroupgradeorder", params: { heroId } });
        if (result?.role?.heroes?.[heroId]?.order !== undefined) {
          actualCurrentOrder = result.role.heroes[heroId].order;
        } else {
          actualCurrentOrder++;
        }
      } catch (err) {}
      await sleep(cmdDelay);
    }
  }

  return { success: true, message: `等级已升至 ${actualCurrentLevel}` };
};

const syncLegionResearch = async ({
  tokenStore,
  tokenId,
  targetResearch,
  cmdDelay,
  log = () => {},
}) => {
  if (!targetResearch || Object.keys(targetResearch).length === 0) {
    return { success: true, message: "无科技数据需要同步" };
  }

  const roleInfo = await sendCmd({
    tokenStore,
    tokenId,
    cmd: "role_getroleinfo",
  });
  await sleep(cmdDelay);
  const role = roleInfo?.role || roleInfo;
  const currentResearch = role?.legionResearch || {};

  const typesToReset = new Set();
  const typesToResetResearch = new Set();

  for (const type of [1, 2, 3, 4, 5, 6]) {
    const techIds = LEGION_TECH_RESET_TYPE_MAP[type];
    for (const techId of techIds) {
      const currentLevel = currentResearch[techId] || 0;
      const targetLevel = targetResearch[techId] || 0;
      if (
        currentLevel !== targetLevel
        && (currentLevel > 0 || targetLevel > 0)
      ) {
        typesToResetResearch.add(type);
        break;
      }
    }
    const techIds2 = LEGION_TECH_TYPE_MAP[type];
    for (const techId of techIds2) {
      const currentLevel = currentResearch[techId] || 0;
      const targetLevel = targetResearch[techId] || 0;
      if (
        currentLevel !== targetLevel
        && (currentLevel > 0 || targetLevel > 0)
      ) {
        typesToReset.add(type);
        break;
      }
    }
  }

  if (typesToResetResearch.size === 0 && typesToReset.size === 0) {
    return { success: true, message: "科技配置已匹配，无需调整" };
  }

  for (const type of typesToResetResearch) {
    log(`重置科技类型${type}（加点路线不同，需先重置）`, "info");
    try {
      await sendCmd({ tokenStore, tokenId, cmd: "legion_resetresearch", params: { advanced: false, type }, retries: 1, timeout: 5000 });
    } catch (err) {
      log(`重置科技类型${type}失败: ${err?.message || err}`, "warning");
    }
    await sleep(cmdDelay);
  }

  const sortedTypes = [...typesToReset].sort((a, b) => a - b);

  for (const type of sortedTypes) {
    const techIds2 = LEGION_TECH_TYPE_MAP[type];
    for (const techId of techIds2) {
      const targetLevel = targetResearch[techId] || 0;
      if (targetLevel <= 0)
        continue;

      const maxLevel = LEGION_TECH_MAX_LEVEL[techId];
      const isMax = targetLevel >= maxLevel;
      if (isMax) {
        log(`科技 ${techId} 一键升满`, "info");
        try {
          await sendCmd({ tokenStore, tokenId, cmd: "legion_research", params: { isMax: true, researchId: techId }, retries: 1, timeout: 5000 });
        } catch (err) {
          log(`科技 ${techId} 升满失败: ${err?.message || err}`, "warning");
        }
        await sleep(cmdDelay);
      } else {
        log(`科技 ${techId} 升级中 0/${targetLevel}`, "info");
        let failCount = 0;
        for (let i = 0; i < targetLevel; i++) {
          try {
            await sendCmd({ tokenStore, tokenId, cmd: "legion_research", params: { isMax: false, researchId: techId }, retries: 0, timeout: 5000 });
            failCount = 0;
          } catch (err) {
            failCount++;
            // 连续失败（资源不足/服务器异常）时中断该科技，避免长时间卡死
            if (failCount >= 3) {
              log(`科技 ${techId} 连续${failCount}次失败(${String(err?.message || "").substring(0, 20)})，跳过剩余 ${targetLevel - i - 1} 级`, "warning");
              break;
            }
          }
          if ((i + 1) % 10 === 0 || i + 1 === targetLevel) {
            log(`科技 ${techId} 升级中 ${i + 1}/${targetLevel}`, "info");
          }
          await sleep(cmdDelay);
        }
      }
    }
  }

  return { success: true, message: "科技配置已同步" };
};

/**
 * 将采集到的阵容数据应用到指定账号的指定槽位
 * @param {object} opts
 * @param {object} opts.lineup captureLineup 返回的数据
 * @param {number} opts.targetTeamId 目标阵容槽位（默认取 lineup.teamId）
 * @param {(msg: string, type?: string) => void} opts.log 日志回调
 * @param {object} opts.options 可选开关：{ levels, fish, legionResearch, weapon, pet }
 */
export const applyLineupData = async ({
  tokenStore,
  tokenId,
  lineup,
  targetTeamId,
  cmdDelay = DEFAULT_CMD_DELAY,
  log = () => {},
  options = {},
}) => {
  const opts = {
    levels: true,
    fish: true,
    legionResearch: true,
    weapon: true,
    pet: true,
    ...options,
  };
  const teamId = targetTeamId || lineup.teamId || 1;
  const targetHeroes = [...(lineup.heroes || [])];
  if (targetHeroes.length === 0) {
    throw new Error("阵容数据为空");
  }

  log(`目标武将: ${targetHeroes.map(h => getHeroName(h.heroId)).join(", ") || "无"}`, "info");

  const getTeamHeroes = (teamInfo) => {
    if (!teamInfo)
      return [];
    return Object.entries(teamInfo)
      .map(([key, hero]) => ({
        position: hero?.battleTeamSlot ?? Number(key),
        heroId: hero?.heroId || hero?.id,
        artifactId: hero?.artifactId || null,
        attachmentUid: hero?.attachmentUid || null,
      }))
      .filter((h) => h.heroId)
      .sort((a, b) => a.position - b.position);
  };

  const fetchLatestData = async () => {
    const roleInfo = await sendCmd({
      tokenStore,
      tokenId,
      cmd: "role_getroleinfo",
    });
    await sleep(cmdDelay);
    const presetTeam = await sendCmd({
      tokenStore,
      tokenId,
      cmd: "presetteam_getinfo",
    });
    await sleep(cmdDelay);
    const heroes = roleInfo?.role?.heroes || roleInfo?.heroes || {};
    const pearlMapData = roleInfo?.role?.pearlMap || roleInfo?.pearlMap || {};
    const artifactBooksData
      = roleInfo?.role?.artifactBooks || roleInfo?.artifactBooks || {};
    const team
      = presetTeam?.presetTeamInfo?.presetTeamInfo?.[teamId]
        || presetTeam?.presetTeamInfo?.presetTeamInfo?.[String(teamId)];
    return {
      heroes,
      teamInfo: team?.teamInfo || {},
      useTeamId: presetTeam?.presetTeamInfo?.useTeamId || null,
      pearlMap: pearlMapData,
      artifactBooks: artifactBooksData,
    };
  };

  let { heroes, teamInfo, useTeamId } = await fetchLatestData();

  // 上阵/下阵命令作用于"当前使用阵容"：若目标槽位不是当前使用槽位，先切换过去
  if (useTeamId && useTeamId !== teamId) {
    log(`当前使用槽位为 ${useTeamId}，先切换到目标槽位 ${teamId}`, "info");
    try {
      await sendCmd({ tokenStore, tokenId, cmd: "presetteam_saveteam", params: { teamId } });
      await sleep(cmdDelay);
      const switched = await fetchLatestData();
      heroes = switched.heroes;
      teamInfo = switched.teamInfo;
    } catch (err) {
      throw new Error(`切换到阵容槽位${teamId}失败: ${err?.message || err}`);
    }
  }
  log("已获取当前阵容数据", "info");
  let currentHeroes = getTeamHeroes(teamInfo);

  const attachmentToHero = {};
  for (const [id, hero] of Object.entries(heroes)) {
    if (hero.attachmentUid && hero.attachmentUid !== -1) {
      attachmentToHero[hero.attachmentUid] = Number(id);
    }
  }

  const currentHeroIds = new Set(currentHeroes.map((h) => h.heroId));
  const targetHeroIds = new Set(targetHeroes.map((h) => h.heroId));

  // 处理 attachmentUid 被其他武将持有的情况（无损换将转移）
  for (const targetHero of targetHeroes) {
    if (!targetHero.attachmentUid || targetHero.attachmentUid === -1)
      continue;

    const currentHolderId = attachmentToHero[targetHero.attachmentUid];

    if (currentHolderId && currentHolderId !== targetHero.heroId) {
      const holderInTeam = currentHeroIds.has(currentHolderId);
      const targetInTeam = currentHeroIds.has(targetHero.heroId);

      if (!holderInTeam && !targetInTeam) {
        // 找两个空闲槽位（槽位可能 0 基或 1 基，按已占用位置推导）
        const usedPositions = new Set(currentHeroes.map(h => h.position));
        const findFreeSlot = (exclude = -1) => {
          const minPos = usedPositions.size > 0 ? Math.min(...usedPositions) : 0;
          const base = minPos >= 1 ? 1 : 0;
          for (let s = base; s < base + 5; s++) {
            if (!usedPositions.has(s) && s !== exclude)
              return s;
          }
          return base;
        };
        const emptySlot = findFreeSlot();
        try {
          await sendCmd({
            tokenStore,
            tokenId,
            cmd: "hero_gointobattle",
            params: { heroId: currentHolderId, slot: emptySlot },
          });
        } catch (err) {
          continue;
        }
        await sleep(cmdDelay);

        try {
          await sendCmd({
            tokenStore,
            tokenId,
            cmd: "hero_gointobattle",
            params: { heroId: targetHero.heroId, slot: findFreeSlot(emptySlot) },
          });
        } catch (err) {}
        await sleep(cmdDelay);
      }

      try {
        log(`执行无损换将: ${getHeroName(currentHolderId)} <-> ${getHeroName(targetHero.heroId)}`, "info");
        await sendCmd({
          tokenStore,
          tokenId,
          cmd: "hero_exchange",
          params: { heroId: currentHolderId, targetHeroId: targetHero.heroId },
        });
      } catch (err) {}
      await sleep(cmdDelay);
    }
  }

  await sleep(cmdDelay);
  const data1 = await fetchLatestData();
  await sleep(cmdDelay);
  heroes = data1.heroes;
  for (const [id, hero] of Object.entries(heroes)) {
    if (hero.attachmentUid && hero.attachmentUid !== -1) {
      attachmentToHero[hero.attachmentUid] = Number(id);
    }
  }
  currentHeroes = getTeamHeroes(data1.teamInfo);
  currentHeroIds.clear();
  currentHeroes.forEach((h) => currentHeroIds.add(h.heroId));

  // 优先使用 hero_exchange 替换上阵（保留培养度，无需重新升级）
  // 贪心配对：多余当前武将 <-> 待上阵目标武将，优先同槽位配对保证落位正确；
  // 位置基准不一致时退化为任意配对，落位由后续位置调整阶段修正
  const currentOnlyHeroes = currentHeroes.filter(h => !targetHeroIds.has(h.heroId));
  const targetOnlyHeroes = targetHeroes.filter(h => !currentHeroIds.has(h.heroId));

  const exchangePairs = [];
  if (currentOnlyHeroes.length > 0 && targetOnlyHeroes.length > 0) {
    const remainingCurrent = [...currentOnlyHeroes];
    for (const targetHero of targetOnlyHeroes) {
      if (remainingCurrent.length === 0)
        break;
      let idx = remainingCurrent.findIndex(h => h.position === targetHero.position);
      if (idx === -1)
        idx = 0;
      exchangePairs.push({ currentHero: remainingCurrent[idx], targetHero });
      remainingCurrent.splice(idx, 1);
    }
  }

  const exchangedOutHeroIds = new Set();

  if (exchangePairs.length > 0) {
    log(`开始无损换将替换上阵，共 ${exchangePairs.length} 对`, "info");
    for (const { currentHero, targetHero } of exchangePairs) {
      try {
        log(`无损换将: ${getHeroName(currentHero.heroId)}(槽位 ${currentHero.position}) -> ${getHeroName(targetHero.heroId)}`, "info");
        await sendCmd({
          tokenStore,
          tokenId,
          cmd: "hero_exchange",
          params: { heroId: currentHero.heroId, targetHeroId: targetHero.heroId },
        });
        exchangedOutHeroIds.add(currentHero.heroId);
        log(`换将成功: ${getHeroName(targetHero.heroId)} 已替换 ${getHeroName(currentHero.heroId)}`, "success");
      } catch (err) {
        log(`无损换将失败 ${getHeroName(currentHero.heroId)} <-> ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
      }
      await sleep(cmdDelay);
    }

    await sleep(cmdDelay);
    const dataExchange = await fetchLatestData();
    await sleep(cmdDelay);
    currentHeroes = getTeamHeroes(dataExchange.teamInfo);
    currentHeroIds.clear();
    currentHeroes.forEach((h) => currentHeroIds.add(h.heroId));
  }

  // 移除不在目标阵容中的武将（换将已换出的跳过）
  for (const hero of [...currentHeroes]) {
    if (exchangedOutHeroIds.has(hero.heroId)) {
      continue;
    }
    if (!targetHeroIds.has(hero.heroId)) {
      try {
        await sendCmd({
          tokenStore,
          tokenId,
          cmd: "hero_gobackbattle",
          params: { slot: hero.position },
        });
        log(`已移除武将 ${getHeroName(hero.heroId)}`, "info");
      } catch (err) {
        log(`移除武将失败 ${getHeroName(hero.heroId)}: ${err?.message || err}`, "error");
      }
      await sleep(cmdDelay);
    }
  }

  await sleep(cmdDelay);
  const data2 = await fetchLatestData();
  await sleep(cmdDelay);
  currentHeroes = getTeamHeroes(data2.teamInfo);

  // 上阵/调整位置（换将上来的武将若落位不对也在此修正）
  for (const targetHero of targetHeroes) {
    const currentHero = currentHeroes.find(
      (h) => h.heroId === targetHero.heroId,
    );
    if (!currentHero) {
      try {
        await sendCmd({
          tokenStore,
          tokenId,
          cmd: "hero_gointobattle",
          params: { heroId: targetHero.heroId, slot: targetHero.position },
        });
        log(`已上阵武将 ${getHeroName(targetHero.heroId)} -> 槽位 ${targetHero.position}`, "info");
      } catch (err) {
        log(`上阵武将失败 ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
      }
      await sleep(cmdDelay);
    } else if (currentHero.position !== targetHero.position) {
      try {
        await sendCmd({
          tokenStore,
          tokenId,
          cmd: "hero_gobackbattle",
          params: { slot: currentHero.position },
        });
        await sleep(cmdDelay);
        try {
          await sendCmd({
            tokenStore,
            tokenId,
            cmd: "hero_gointobattle",
            params: { heroId: targetHero.heroId, slot: targetHero.position },
          });
          log(`位置调整: ${getHeroName(targetHero.heroId)} ${currentHero.position} -> ${targetHero.position}`, "info");
        } catch (err) {
          log(`位置调整上阵失败 ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
        }
        await sleep(cmdDelay);
      } catch (err) {
        log(`位置调整下阵失败 ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
      }
      await sleep(cmdDelay);
    }
  }

  // 应用武将等级
  const hasLevelData = opts.levels
    && lineup.heroes.some((h) => h.level && h.level > 0);
  if (hasLevelData) {
    log("开始应用武将等级", "info");
    const levelData = await fetchLatestData();
    const currentHeroesData = levelData.heroes;
    // 武将实际槽位映射（换将落位可能与目标槽位不同，重生需先下阵时用实际槽位）
    const actualSlotByHeroId = {};
    for (const h of getTeamHeroes(levelData.teamInfo)) {
      actualSlotByHeroId[h.heroId] = h.position;
    }

    let levelApplied = 0;
    for (const targetHero of targetHeroes) {
      if (!targetHero.level || targetHero.level <= 0)
        continue;

      const heroData = currentHeroesData[String(targetHero.heroId)];
      const currentLevel = Number(heroData?.level) || 1;
      const currentOrder = Number(heroData?.order) || 0;
      const targetLevel = Number(targetHero.level);

      if (currentLevel !== targetLevel) {
        const result = await applyHeroLevel({
          tokenStore,
          tokenId,
          heroId: targetHero.heroId,
          targetLevel,
          currentLevel,
          currentOrder,
          slot: actualSlotByHeroId[targetHero.heroId] ?? targetHero.position,
          cmdDelay,
        });

        if (result.success) {
          levelApplied++;
        } else {
          log(`武将等级应用失败 ${getHeroName(targetHero.heroId)}: ${result.message || "未知错误"}`, "error");
        }
      }
    }

    if (levelApplied > 0) {
      log(`已应用 ${levelApplied} 个武将等级配置`, "success");
    } else {
      log("武将等级无需调整", "info");
    }
  }

  // 应用鱼灵配置
  const hasFishData = opts.fish
    && lineup.heroes.some((h) => h.pearlId || h.fishId);
  if (hasFishData) {
    log("开始应用鱼灵配置", "info");
    const fishData = await fetchLatestData();
    const latestHeroes = fishData.heroes;
    const pearlMap = fishData.pearlMap || {};
    const artifactBooks = fishData.artifactBooks || {};

    const artifactToHero = {};
    const artifactToPearl = {};
    for (const [heroId, hero] of Object.entries(latestHeroes)) {
      if (hero.artifactId && hero.artifactId !== -1) {
        artifactToHero[hero.artifactId] = Number(heroId);
      }
    }
    for (const [pid, pearlData] of Object.entries(pearlMap)) {
      if (pearlData?.artifactId && pearlData.artifactId !== -1) {
        artifactToPearl[pearlData.artifactId] = Number(pid);
      }
    }

    const fishToArtifact = {};
    for (const [fishId, book] of Object.entries(artifactBooks)) {
      if (book.artifactId && book.artifactId !== -1) {
        fishToArtifact[Number(fishId)] = book.artifactId;
      }
    }

    let fishApplied = 0;
    let fishFailed = 0;
    // 武将 -> 实际装备的 pearlId（可能与保存的 pearlId 不同，技能阶段需用实际值）
    const actualPearlByHero = {};
    for (const targetHero of targetHeroes) {
      if (!targetHero.fishId && !targetHero.pearlId)
        continue;

      let artifactId = null;
      let pearlId = Number(targetHero.pearlId) || 0;

      if (targetHero.fishId) {
        artifactId = fishToArtifact[targetHero.fishId];
      }

      if (!artifactId && targetHero.pearlId) {
        const pearlData = pearlMap[targetHero.pearlId];
        if (pearlData?.artifactId && pearlData.artifactId !== -1) {
          artifactId = pearlData.artifactId;
        }
      }

      if (!artifactId) {
        log(`无法找到鱼灵映射: fishId=${targetHero.fishId}, pearlId=${targetHero.pearlId}，跳过`, "warning");
        continue;
      }

      const pearlDataForSaved = pearlMap[targetHero.pearlId];
      if (!pearlDataForSaved || pearlDataForSaved.artifactId !== artifactId) {
        const mappedPearlId = artifactToPearl[artifactId];
        if (mappedPearlId) {
          pearlId = mappedPearlId;
        }
      }
      actualPearlByHero[targetHero.heroId] = pearlId;

      const currentHolderId = artifactToHero[artifactId];

      if (currentHolderId === targetHero.heroId) {
        continue;
      }

      if (currentHolderId) {
        try {
          await sendCmd({
            tokenStore,
            tokenId,
            cmd: "artifact_unload",
            params: { heroId: currentHolderId },
          });
        } catch (err) {
          log(`卸除 ${getHeroName(currentHolderId)} 鱼灵失败: ${err?.message || err}`, "error");
          fishFailed++;
          continue;
        }
        await sleep(cmdDelay);
      }

      const targetCurrentArtifactId = latestHeroes[String(targetHero.heroId)]?.artifactId;
      if (targetCurrentArtifactId && targetCurrentArtifactId !== -1 && targetCurrentArtifactId !== artifactId) {
        try {
          await sendCmd({ tokenStore, tokenId, cmd: "artifact_unload", params: { heroId: targetHero.heroId } });
        } catch (err) {
          log(`卸除 ${getHeroName(targetHero.heroId)} 原有鱼灵失败: ${err?.message || err}`, "error");
        }
        await sleep(cmdDelay);
      }

      try {
        await sendCmd({
          tokenStore,
          tokenId,
          cmd: "artifact_load",
          params: { heroId: targetHero.heroId, itemId: artifactId, pearlId },
        });
        fishApplied++;
      } catch (err) {
        fishFailed++;
        log(`装备鱼灵失败 ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
      }
      await sleep(cmdDelay);
    }

    if (fishApplied > 0) {
      log(`已应用 ${fishApplied} 个鱼灵配置${fishFailed > 0 ? `，失败 ${fishFailed} 个` : ""}`, fishFailed > 0 ? "warning" : "success");
    }

    // 切换鱼珠技能
    let skillApplied = 0;
    const skillData = await fetchLatestData();
    const latestPearlMap = skillData.pearlMap || {};

    const processedPearlIds = new Set();
    // 使用鱼灵阶段实际装备的 pearlId（保存的 pearlId 可能已被重映射）
    const pearlIdsToHandle = targetHeroes
      .filter((h) => h.pearlId || actualPearlByHero[h.heroId])
      .map((h) => ({
        savedPearlId: h.pearlId,
        actualPearlId: actualPearlByHero[h.heroId] || h.pearlId,
        targetSkillId: h.skillId || null,
      }));

    for (const { actualPearlId: pearlId, targetSkillId } of pearlIdsToHandle) {
      if (!pearlId || processedPearlIds.has(pearlId))
        continue;

      const currentPearlData = latestPearlMap[pearlId];
      const currentSkillId = currentPearlData?.skillId || null;

      if (!targetSkillId) {
        if (currentSkillId) {
          try {
            await sendCmd({
              tokenStore,
              tokenId,
              cmd: "pearl_unloadskill",
              params: { pearlId },
            });
            skillApplied++;
            processedPearlIds.add(pearlId);
          } catch (err) {
            log(`卸除鱼珠技能失败 pearlId=${pearlId}: ${err?.message || err}`, "error");
          }
          await sleep(cmdDelay);
        }
        continue;
      }

      if (currentSkillId === targetSkillId) {
        continue;
      }

      const holderPearlId = Object.keys(latestPearlMap).find((pid) => {
        if (Number(pid) === pearlId)
          return false;
        const data = latestPearlMap[pid];
        return data?.skillId === targetSkillId;
      });

      if (holderPearlId && !processedPearlIds.has(Number(holderPearlId))) {
        try {
          await sendCmd({
            tokenStore,
            tokenId,
            cmd: "pearl_exchangeskill",
            params: { pearlId1: pearlId, pearlId2: Number(holderPearlId) },
          });
          skillApplied += 2;
          processedPearlIds.add(pearlId);
          processedPearlIds.add(Number(holderPearlId));
        } catch (err) {
          log(`交换鱼珠技能失败 ${pearlId}: ${err?.message || err}`, "error");
        }
        await sleep(cmdDelay);
      } else {
        try {
          await sendCmd({
            tokenStore,
            tokenId,
            cmd: "pearl_replaceskill",
            params: { pearlId, skillId: targetSkillId },
          });
          skillApplied++;
          processedPearlIds.add(pearlId);
        } catch (err) {
          log(`替换鱼珠技能失败 pearlId=${pearlId}: ${err?.message || err}`, "error");
        }
        await sleep(cmdDelay);
      }
    }

    if (skillApplied > 0) {
      log(`已切换 ${skillApplied} 个鱼珠技能`, "success");
    }
  }

  // 同步俱乐部科技
  if (
    opts.legionResearch
    && lineup.legionResearch
    && Object.keys(lineup.legionResearch).length > 0
  ) {
    log("开始同步俱乐部科技", "info");
    const syncResult = await syncLegionResearch({
      tokenStore,
      tokenId,
      targetResearch: lineup.legionResearch,
      cmdDelay,
      log,
    });
    if (syncResult.success) {
      log(syncResult.message, "success");
    } else {
      log(`科技同步失败: ${syncResult.message || "未知错误"}`, "error");
    }
  }

  // 切换玩具
  if (opts.weapon && lineup.weaponId !== undefined && lineup.weaponId !== null) {
    const currentPresetTeam = await sendCmd({
      tokenStore,
      tokenId,
      cmd: "presetteam_getinfo",
    });
    const currentPresetInfo
      = currentPresetTeam?.presetTeamInfo?.presetTeamInfo
        || currentPresetTeam?.presetTeamInfo
        || {};
    const currentTeamData
      = currentPresetInfo[teamId] || currentPresetInfo[String(teamId)];
    const currentWeaponId = currentTeamData?.weapon?.weaponId || null;

    if (currentWeaponId !== lineup.weaponId) {
      try {
        await sendCmd({
          tokenStore,
          tokenId,
          cmd: "lordweapon_changedefaultweapon",
          params: { weaponId: lineup.weaponId },
        });
        log(`玩具已切换为: ${weapon[lineup.weaponId] || lineup.weaponId}`, "success");
      } catch (err) {
        log(`玩具切换失败: ${err?.message || err}`, "error");
      }
      await sleep(cmdDelay);
    }
  }

  // 切换宠物
  if (opts.pet && lineup.petUId) {
    let petSlot = null;
    const savedPetData = lineup.petData || {};
    for (const [slot, info] of Object.entries(savedPetData)) {
      if (info?.uId === lineup.petUId) {
        petSlot = Number(slot);
        break;
      }
    }
    if (petSlot == null) {
      petSlot = 1;
    }

    try {
      await sendCmd({
        tokenStore,
        tokenId,
        cmd: "pet_load",
        params: {
          slotUId: {
            slot: petSlot,
            uId: lineup.petUId,
          },
        },
      });
      log("宠物已切换", "success");
    } catch (err) {
      log(`宠物切换失败: ${err?.message || err}`, "error");
    }
    await sleep(cmdDelay);
  }

  log("阵容应用完成", "success");
};
