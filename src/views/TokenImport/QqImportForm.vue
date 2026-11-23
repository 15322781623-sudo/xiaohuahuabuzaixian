<template>
  <div class="qq-qrcode-import">
    <!-- 模式切换 -->
    <div class="mode-tabs">
      <n-radio-group v-model:value="mode" size="small">
        <n-radio-button value="service">扫码登录</n-radio-button>
        <n-radio-button value="code">粘贴 code</n-radio-button>
        <n-radio-button value="paste">粘贴登录响应</n-radio-button>
      </n-radio-group>
    </div>

    <!-- ===== 扫码模式 ===== -->
    <template v-if="mode === 'service'">
      <div class="service-hint">
        QQ 小游戏的登录 code 只能在 QQ 客户端里取，浏览器拿不到，因此扫码由本站中继到一台
        QQ 授权服务完成（同一时间只允许一个会话）。中继未配置时请用「粘贴 code」。
      </div>

      <div class="qrcode-container">
        <div v-if="!qrImage" class="qr-placeholder" @click="generateQrCode">
          <n-icon size="48" color="var(--text-tertiary)">
            <Scan />
          </n-icon>
          <p>点击获取 QQ 登录二维码</p>
        </div>
        <img v-else :src="qrImage" alt="QQ 登录二维码" class="qr-image" />
        <div class="qr-status" :class="statusType">{{ statusMessage }}</div>
      </div>

      <div class="form-actions">
        <n-button type="primary" block :loading="isProcessing" @click="generateQrCode">
          <template #icon><n-icon><Refresh /></n-icon></template>
          {{ qrImage ? "刷新二维码" : "获取二维码" }}
        </n-button>
      </div>

      <div v-if="diagLog.length" class="tried-log">
        <div v-for="(line, idx) in diagLog" :key="idx" class="tried-log-item">{{ line }}</div>
      </div>
    </template>

    <!-- ===== 粘贴 code ===== -->
    <template v-else-if="mode === 'code'">
      <div class="paste-hint">
        粘贴 QQ 小游戏的登录 code（16~512 位字母数字串，一次性、仅几十秒有效）。
        拿到后立刻提交，不要刷新或重复使用。<br />
        来源：QQ 小游戏客户端里 <code>qq.login()</code> 返回的 js_code（抓包可得），
        或由一台 Linux 上的授权服务 <code>/api/qq/miniapp/code</code> 取得。
      </div>
      <n-input
        v-model:value="codeText"
        type="textarea"
        :rows="3"
        placeholder="粘贴 js_code…"
      />
      <div class="form-actions">
        <n-button type="primary" block :loading="isProcessing" @click="loadRolesFromCode">
          <template #icon><n-icon><CloudUpload /></n-icon></template>
          用 code 读取角色
        </n-button>
      </div>
      <div v-if="parseError" class="parse-error">{{ parseError }}</div>
    </template>

    <!-- ===== 粘贴登录响应 ===== -->
    <template v-else>
      <div class="paste-hint">
        粘贴 <code>ucenter-qq-server/api/v1/login</code> 的响应（或其中的
        <code>encryptUserInfo</code> / <code>userInfo+sign+timestamp</code>），读取该账号下所有角色。
      </div>
      <n-input
        v-model:value="responseText"
        type="textarea"
        :rows="5"
        placeholder="粘贴登录响应 JSON…"
      />
      <div class="form-actions">
        <n-button type="primary" block :loading="isProcessing" @click="loadRolesFromResponse">
          <template #icon><n-icon><CloudUpload /></n-icon></template>
          读取角色
        </n-button>
      </div>
      <div v-if="parseError" class="parse-error">{{ parseError }}</div>
    </template>

    <!-- 角色命名格式配置 -->
    <n-form :model="importForm" label-placement="top" style="margin-top: 16px">
      <n-form-item label="角色命名格式" :show-label="true">
        <n-input v-model:value="importForm.nameTemplate" placeholder="{name}-{index}-{id}" />
        <template #feedback>
          支持变量: {name}角色名, {id}角色ID, {index}角色序号, {server}区服
        </template>
      </n-form-item>
    </n-form>

    <!-- 服务器角色列表 -->
    <ServerRoleList
      :data="serverListData"
      server-column-title="区服ID"
      max-height="50vh"
      @add="addSelectedRole"
      @download="handleDownload"
      @add-all="addAllRoles"
    />

    <!-- 待添加角色列表 -->
    <a-list v-if="roleList.length">
      <a-list-item v-for="(role, index) in roleList" :key="index">
        <div style="display: flex; justify-content: space-between; align-items: center; width: 100%">
          <div>
            <strong>角色名称:</strong> {{ role.name || "未命名角色" }}<br />
            <strong>Token:</strong>
            <span style="word-break: break-all">{{ role.token }}</span><br />
            <strong>服务器:</strong> {{ role.server || "未指定" }}<br />
            <strong>角色序号:</strong> {{ role.roleIndex }}
          </div>
          <n-button type="error" size="small" @click="removeRole(index)">删除</n-button>
        </div>
      </a-list-item>
    </a-list>

    <!-- 操作按钮 -->
    <div class="form-actions">
      <n-button type="primary" size="large" block :loading="isImporting" @click="handleImport">
        <template #icon><n-icon><CloudUpload /></n-icon></template>
        添加Token
      </n-button>
      <n-button block :disabled="isProcessing" @click="$emit('cancel')">
        <template #icon><n-icon><Close /></n-icon></template>
        取消
      </n-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onUnmounted, reactive, ref, watch } from "vue";
import { Close, CloudUpload, Refresh, Scan } from "@vicons/ionicons5";
import { NButton, NForm, NFormItem, NIcon, NInput, useMessage } from "naive-ui";

import ServerRoleList from "@/components/ServerRoleList.vue";
import useIndexedDB from "@/hooks/useIndexedDB";
import { useTokenStore } from "@/stores/tokenStore";
import { saveBinBackup } from "@/utils/binBackup";
import { downloadFile } from "@/utils/imageExport";
import {
  extractQqUserInfo,
  fetchQqRoles,
  loginByQqCode,
  qqBaseDataToBin,
  type QqBaseData,
  type QqEncryptUserInfo,
} from "@/utils/qqLogin";
import { QqScanService, QqScanServiceError } from "@/utils/qqScanService";
import { getTokenId, transformToken } from "@/utils/token";

const emit = defineEmits(["cancel", "ok"]);
const tokenStore = useTokenStore();
const { storeArrayBuffer } = useIndexedDB();
const message = useMessage();

const POLL_INTERVAL = 1500;
/** 兜底过期时长，正常情况下以上游 expiresAt 为准（约 115s） */
const FALLBACK_TTL = 115_000;

const mode = ref<"service" | "code" | "paste">("service");

const codeText = ref("");
const responseText = ref("");
const parseError = ref("");
const isProcessing = ref(false);
const isImporting = ref(false);
const diagLog = ref<string[]>([]);

const qrImage = ref("");
const statusMessage = ref("点击获取 QQ 登录二维码");
const statusType = ref("info");

const serverListData = ref<any[]>([]);
const currentBaseData = ref<QqBaseData | null>(null);

const importForm = reactive({
  nameTemplate: "{name}-{index}-{id}",
  wsUrl: "",
});

const roleList = ref<
  Array<{
    id: string;
    name: string;
    roleId: string;
    token: string;
    server: string;
    roleIndex?: number;
    wsUrl: string;
    importMethod: string;
  }>
>([]);

// ===== 扫码状态机 =====
let service: QqScanService | null = null;
let taskId = "";
let pollTimer: ReturnType<typeof setInterval> | null = null;
let deadline = 0;
let inFlight = false;
let pollToken = 0;
let disposed = false;
/** 取消请求串行化：上游同时只允许一个会话，必须先释放再开新的 */
let releaseChain: Promise<void> = Promise.resolve();

const setStatus = (text: string, type: "info" | "success" | "error" = "info") => {
  statusMessage.value = text;
  statusType.value = type;
};

const pushLog = (text: string) => {
  diagLog.value.push(text);
  if (diagLog.value.length > 6) diagLog.value.shift();
};

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const stopPolling = () => {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  pollToken += 1;
};

/** 释放上游会话（幂等、串行），失败静默 */
const releaseTask = (id: string): Promise<void> => {
  if (!id || !service) return releaseChain;
  const current = service;
  releaseChain = releaseChain
    .then(() => current.cancel(id))
    .catch(() => {})
    .finally(() => {
      if (service === current) service = null;
    });
  return releaseChain;
};

/** userInfo → 角色列表 —— 三条路都汇到这里 */
const applyUserInfo = async (info: QqEncryptUserInfo) => {
  setStatus("正在用登录凭据读取角色列表…", "info");
  const { baseData, roles } = await fetchQqRoles(info);
  currentBaseData.value = baseData;
  serverListData.value = roles;
  setStatus(`读取成功，共 ${roles.length} 个角色，请勾选后添加`, "success");
};

/** 扫码确认后的收尾：取 js_code → 换用户信息 → 角色列表 */
const handleConfirmed = async () => {
  if (!service) throw new Error("授权服务会话已失效，请重新获取二维码");

  setStatus("已确认，正在向 QQ 取登录 code…", "success");
  const code = await service.code(taskId);
  // provider 取完 code 后自己会释放 QQ 会话，这里只需清掉本地引用
  service = null;
  taskId = "";
  pushLog(`已取得 js_code（${code.length} 字符）`);

  const info = await loginByQqCode(code);
  await applyUserInfo(info);
};

const pollScanStatus = async (token: number) => {
  if (inFlight || disposed || token !== pollToken || !service || !taskId) return;
  inFlight = true;

  try {
    const remain = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    if (remain <= 0) {
      stopPolling();
      const id = taskId;
      taskId = "";
      qrImage.value = "";
      setStatus("二维码已过期，请重新获取", "error");
      void releaseTask(id);
      return;
    }

    const task = await service.status(taskId);
    if (disposed || token !== pollToken) return;

    if (task.expiresAt) deadline = Math.min(deadline, task.expiresAt);

    if (task.status === "waiting_scan") {
      setStatus(`请用手机 QQ 扫码并确认（剩余 ${remain}s）`, "info");
      return;
    }
    if (task.status === "scanned") {
      setStatus(`已扫码，请在手机 QQ 上点确认（剩余 ${remain}s）`, "info");
      return;
    }
    if (task.status === "confirmed") {
      stopPolling();
      qrImage.value = "";
      try {
        await handleConfirmed();
      } catch (error) {
        pushLog(`换取角色失败：${errText(error)}`);
        setStatus(`登录失败：${errText(error)}`, "error");
      }
      return;
    }

    // failed / expired / cancelled
    stopPolling();
    const id = taskId;
    taskId = "";
    qrImage.value = "";
    setStatus(
      task.status === "expired"
        ? "二维码已过期，请重新获取"
        : task.status === "cancelled"
          ? "扫码已取消，请重新获取"
          : "QQ 授权失败，请重新扫码",
      "error",
    );
    void releaseTask(id);
  } catch (error) {
    if (disposed || token !== pollToken) return;
    stopPolling();
    const id = taskId;
    taskId = "";
    qrImage.value = "";
    pushLog(errText(error));
    setStatus(errText(error), "error");
    void releaseTask(id);
  } finally {
    inFlight = false;
  }
};

/** 出码主流程 */
const generateQrCode = async () => {
  stopPolling();

  isProcessing.value = true;
  qrImage.value = "";
  parseError.value = "";
  diagLog.value = [];
  setStatus("正在向授权服务申请二维码…", "info");

  const previousId = taskId;
  taskId = "";
  try {
    await releaseTask(previousId);
    if (disposed) return;

    service = new QqScanService();
    const task = await service.start();
    if (disposed) {
      void releaseTask(task.id);
      return;
    }

    taskId = task.id;
    qrImage.value = task.qrImage || "";
    deadline = task.expiresAt || Date.now() + FALLBACK_TTL;

    const token = ++pollToken;
    pollTimer = setInterval(() => {
      void pollScanStatus(token);
    }, POLL_INTERVAL);
    setStatus(
      `请用手机 QQ 扫一扫并确认（剩余 ${Math.ceil((deadline - Date.now()) / 1000)}s）`,
      "success",
    );
  } catch (error) {
    pushLog(errText(error));
    setStatus(errText(error), "error");
    // 中继还没接上授权服务时，别让用户停在死路上：提示一次，然后切到能用的入口
    if (error instanceof QqScanServiceError && error.code === "SERVICE_NOT_CONFIGURED") {
      message.warning(errText(error), { duration: 8000 });
      mode.value = "code";
    }
  } finally {
    isProcessing.value = false;
  }
};

// ===== 粘贴 code / 登录响应 =====
const loadRolesFromCode = async () => {
  isProcessing.value = true;
  parseError.value = "";
  serverListData.value = [];
  currentBaseData.value = null;

  try {
    const info = await loginByQqCode(codeText.value);
    codeText.value = "";
    await applyUserInfo(info);
    message.success(`读取到 ${serverListData.value.length} 个角色，请勾选后添加`);
  } catch (error) {
    console.error("用 code 读取角色失败", error);
    parseError.value = errText(error);
  } finally {
    isProcessing.value = false;
  }
};

const loadRolesFromResponse = async () => {
  isProcessing.value = true;
  parseError.value = "";
  serverListData.value = [];
  currentBaseData.value = null;

  try {
    const info = extractQqUserInfo(responseText.value);
    await applyUserInfo(info);
    message.success(`读取到 ${serverListData.value.length} 个角色，请勾选后添加`);
  } catch (error) {
    console.error("读取角色失败", error);
    parseError.value = errText(error);
  } finally {
    isProcessing.value = false;
  }
};

// ===== 角色导入 =====
/** 由 serverId 反推区服号与角色序号（与应用宝/微信链路一致） */
const resolveServerInfo = (roleInfo: any) => {
  let sid = Number(roleInfo.serverId);
  let roleIndex = 0;
  if (sid >= 2000000) {
    roleIndex = 2;
    sid -= 2000000;
  } else if (sid >= 1000000) {
    roleIndex = 1;
    sid -= 1000000;
  }
  return { serverNum: sid - 27, roleIndex };
};

const buildRoleBin = (roleInfo: any): ArrayBuffer => {
  if (!currentBaseData.value) throw new Error("登录凭据已丢失，请重新扫码");
  const bin = qqBaseDataToBin(currentBaseData.value, Number(roleInfo.serverId));
  return bin.buffer as ArrayBuffer;
};

const buildBinFileName = (roleInfo: any) => {
  const { serverNum, roleIndex } = resolveServerInfo(roleInfo);
  return `bin-${serverNum}服-${roleIndex}-${roleInfo.roleId}-${roleInfo.name}.bin`;
};

const handleDownload = (roleInfo: any) => {
  try {
    const binBuffer = buildRoleBin(roleInfo);
    const fileName = buildBinFileName(roleInfo);
    const blob = new Blob([new Uint8Array(binBuffer)], { type: "application/octet-stream" });
    downloadFile(blob, fileName);
    message.success(`已开始下载: ${fileName}`);
  } catch (e) {
    console.error("下载失败", e);
    message.error(`下载失败: ${errText(e)}`);
  }
};

const addSelectedRole = async (roleInfo: any) => {
  try {
    const binBuffer = buildRoleBin(roleInfo);
    const tokenId = getTokenId(binBuffer);
    const roleToken = await transformToken(binBuffer);
    const roleName = roleInfo.name || `角色_${roleInfo.roleId}`;

    storeArrayBuffer(tokenId, binBuffer);
    saveBinBackup(tokenId, binBuffer);

    const { serverNum, roleIndex } = resolveServerInfo(roleInfo);
    const template = importForm.nameTemplate || "{name}-{index}-{id}";
    const finalName = template
      .replace(/{name}/g, () => roleName)
      .replace(/{index}/g, () => String(roleIndex))
      .replace(/{id}/g, () => String(roleInfo.roleId))
      .replace(/{server}/g, () => `${serverNum}服`);

    const exists = roleList.value.some(
      (item) => item.roleId === roleInfo.roleId && item.name === finalName,
    );
    if (exists) {
      message.warning(`角色 ${finalName} 已在待添加列表中`);
      return;
    }

    roleList.value.push({
      id: tokenId,
      roleId: roleInfo.roleId,
      token: roleToken,
      name: finalName,
      server: `${serverNum}服`,
      roleIndex,
      wsUrl: importForm.wsUrl || "",
      importMethod: "qqQrcode",
    });

    message.success(`已添加角色: ${finalName}`);
  } catch (e) {
    console.error("添加角色失败", e);
    message.error(`添加角色失败: ${errText(e)}`);
  }
};

const addAllRoles = async (rows: any[]) => {
  for (const row of rows) {
    await addSelectedRole(row);
  }
};

const removeRole = (index: number) => {
  roleList.value.splice(index, 1);
};

const handleImport = () => {
  if (roleList.value.length === 0) {
    message.error("请先添加至少一个角色");
    return;
  }
  isImporting.value = true;
  roleList.value.forEach((role) => {
    const gameToken = tokenStore.gameTokens.find((item) => item.id === role.id);
    if (gameToken) {
      tokenStore.updateToken(gameToken.id, { ...role });
    } else {
      tokenStore.addToken({ ...role });
    }
  });
  message.success("Token添加成功");
  roleList.value = [];
  isImporting.value = false;
  emit("ok");
};

// 离开扫码模式就别再轮询了，顺手释放上游会话
watch(mode, (value) => {
  if (value === "service") return;
  stopPolling();
  qrImage.value = "";
  const id = taskId;
  taskId = "";
  void releaseTask(id);
});

onUnmounted(() => {
  disposed = true;
  stopPolling();
  void releaseTask(taskId);
  taskId = "";
});
</script>

<style scoped lang="scss">
.qq-qrcode-import {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
  padding: var(--spacing-lg) 0;
}

.mode-tabs {
  display: flex;
  justify-content: center;
}

.service-hint {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.6;
}

.qrcode-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-md) 0;
}

.qr-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 200px;
  height: 200px;
  border: 2px dashed var(--border-light);
  border-radius: var(--border-radius-medium);
  cursor: pointer;
  transition: all var(--transition-normal);
  background: var(--bg-tertiary);

  &:hover {
    border-color: var(--primary-color);
    background: rgba(102, 126, 234, 0.05);
  }

  p {
    margin: var(--spacing-sm) 0 0 0;
    color: var(--text-tertiary);
    font-size: var(--font-size-sm);
  }
}

.qr-image {
  width: 200px;
  height: 200px;
  border: 2px solid var(--border-light);
  border-radius: var(--border-radius-medium);
}

.qr-status {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  text-align: center;
  padding: var(--spacing-xs) var(--spacing-md);
  border-radius: var(--border-radius-small);

  &.info {
    color: var(--text-secondary);
    background: var(--bg-tertiary);
  }

  &.success {
    color: var(--success-color);
    background: rgba(16, 185, 129, 0.1);
  }

  &.error {
    color: var(--error-color);
    background: rgba(239, 68, 68, 0.1);
  }
}

.tried-log {
  font-size: 12px;
  color: var(--text-secondary);

  &-item {
    padding: 2px 0;
  }
}

.paste-hint {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.6;

  code {
    padding: 0 4px;
    border-radius: 3px;
    background: var(--bg-tertiary);
  }
}

.parse-error {
  color: var(--error-color);
  font-size: var(--font-size-sm);
}

.form-actions {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  margin-top: var(--spacing-md);
}
</style>
