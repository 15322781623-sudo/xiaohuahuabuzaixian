/**
 * 全量配置导入（账号 + 定时任务 + 批量设置 + BIN数据 + 管理分组 + 任务模板 + 十殿预设 + 阵容 + 登录分组）
 *
 * 逻辑原先只在批量日常页 BatchDailyTasks.vue 内，现抽出为公共模块，
 * 供「批量日常 - 全量导入」与「添加游戏Token - 全量导入」共用同一份实现。
 *
 * 未传 state 时，定时任务 / 任务模板 / 批量设置直接读写 localStorage，
 * 批量日常页下次挂载时会自行加载；账号与分组使用全局共享的 useLocalStorage 引用，实时生效。
 */

import { h, reactive, ref } from "vue";
import { NInput } from "naive-ui";
import { gameTokens, tokenGroups, persistGameTokens } from "@/stores/tokenStore";
import useIndexedDB from "@/hooks/useIndexedDB";
import { base64ToArrayBuffer, saveBinBackup } from "@/utils/binBackup";

// ==================== 文件读取与解密 ====================

const readFileAsText = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = () => reject(new Error("文件读取失败"));
    reader.readAsText(file);
  });

const decryptConfigData = async (encryptedData, password) => {
  try {
    const binaryString = atob(encryptedData);
    const combined = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      combined[i] = binaryString.charCodeAt(i);
    }

    const iv = combined.slice(0, 12);
    const encryptedBuffer = combined.slice(12);

    const encoder = new TextEncoder();
    const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(password));
    const cryptoKey = await crypto.subtle.importKey("raw", hashBuffer, "AES-GCM", false, ["decrypt"]);
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      cryptoKey,
      encryptedBuffer,
    );
    return JSON.parse(new TextDecoder().decode(decryptedBuffer));
  } catch (error) {
    console.error("解密失败:", error);
    throw new Error("解密失败: 密码错误或文件已损坏");
  }
};

const showPasswordDialog = (title, placeholder) =>
  new Promise((resolve, reject) => {
    const dialog = document.createElement("div");
    dialog.style.cssText = `
      position: fixed; top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0, 0, 0, 0.5);
      display: flex; align-items: center; justify-content: center;
      z-index: 10000;
    `;
    dialog.innerHTML = `
      <div style="background: white; border-radius: 8px; padding: 24px; min-width: 400px; max-width: 90%; box-shadow: 0 4px 12px rgba(0,0,0,0.15);">
        <h3 style="margin: 0 0 16px 0; color: #333; font-size: 18px;">${title}</h3>
        <input id="full-import-password-input" type="password" placeholder="${placeholder}"
          style="width: 100%; padding: 10px 12px; border: 1px solid #ddd; border-radius: 4px; font-size: 14px; box-sizing: border-box; margin-bottom: 16px;" />
        <div style="display: flex; gap: 12px; justify-content: flex-end;">
          <button id="full-import-cancel-btn" style="padding: 8px 20px; border: 1px solid #ddd; border-radius: 4px; background: white; cursor: pointer; font-size: 14px;">取消</button>
          <button id="full-import-confirm-btn" style="padding: 8px 20px; border: none; border-radius: 4px; background: #2080f0; color: white; cursor: pointer; font-size: 14px;">确定</button>
        </div>
      </div>
    `;
    document.body.appendChild(dialog);

    const input = dialog.querySelector("#full-import-password-input");
    const cancelBtn = dialog.querySelector("#full-import-cancel-btn");
    const confirmBtn = dialog.querySelector("#full-import-confirm-btn");
    input.focus();

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") confirmBtn.click();
      else if (e.key === "Escape") cancelBtn.click();
    });
    cancelBtn.onclick = () => {
      dialog.remove();
      reject(new Error("用户取消"));
    };
    confirmBtn.onclick = () => {
      const password = input.value.trim();
      if (!password) {
        input.style.borderColor = "#ff4d4f";
        input.placeholder = "密码不能为空";
        return;
      }
      dialog.remove();
      resolve(password);
    };
  });

/**
 * 在 n-modal 等带焦点陷阱的弹窗内，纯 DOM 密码框的焦点会被弹窗抢回，导致无法输入。
 * 这里改用 naive-ui 对话框（拥有自己的焦点陷阱），可正常聚焦、输入、回车与取消。
 */
const showPasswordWithDialog = (dialog, message, title, placeholder) =>
  new Promise((resolve, reject) => {
    const password = ref("");
    const inputRef = ref(null);
    let settled = false;
    const finish = (ok, value) => {
      if (settled) return;
      settled = true;
      if (ok) resolve(value);
      else reject(value);
    };
    const submit = () => {
      const value = password.value.trim();
      if (!value) {
        message?.error?.("密码不能为空");
        return false;
      }
      finish(true, value);
      return true;
    };
    const instance = dialog.create({
      title,
      autoFocus: false,
      content: () =>
        h(
          "div",
          {
            onKeydown: (e) => {
              if (e.key === "Enter" && submit()) instance.destroy();
            },
          },
          [
            h(NInput, {
              ref: inputRef,
              type: "password",
              autofocus: true,
              placeholder,
              value: password.value,
              "onUpdate:value": (value) => {
                password.value = value;
              },
            }),
          ],
        ),
      positiveText: "确定",
      negativeText: "取消",
      onPositiveClick: () => (submit() ? undefined : false),
      onNegativeClick: () => finish(false, new Error("用户取消")),
      onClose: () => finish(false, new Error("用户取消")),
      onAfterEnter: () => inputRef.value?.focus(),
    });
  });

// 非弹窗页面沿用纯 DOM 密码框，弹窗页面必须走 naive-ui 对话框
const requestPassword = (title, placeholder, options = {}) =>
  options.dialog
    ? showPasswordWithDialog(options.dialog, options.message, title, placeholder)
    : showPasswordDialog(title, placeholder);

// 通用文件解析（支持加密 / Base64 / 普通 JSON）
const parseExportFile = async (fileContent, options = {}) => {
  const fileData = JSON.parse(fileContent);

  if (fileData.encrypted && fileData.data) {
    let password;
    try {
      password = await requestPassword("解密导入配置", "请输入解密密码", options);
    } catch (err) {
      return { cancelled: true };
    }
    if (typeof crypto === "undefined" || !crypto.subtle) {
      throw new Error("当前环境不支持AES解密，请在HTTPS或localhost环境下导入加密文件");
    }
    try {
      return { data: await decryptConfigData(fileData.data, password) };
    } catch (e) {
      throw new Error("解密失败: 密码错误或文件已损坏");
    }
  } else if (fileData.data && fileData.encoding === "base64") {
    try {
      const decoded = decodeURIComponent(escape(atob(fileData.data)));
      return { data: JSON.parse(decoded) };
    } catch (e) {
      throw new Error("Base64解码失败: 文件已损坏");
    }
  }
  return { data: fileData };
};

// ==================== 各配置项的导入 ====================

const importBinData = async (binData, tokenIdMapping, sourceTokens, state) => {
  if (!binData || typeof binData !== "object" || Object.keys(binData).length === 0) {
    return { importedCount: 0, skippedCount: 0, skippedTokens: [] };
  }

  const { storeArrayBuffer, getArrayBuffer, ensureReady } = useIndexedDB();
  try {
    await ensureReady();
  } catch (e) {
    console.warn("等待IndexedDB就绪超时:", e.message);
  }

  let importedCount = 0;
  let skippedCount = 0;
  const skippedTokens = [];
  const tokens = state.gameTokens.value;

  for (const [tokenId, base64Data] of Object.entries(binData)) {
    try {
      if (!base64Data || typeof base64Data !== "string") {
        console.warn(`跳过无效BIN数据: Token ID ${tokenId}`);
        skippedCount++;
        continue;
      }

      let token = tokens.find((t) => t.id === tokenId);
      let actualTokenId = tokenId;
      if (!token && tokenIdMapping?.[tokenId]) {
        const mappedId = tokenIdMapping[tokenId];
        token = tokens.find((t) => t.id === mappedId);
        if (token) actualTokenId = mappedId;
      }
      if (!token && sourceTokens) {
        const sourceToken = sourceTokens.find((st) => st.id === tokenId);
        if (sourceToken?.token) {
          token = tokens.find((t) => t.token === sourceToken.token);
          if (token) actualTokenId = token.id;
        }
      }
      if (!token) {
        console.warn(`跳过BIN数据导入: 未找到Token ID ${tokenId}`);
        skippedCount++;
        skippedTokens.push(sourceTokens?.find((st) => st.id === tokenId)?.name || tokenId);
        continue;
      }

      const arrayBuffer = base64ToArrayBuffer(base64Data);
      const success = await storeArrayBuffer(actualTokenId, arrayBuffer);
      if (success) {
        importedCount++;
        await saveBinBackup(actualTokenId, arrayBuffer);
        const verify = await getArrayBuffer(actualTokenId);
        if (!verify) {
          console.warn(`BIN数据写入验证失败: ${token.name}`);
          importedCount--;
          skippedCount++;
          skippedTokens.push(token.name);
        } else {
          console.log(`导入BIN数据成功: ${token.name} (${arrayBuffer.byteLength} bytes)`);
        }
      } else {
        console.error(`导入BIN数据失败: ${token.name}`);
        skippedCount++;
        skippedTokens.push(token.name);
      }
    } catch (error) {
      console.error(`处理Token BIN数据失败 [${tokenId}]:`, error);
      skippedCount++;
      skippedTokens.push(tokenId);
    }
  }
  return { importedCount, skippedCount, skippedTokens };
};

const importTokenSettings = (tokenSettings, tokenIdMapping = {}) => {
  if (!Array.isArray(tokenSettings)) return 0;
  let count = 0;
  tokenSettings.forEach((item) => {
    if (item.tokenId && item.settings) {
      const newTokenId = tokenIdMapping[item.tokenId] || item.tokenId;
      localStorage.setItem(`daily-settings:${newTokenId}`, JSON.stringify(item.settings));
      count++;
    }
  });
  return count;
};

const readJSON = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) ?? fallback;
  } catch (e) {
    return fallback;
  }
};

// 无页面状态时的默认实现：直接读写 localStorage
const createDefaultState = () => {
  const scheduledTasks = ref(readJSON("scheduledTasks", []));
  const taskTemplates = ref(readJSON("task-templates", []));
  const batchSettings = reactive(readJSON("batchSettings", {}));
  const saveScheduledTasks = () => {
    try {
      localStorage.setItem("scheduledTasks", JSON.stringify(scheduledTasks.value));
    } catch (e) {
      console.error("保存定时任务失败", e);
    }
  };
  return { gameTokens, tokenGroups, scheduledTasks, taskTemplates, batchSettings, saveScheduledTasks };
};

const createNotifier = (message) => {
  if (message) return message;
  return {
    success: (text) => console.log(text),
    error: (text) => console.error(text),
    warning: (text) => console.warn(text),
  };
};

/**
 * 导入一个全量配置文件
 * @param {File} file 配置文件
 * @param {object} options
 * @param {object} [options.message] naive-ui useMessage() 实例
 * @param {object} [options.dialog] naive-ui useDialog() 实例；在带焦点陷阱的弹窗内导入加密文件时必传
 * @param {object} [options.state] 可选，页面内的响应式状态（gameTokens/tokenGroups/scheduledTasks/taskTemplates/batchSettings/saveScheduledTasks）
 * @param {Function} [options.onSuccess] 导入成功回调，参数为统计信息
 * @returns {Promise<object|null>} 成功返回统计信息，失败返回 null
 */
export const importFullConfigFromFile = async (file, options = {}) => {
  const { message, onSuccess } = options;
  const notify = createNotifier(message);
  const state = { ...createDefaultState(), ...(options.state || {}) };

  try {
    const fileContent = await readFileAsText(file);
    let importData;
    try {
      const result = await parseExportFile(fileContent, options);
      if (result.cancelled) return null;
      importData = result.data;
    } catch (e) {
      notify.error(e.message);
      return null;
    }

    if (!importData.version) {
      notify.error("无效的配置文件格式：缺少版本号");
      return null;
    }

    const stats = { tokens: 0, tasks: 0, bin: 0, settings: 0, groups: 0, templates: 0, nightmare: 0, lineups: 0, loginGroups: 0 };
    const tokenIdMapping = {};
    const beforeIds = new Set(state.gameTokens.value.map((t) => t.id));

    // 导入tokens
    if (Array.isArray(importData.tokens) && importData.tokens.length > 0) {
      importData.tokens.forEach((token) => {
        if (!token.token) return;
        const exists = state.gameTokens.value.some((t) => t.token === token.token || t.id === token.id);
        if (exists) {
          const actualToken = state.gameTokens.value.find((t) => t.token === token.token || t.id === token.id);
          if (actualToken) tokenIdMapping[token.id] = actualToken.id;
          return;
        }
        const newId = token.id || "token_" + Date.now() + Math.random().toString(36).slice(2);
        state.gameTokens.value.push({
          id: newId,
          name: token.name || "",
          token: token.token,
          server: token.server || "",
          wsUrl: token.wsUrl || null,
          remark: token.remark || "",
          importMethod: token.importMethod || "manual",
          sourceUrl: token.sourceUrl || null,
          avatar: token.avatar || null,
          upgradedToPermanent: token.upgradedToPermanent || false,
          upgradedAt: token.upgradedAt || null,
          updatedAt: token.updatedAt || new Date().toISOString(),
          createdAt: token.createdAt || new Date().toISOString(),
          lastUsed: token.lastUsed || new Date().toISOString(),
          expiresAt: token.expiresAt || null,
          lastRefreshAt: token.lastRefreshAt || null,
        });
        tokenIdMapping[token.id] = newId;
        stats.tokens++;
      });
      // 账号是关键数据：立即同步落盘，避免 useLocalStorage 的异步 watch 尚未执行，
      // 或 setItem 因配额写满被静默吞掉，导致「导入成功、重开账号丢失」。
      if (stats.tokens > 0) {
        try {
          persistGameTokens();
        } catch (e) {
          state.gameTokens.value = state.gameTokens.value.filter((t) => beforeIds.has(t.id));
          throw e;
        }
      }
    }

    // 导入BIN数据
    if (importData.binData) {
      const binResult = await importBinData(importData.binData, tokenIdMapping, importData.tokens, state);
      stats.bin = binResult.importedCount;
      if (binResult.skippedTokens && binResult.skippedTokens.length > 0) {
        notify.warning(`以下账号BIN数据导入失败：${binResult.skippedTokens.join("、")}`, { duration: 8000 });
      }
    }

    // 导入定时任务
    if (Array.isArray(importData.scheduledTasks)) {
      const localTokenIds = new Set(state.gameTokens.value.map((t) => t.id));
      importData.scheduledTasks.forEach((task) => {
        if (!task.id) return;
        const exists = state.scheduledTasks.value.some((t) => t.id === task.id);
        if (!exists) {
          if (Array.isArray(task.selectedTokens)) {
            task.selectedTokens = task.selectedTokens
              .map((id) => tokenIdMapping[id] || id)
              .filter((id) => localTokenIds.has(id));
          }
          state.scheduledTasks.value.push(task);
          stats.tasks++;
        }
      });
      if (stats.tasks > 0) state.saveScheduledTasks();
    }

    // 导入批量设置
    if (importData.batchSettings && typeof importData.batchSettings === "object") {
      const importedBatch = { ...importData.batchSettings };
      if (importedBatch.moduleDelays && state.batchSettings.moduleDelays) {
        Object.assign(state.batchSettings.moduleDelays, importedBatch.moduleDelays);
        delete importedBatch.moduleDelays;
      }
      if (importedBatch.delayGroups && state.batchSettings.delayGroups) {
        Object.assign(state.batchSettings.delayGroups, importedBatch.delayGroups);
        delete importedBatch.delayGroups;
      }
      Object.assign(state.batchSettings, importedBatch);
      state.batchSettings.singleAccountMode = false;
      try {
        localStorage.setItem("batchSettings", JSON.stringify(state.batchSettings));
      } catch (e) {
        /* ignore */
      }
    }

    // 导入token设置（含 helperPresets 等全部账号任务设置）
    if (importData.tokenSettings) {
      stats.settings = importTokenSettings(importData.tokenSettings, tokenIdMapping);
    }

    // 导入排序配置
    if (importData.sortConfig) {
      try {
        localStorage.setItem("tokenSortConfig", JSON.stringify(importData.sortConfig));
      } catch (e) {
        /* ignore */
      }
    }

    // 导入管理分组
    if (Array.isArray(importData.tokenGroups) && importData.tokenGroups.length > 0) {
      const existingGroupIds = new Set(state.tokenGroups.value.map((g) => g.id));
      const localTokenIdsForGroups = new Set(state.gameTokens.value.map((t) => t.id));
      importData.tokenGroups.forEach((group) => {
        if (!group.id || !group.name) return;
        const validTokenIds = (group.tokenIds || [])
          .map((id) => tokenIdMapping[id] || id)
          .filter((id) => localTokenIdsForGroups.has(id));

        if (existingGroupIds.has(group.id)) {
          const existing = state.tokenGroups.value.find((g) => g.id === group.id);
          if (existing) {
            existing.tokenIds = [...new Set([...(existing.tokenIds || []), ...validTokenIds])];
            existing.updatedAt = new Date().toISOString();
            stats.groups++;
          }
        } else {
          state.tokenGroups.value.push({
            id: group.id,
            name: group.name,
            color: group.color || "#18a058",
            tokenIds: validTokenIds,
            createdAt: group.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          stats.groups++;
        }
      });
    }

    // 导入任务模板
    if (Array.isArray(importData.taskTemplates) && importData.taskTemplates.length > 0) {
      const existingTemplates = state.taskTemplates.value || [];
      const existingTemplateIds = new Set(existingTemplates.map((t) => t.id));
      let importedTemplates = 0;
      importData.taskTemplates.forEach((template) => {
        if (!template.id || !template.name) return;
        if (existingTemplateIds.has(template.id)) return;
        existingTemplates.push(template);
        importedTemplates++;
      });
      if (importedTemplates > 0) {
        state.taskTemplates.value = existingTemplates;
        localStorage.setItem("task-templates", JSON.stringify(existingTemplates));
      }
      stats.templates = importedTemplates;
    }

    // 导入十殿预设
    if (Array.isArray(importData.nightmarePresets) && importData.nightmarePresets.length > 0) {
      try {
        const existing = JSON.parse(localStorage.getItem("nightmare-presets") || "[]");
        const existingIds = new Set(existing.map((p) => p.id));
        let added = 0;
        importData.nightmarePresets.forEach((p) => {
          if (!p.id || !p.name) return;
          if (existingIds.has(p.id)) return;
          if (p.waitLevel8 === undefined) p.waitLevel8 = false;
          if (p.usePresetTeam === undefined) p.usePresetTeam = true;
          if (!p.teamSlots) p.teamSlots = {};
          if (!p.levelConfig) p.levelConfig = {};
          if (!p.memberTokenIds) p.memberTokenIds = [];
          existing.push(p);
          added++;
        });
        if (added > 0) {
          localStorage.setItem("nightmare-presets", JSON.stringify(existing));
          stats.nightmare = added;
        }
      } catch (e) {
        /* ignore */
      }
    }

    // 导入阵容数据
    if (importData.lineups && typeof importData.lineups === "object") {
      for (const [oldTokenId, lineups] of Object.entries(importData.lineups)) {
        if (!Array.isArray(lineups) || lineups.length === 0) continue;
        const newTokenId = tokenIdMapping[oldTokenId] || oldTokenId;
        try {
          localStorage.setItem(`saved_lineups_${newTokenId}`, JSON.stringify(lineups));
          stats.lineups += lineups.length;
        } catch (e) {
          /* ignore */
        }
      }
    }

    // 导入游戏登录页分组
    if (Array.isArray(importData.loginGroups) && importData.loginGroups.length > 0) {
      try {
        const existingLoginGroups = JSON.parse(localStorage.getItem("loginGroups") || "[]");
        const existingLgIds = new Set(existingLoginGroups.map((g) => g.id));
        const localTokenIdsForLg = new Set(state.gameTokens.value.map((t) => t.id));
        importData.loginGroups.forEach((group) => {
          if (!group.id || !group.name) return;
          const validTokenIds = (group.tokenIds || [])
            .map((id) => tokenIdMapping[id] || id)
            .filter((id) => localTokenIdsForLg.has(id));
          if (existingLgIds.has(group.id)) {
            const existing = existingLoginGroups.find((g) => g.id === group.id);
            if (existing) {
              existing.tokenIds = [...new Set([...(existing.tokenIds || []), ...validTokenIds])];
              stats.loginGroups++;
            }
          } else {
            existingLoginGroups.push({
              id: group.id,
              name: group.name,
              color: group.color || "#1677ff",
              tokenIds: validTokenIds,
            });
            stats.loginGroups++;
          }
        });
        if (stats.loginGroups > 0) {
          localStorage.setItem("loginGroups", JSON.stringify(existingLoginGroups));
        }
      } catch (e) {
        /* ignore */
      }
    }

    const parts = [];
    if (stats.tokens > 0) parts.push(`${stats.tokens} 个新账号`);
    if (stats.tasks > 0) parts.push(`${stats.tasks} 个定时任务`);
    if (stats.groups > 0) parts.push(`${stats.groups} 个分组`);
    if (stats.templates > 0) parts.push(`${stats.templates} 个任务模板`);
    if (stats.nightmare > 0) parts.push(`${stats.nightmare} 个十殿预设`);
    if (stats.lineups > 0) parts.push(`${stats.lineups} 个阵容`);
    if (stats.loginGroups > 0) parts.push(`${stats.loginGroups} 个登录分组`);
    if (stats.bin > 0) parts.push(`${stats.bin} 个BIN数据`);
    if (stats.settings > 0) parts.push(`${stats.settings} 个任务配置`);
    if (parts.length === 0) parts.push("无新增数据（已存在）");
    const encryptTag = importData.version >= "1.4" && importData.encrypted !== undefined ? " [加密文件]" : "";

    notify.success(`全量导入成功: ${parts.join(", ")}${encryptTag}`, { duration: 4000 });
    onSuccess?.(stats);
    return stats;
  } catch (error) {
    console.error("Full import failed:", error);
    notify.error("导入失败: " + (error.message || error));
    return null;
  }
};

let activeInput = null;

/**
 * 打开配置文件选择器并执行全量导入（可在任意页面调用，无需页面内隐藏 input）
 * @param {object} options 同 importFullConfigFromFile 的 options
 */
export const triggerFullConfigImport = (options = {}) => {
  if (typeof document === "undefined") return;
  if (activeInput) {
    activeInput.remove();
    activeInput = null;
  }

  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json";
  input.style.display = "none";
  document.body.appendChild(input);
  activeInput = input;

  const cleanup = () => {
    input.remove();
    if (activeInput === input) activeInput = null;
  };
  input.addEventListener("cancel", cleanup, { once: true });
  input.addEventListener(
    "change",
    async (event) => {
      const file = event.target.files?.[0];
      if (!file) {
        cleanup();
        return;
      }
      try {
        await importFullConfigFromFile(file, options);
      } finally {
        cleanup();
      }
    },
    { once: true },
  );
  input.click();
};
