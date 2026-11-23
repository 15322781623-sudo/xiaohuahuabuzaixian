<template>
  <div class="douyin-qrcode-import">
    <!-- 模式切换：分段等宽，窄屏自动换行 -->
    <div class="mode-tabs">
      <n-radio-group v-model:value="mode" size="small" class="mode-tabs-group">
        <n-radio-button value="browser">浏览器登录</n-radio-button>
        <n-radio-button v-if="scanModeEnabled" value="scan">扫码登录</n-radio-button>
        <n-radio-button value="paste">粘贴 combUser</n-radio-button>
      </n-radio-group>
    </div>

    <!-- ===== 浏览器登录模式（推荐）：扫码交给真实浏览器，绕开 2046 ===== -->
    <template v-if="mode === 'browser'">
      <div class="hint-card">
        <n-icon class="hint-card__icon" size="18"><InformationCircleOutline /></n-icon>
        <div class="hint-card__body">
          <template v-if="runtime === 'web'">
            点下面按钮会弹出抖音登录页，用抖音 App 扫码登录。
            装了配套扩展（<code>browser-extension</code> 目录）时会自动回填 sessionid；
            没装扩展则按 F12 → Application → Cookies → https://www.douyin.com，
            复制 <code>sessionid</code> 粘贴到下方。扫码由你自己的浏览器完成，不会触发 2046。
          </template>
          <template v-else>
            会打开一个独立的 Edge 窗口（真实 Chromium），在里面用抖音 App 扫码登录即可。
            登录成功后会自动读取登录态继续，不会触发 2046。
            若窗口打不开（本机没有 Edge），可用任意浏览器打开
            <code>https://www.douyin.com</code> 登录，再按 F12 → Application → Cookies
            复制 <code>sessionid</code> 粘贴到下方，效果相同。
          </template>
        </div>
      </div>

      <div class="form-actions">
        <n-button type="primary" block :loading="isProcessing" @click="startBrowserLogin">
          <template #icon><n-icon><Scan /></n-icon></template>
          {{ runtime === "web" ? "打开抖音登录页" : "打开抖音登录窗口" }}
        </n-button>
      </div>

      <template v-if="runtime !== 'android'">
        <n-input
          v-model:value="sessionidText"
          placeholder="粘贴 sessionid…"
          class="sessionid-input"
        />
        <div class="form-actions">
          <n-button block :loading="isProcessing" :disabled="!sessionidText.trim()" @click="submitSessionId">
            已登录，继续
          </n-button>
        </div>
      </template>

      <div class="qr-status" :class="statusType">{{ statusMessage }}</div>
      <div v-if="diagLog.length" class="tried-log">
        <div v-for="(line, idx) in diagLog" :key="idx" class="tried-log-item">{{ line }}</div>
      </div>
    </template>

    <!-- ===== 扫码模式 ===== -->
    <template v-else-if="mode === 'scan'">
      <div class="qrcode-container">
        <div v-if="!qrImage" class="qr-placeholder" @click="handleScanClick">
          <n-icon size="48" color="var(--text-tertiary)">
            <Scan />
          </n-icon>
          <p>点击获取抖音登录二维码</p>
        </div>
        <img v-else :src="qrImage" alt="抖音登录二维码" class="qr-image" />
        <div class="qr-status" :class="statusType">{{ statusMessage }}</div>
      </div>

      <div class="form-actions">
        <n-button type="primary" block :loading="isProcessing" @click="handleScanClick">
          <template #icon><n-icon><Refresh /></n-icon></template>
          {{ qrImage ? "刷新二维码" : "获取二维码" }}
        </n-button>
      </div>

      <div v-if="diagLog.length" class="tried-log">
        <div v-for="(line, idx) in diagLog" :key="idx" class="tried-log-item">{{ line }}</div>
      </div>
    </template>

    <!-- ===== 粘贴模式 ===== -->
    <template v-else>
      <div class="hint-card">
        <n-icon class="hint-card__icon" size="18"><InformationCircleOutline /></n-icon>
        <div class="hint-card__body">
          从抓包里复制抖音小游戏的 comb-login 响应（或 combUser 本体）粘贴到下面，读取该账号下所有角色。
        </div>
      </div>
      <n-input
        v-model:value="combUserText"
        type="textarea"
        :rows="5"
        placeholder="粘贴 combUser / comb-login 响应 JSON…"
      />
      <div class="form-actions">
        <n-button type="primary" block :loading="isProcessing" @click="loadRolesFromPaste">
          <template #icon><n-icon><CloudUpload /></n-icon></template>
          读取角色
        </n-button>
      </div>
      <div v-if="parseError" class="parse-error">{{ parseError }}</div>
    </template>

    <!-- 角色命名格式配置（与上方登录区用分隔线隔开） -->
    <n-form class="name-template-form" :model="importForm" label-placement="top">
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
        <div style="display: flex; justify-content: space-between; align-items: center; width: 100%; gap: 12px;">
          <div style="min-width: 0;">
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

    <!-- 操作按钮：桌面「主按钮在右」，手机上下排列、全宽 -->
    <div class="form-actions form-actions--footer">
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
import { Close, CloudUpload, InformationCircleOutline, Refresh, Scan } from "@vicons/ionicons5";
import { NButton, NForm, NFormItem, NIcon, NInput, useMessage } from "naive-ui";

import { DouyinQrSession, douyinErrText } from "@/utils/douyinOAuth";
import { captureSessionId, detectDouyinRuntime } from "@/utils/douyinNativeLogin";
import { openDouyinLoginAndWait } from "@/utils/douyinBrowserExtension";
import {
  combUserToDouyinBin,
  extractDouyinCombUser,
  loginByDouyinCode,
  normalizeCombUser,
} from "@/utils/douyinLogin";
import { getServerList, getTokenId, transformToken } from "@/utils/token";
import useIndexedDB from "@/hooks/useIndexedDB";
import { saveBinBackup } from "@/utils/binBackup";
import { useTokenStore } from "@/stores/tokenStore";
import { downloadFile } from "@/utils/imageExport";
import ServerRoleList from "@/components/ServerRoleList.vue";

const emit = defineEmits(["cancel", "ok"]);
const tokenStore = useTokenStore();
const { storeArrayBuffer } = useIndexedDB();
const message = useMessage();

/** 二维码有效期只有 60~110 秒，过期自动续一张，最多续这么多张 */
const MAX_AUTO_REFRESH = 5;
const POLL_INTERVAL = 4000;
/**
 * 已扫码后的宽限期：码到点也不立刻换。
 * 用户正对着手机点「确认」，这时候把码换掉，确认的就成了作废的旧码，
 * 页面只会一直显示「请扫码」，看起来就是「扫了没反应」。
 */
const SCAN_GRACE = 45_000;

const mode = ref<"browser" | "scan" | "paste">("browser");
const isProcessing = ref(false);
const isImporting = ref(false);
const combUserText = ref("");
const parseError = ref("");
const diagLog = ref<string[]>([]);
/** web 端用户手动粘贴的 sessionid */
const sessionidText = ref("");
/** 当前运行环境：android(APK) / desktop(EXE) / web */
const runtime = detectDouyinRuntime();

/**
 * 内置二维码扫码（由服务端/Go 代理发请求）在抖音侧会被判 2046
 * 「为保障你的账号安全，请前往抖音APP完成验证」，已实测确认。
 * 保留入口供对照排查，推荐走「浏览器登录」（扫码由真实浏览器完成）。
 */
const scanModeEnabled = true;

const qrImage = ref("");
const statusMessage = ref("点击上方按钮开始登录");
const statusType = ref("info");

const serverListData = ref<any[]>([]);
const currentCombUser = ref<any>(null);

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
const session = new DouyinQrSession();
let pollTimer: ReturnType<typeof setInterval> | null = null;
let deadline = 0;
let inFlight = false;
let pollToken = 0;
let autoRefreshed = 0;
let pollSeq = 0;
/** 连续被上游限流（error_code=7）的次数：到阈值就停下来，别越刷越久 */
let rateLimited = 0;
/** 上次手动出码时间，用于节流：连点会连带出码一起被限流 */
let lastScanAt = 0;
/** 组件已卸载：轮询/异常回调不许再动状态 */
let disposed = false;
/** 当前这张码是否已经被扫过（扫过就不能随手换码） */
let scannedOnce = false;

const setStatus = (text: string, type: "info" | "success" | "error" = "info") => {
  statusMessage.value = text;
  statusType.value = type;
};

const pushLog = (text: string) => {
  diagLog.value.push(text);
  if (diagLog.value.length > 10) diagLog.value.shift();
};

const stopPolling = () => {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  pollToken += 1;
};

/** 把 combUser 换成 BIN 并读出角色列表 —— 扫码与粘贴两条路都汇到这里 */
const applyCombUser = async (combUser: unknown) => {
  currentCombUser.value = normalizeCombUser(combUser);
  setStatus("正在生成登录 BIN…", "info");

  const bin = combUserToDouyinBin(currentCombUser.value);
  const listStr = await getServerList(bin.buffer as ArrayBuffer);
  const parsedList = JSON.parse(listStr);

  serverListData.value
    = parsedList && typeof parsedList === "object"
      ? Object.values(parsedList).sort((a: any, b: any) => b.power - a.power)
      : [];

  setStatus(`登录成功，共 ${serverListData.value.length} 个角色，请勾选后添加`, "success");
};

/** 扫码确认后的收尾：收 Cookie → sessionid → 小游戏 code → combUser → 角色列表 */
const handleScanConfirmed = async (redirectUrl: string) => {
  setStatus("抖音扫码成功，正在换取游戏凭据…", "success");

  const credential = await session.finishLogin(redirectUrl);
  pushLog(`小游戏 code 已获取（${credential.code.length} 字符）`);

  setStatus("正在与服务器换取账号信息…", "info");
  const combUser = await loginByDouyinCode(credential.code, credential.anonymousCode);
  await applyCombUser(combUser);
};

/**
 * 浏览器登录的收尾：sessionid → 小游戏 code → combUser → 角色列表。
 * 扫码由真实浏览器完成，这里只做后半段换取。
 */
const finishBySessionId = async (sessionid: string) => {
  const credential = await session.loginWithSessionId(sessionid);
  pushLog(`sessionid 换取小游戏 code 成功（${credential.code.length} 字符）`);

  setStatus("正在与服务器换取账号信息…", "info");
  const combUser = await loginByDouyinCode(credential.code, credential.anonymousCode);
  await applyCombUser(combUser);
};

/** APK / EXE：打开内嵌登录窗口；web：打开抖音官网由用户自己登录 */
const startBrowserLogin = async () => {
  if (isProcessing.value) return;

  if (runtime === "web") {
    isProcessing.value = true;
    setStatus("正在打开抖音登录页，扫码成功后会自动填入…", "info");
    try {
      const sessionid = await openDouyinLoginAndWait(60_000);
      if (!sessionid) {
        setStatus(
          "没有收到登录态回传：请确认已安装配套扩展，或在抖音登录后手动复制 sessionid 粘贴到下方",
          "info",
        );
        return;
      }
      pushLog("扩展已回传 sessionid");
      setStatus("登录成功，正在换取游戏凭据…", "success");
      await finishBySessionId(sessionid);
    } catch (error) {
      setStatus(`登录失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      isProcessing.value = false;
    }
    return;
  }

  isProcessing.value = true;
  setStatus("正在打开抖音登录窗口…", "info");
  try {
    const sessionid = await captureSessionId();
    if (!sessionid) {
      setStatus("已取消登录", "info");
      return;
    }
    pushLog("已读取登录态（sessionid）");
    setStatus("登录成功，正在换取游戏凭据…", "success");
    await finishBySessionId(sessionid);
  } catch (error) {
    setStatus(`登录失败：${error instanceof Error ? error.message : String(error)}`, "error");
  } finally {
    isProcessing.value = false;
  }
};

/** web：提交手动粘贴的 sessionid */
const submitSessionId = async () => {
  if (isProcessing.value) return;

  const sessionid = sessionidText.value.trim();
  if (!sessionid) return;

  isProcessing.value = true;
  setStatus("正在换取游戏凭据…", "info");
  try {
    await finishBySessionId(sessionid);
  } catch (error) {
    setStatus(`换取失败：${error instanceof Error ? error.message : String(error)}`, "error");
  } finally {
    isProcessing.value = false;
  }
};

/** 轮询扫码状态 */
const pollScanStatus = async (token: number, qrToken: string) => {
  if (inFlight || token !== pollToken) return;
  inFlight = true;

  try {
    const now = Date.now();
    const remain = Math.max(0, Math.ceil((deadline - now) / 1000));
    const late = now > deadline;

    // 没人扫过的码到点就换新的
    if (late && !scannedOnce) {
      stopPolling();
      if (autoRefreshed < MAX_AUTO_REFRESH) {
        autoRefreshed += 1;
        pushLog(`二维码到期，自动换码第 ${autoRefreshed} 张（旧码作废，需重新扫）`);
        setStatus(`二维码已过期，已自动换码（第 ${autoRefreshed} 张），请重新扫`, "info");
        await startScan();
      } else {
        qrImage.value = "";
        setStatus("二维码已过期，请重新获取", "error");
      }
      return;
    }

    // 已经扫过的码：继续轮询同一张码，等用户在手机上确认
    if (late && scannedOnce && now > deadline + SCAN_GRACE) {
      stopPolling();
      qrImage.value = "";
      pushLog("已扫码但迟迟没有确认，二维码作废");
      setStatus("二维码已过期，请重新获取（刚才的确认可能已失效）", "error");
      return;
    }

    pollSeq += 1;
    const result = await session.pollQr(qrToken);
    if (token !== pollToken) return;

    // 每次轮询都留痕：看不清状态时靠它判断是「没扫到」还是「扫了没确认」
    const upstream = result.rawStatus && result.rawStatus !== result.status
      ? `(上游 ${result.rawStatus})`
      : "";
    const code = result.errorCode === undefined ? "" : ` code=${result.errorCode}`;
    const detail = result.debug ? ` ${result.debug}` : "";
    pushLog(`#${pollSeq} ${result.status}${upstream}${code}${detail}`);

    if (result.status === "new") {
      // 上游限流：4 秒一次的固定节奏只会把限制拖得更久，到阈值就明确停下来
      if (result.rawStatus === "rate_limited") {
        rateLimited += 1;
        if (rateLimited >= 3) {
          stopPolling();
          qrImage.value = "";
          setStatus("抖音限流（访问太频繁），请等 1~2 分钟后再获取二维码", "error");
          pushLog("连续被限流，已停止轮询；建议等待或切换网络（换出口 IP）后重试");
          return;
        }
        setStatus(`抖音限流，稍后自动重试（${rateLimited}/3）…`, "info");
        return;
      }

      rateLimited = 0;
      setStatus(
        scannedOnce
          ? "已扫码，请在抖音中确认登录"
          : `请用手机抖音扫码登录（剩余 ${remain}s）`,
        "info",
      );
      return;
    }

    if (result.status === "scanned") {
      scannedOnce = true;
      autoRefreshed = 0;
      setStatus(
        late
          ? "已扫码，请在抖音中确认登录（二维码已过期，确认可能失败）"
          : `已扫码，请在抖音中确认登录（剩余 ${remain}s）`,
        "info",
      );
      return;
    }

    if (result.status === "expired") {
      stopPolling();
      if (scannedOnce) {
        // 已经扫过就别偷偷换码了，明确告诉用户这一张废了
        qrImage.value = "";
        pushLog("上游判定二维码过期（已扫码但未确认）");
        setStatus("二维码已过期，请重新获取（刚才的确认可能已失效）", "error");
      } else if (autoRefreshed < MAX_AUTO_REFRESH) {
        autoRefreshed += 1;
        pushLog(`上游判定二维码过期，自动换码第 ${autoRefreshed} 张`);
        setStatus(`二维码已过期，已自动换码（第 ${autoRefreshed} 张），请重新扫`, "info");
        await startScan();
      } else {
        qrImage.value = "";
        setStatus("二维码已过期，请重新获取", "error");
      }
      return;
    }

    if (result.status === "error") {
      stopPolling();
      pushLog(`轮询失败：error_code=${result.errorCode ?? "-"} ${result.description || ""}`);
      // 2046 是抖音对「非浏览器发起」的会话的风控，参数层面绕不过，
      // 直接引导用户换到「浏览器登录」（内核级真实浏览器，不会触发）
      const hint = result.errorCode === 2046
        ? "（内置扫码由代理转发请求，抖音会判定环境风险，换网络或换号都绕不过。"
          + "请改用上方「浏览器登录」，同样的二维码在真实浏览器里扫）"
        : "";
      setStatus(`扫码失败：${result.description || "上游返回异常"}${hint}`, "error");
      return;
    }

    // confirmed
    stopPolling();
    autoRefreshed = 0;
    try {
      await handleScanConfirmed(result.redirectUrl || "");
    } catch (error) {
      console.error("抖音登录失败", error);
      const text = douyinErrText(error);
      pushLog(`换取凭据失败：${text}`);
      setStatus(`登录失败：${text}`, "error");
    }
  } catch (error) {
    // 轮询本身抛错（网络/超时/解析）：这里以前没有 catch，异常会变成
    // unhandled rejection 被静默吞掉，界面就一直停在二维码上不动，
    // 看起来正是「扫了没反应」。
    if (disposed || token !== pollToken) return;
    const text = douyinErrText(error);
    pushLog(`#${pollSeq} 轮询异常：${text}`);
    if (text.includes("请求超时")) {
      const remain = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setStatus(
        scannedOnce
          ? "已扫码，请在抖音中确认登录（网络较慢，正在重试）"
          : `网络较慢，正在重试（剩余 ${remain}s）`,
        "info",
      );
      return;
    }
    stopPolling();
    qrImage.value = "";
    setStatus(`扫码失败：${text}`, "error");
  } finally {
    inFlight = false;
  }
};

/** 出码主流程（也可用作过期自动续码） */
const startScan = async () => {
  stopPolling();
  isProcessing.value = true;
  setStatus("正在连接抖音…", "info");

  try {
    const qr = await session.createQr();
    qrImage.value = qr.imageUrl;
    deadline = qr.expireAt;
    scannedOnce = false;
    parseError.value = "";

    const token = ++pollToken;
    pollSeq = 0;
    rateLimited = 0;
    pollTimer = setInterval(() => {
      void pollScanStatus(token, qr.token);
    }, POLL_INTERVAL);

    setStatus(`请用手机抖音扫一扫并确认（剩余 ${Math.ceil((deadline - Date.now()) / 1000)}s）`, "success");
  } catch (error) {
    console.error("获取抖音二维码失败", error);
    const text = douyinErrText(error);
    pushLog(text);
    setStatus(text, "error");
  } finally {
    isProcessing.value = false;
  }
};

/** 出码按钮：15 秒内不重复出码，连点会把自己直接送进抖音的频率限制 */
const handleScanClick = () => {
  const now = Date.now();
  if (now - lastScanAt < 15_000) {
    setStatus("操作太频繁，请稍候再试（抖音对出码有频率限制）", "info");
    return;
  }
  lastScanAt = now;
  void startScan();
};

// ===== 粘贴模式 =====
const loadRolesFromPaste = async () => {
  isProcessing.value = true;
  parseError.value = "";
  serverListData.value = [];

  try {
    const combUser = extractDouyinCombUser(combUserText.value);
    await applyCombUser(combUser);
    if (serverListData.value.length === 0) {
      parseError.value = "没有读到任何角色，确认这个账号下是否真的建过角色";
    } else {
      message.success(`读取到 ${serverListData.value.length} 个角色，请勾选后添加`);
    }
  } catch (error) {
    console.error("读取角色失败", error);
    parseError.value = douyinErrText(error);
  } finally {
    isProcessing.value = false;
  }
};

// ===== 角色导入 =====
/** 由 serverId 反推区服号与角色序号（与应用宝/QQ 链路一致） */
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

const buildBinFileName = (roleInfo: any) => {
  const { serverNum, roleIndex } = resolveServerInfo(roleInfo);
  return `bin-${serverNum}服-${roleIndex}-${roleInfo.roleId}-${roleInfo.name}.bin`;
};

/** 按角色真实 serverId 重编 BIN（info 不变，只换 serverId） */
const buildRoleBin = (roleInfo: any): ArrayBuffer => {
  if (!currentCombUser.value) throw new Error("登录凭据已丢失，请重新扫码");
  const bin = combUserToDouyinBin(currentCombUser.value, Number(roleInfo.serverId));
  return bin.buffer as ArrayBuffer;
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
    message.error(`下载失败: ${douyinErrText(e)}`);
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
      importMethod: "douyinQrcode",
    });

    message.success(`已添加角色: ${finalName}`);
  } catch (e) {
    console.error("添加角色失败", e);
    message.error(`添加角色失败: ${douyinErrText(e)}`);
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

// 切到粘贴模式就别再轮询了（`code` 是一次性的，别在后台白白消费扫码态）
watch(mode, (value) => {
  if (value !== "scan") stopPolling();
});

onUnmounted(() => {
  disposed = true;
  stopPolling();
});
</script>

<style scoped lang="scss">
.douyin-qrcode-import {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 0 0;
  min-width: 0;
}

/* 模式切换：三格等宽分段 */
.mode-tabs {
  display: flex;
}

.mode-tabs-group {
  display: flex;
  width: 100%;
}

.mode-tabs-group :deep(.n-radio-button) {
  flex: 1 1 0;
  min-width: 0;
  text-align: center;
}

/* 窄屏时「粘贴 combUser」这类长标签允许折行，不撑破按钮 */
.mode-tabs-group :deep(.n-radio-button__label) {
  white-space: normal;
  line-height: 1.3;
}

/* 说明卡片：浅底 + 左侧强调条 */
.hint-card {
  display: flex;
  gap: 8px;
  padding: 10px 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--n-divider-color, rgba(128, 128, 128, 0.14));
  border-left: 3px solid var(--primary-color, #667eea);
  border-radius: 8px;
  color: var(--text-secondary);
  font-size: 12.5px;
  line-height: 1.7;

  code {
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--bg-tertiary);
    font-size: 12px;
  }
}

.hint-card__icon {
  flex: none;
  margin-top: 3px;
  color: var(--primary-color, #667eea);
}

.hint-card__body {
  min-width: 0;
  word-break: break-word;
}

/* 扫码区：与说明卡片同样的分组视觉 */
.qrcode-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 16px 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--n-divider-color, rgba(128, 128, 128, 0.14));
  border-radius: 10px;
}

.qr-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 180px;
  height: 180px;
  border: 2px dashed var(--border-light);
  border-radius: var(--border-radius-medium);
  cursor: pointer;
  transition: all var(--transition-normal);
  background: var(--bg-primary);

  &:hover {
    border-color: var(--primary-color);
    background: rgba(102, 126, 234, 0.05);
  }

  p {
    margin: 8px 0 0 0;
    color: var(--text-tertiary);
    font-size: var(--font-size-sm);
  }
}

.qr-image {
  width: 180px;
  height: 180px;
  border: 2px solid var(--border-light);
  border-radius: var(--border-radius-medium);
  background: #fff;
}

.qr-status {
  width: 100%;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  text-align: center;
  padding: 6px 10px;
  border-radius: 6px;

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
  max-height: 120px;
  overflow-y: auto;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-secondary);
  font-size: 12px;
  color: var(--text-secondary);

  &-item {
    padding: 1px 0;
    word-break: break-all;
  }
}

.parse-error {
  color: var(--error-color);
  font-size: var(--font-size-sm);
}

/* 命名格式：与上方登录区用虚线分隔 */
.name-template-form {
  margin-top: 2px;
  padding-top: 12px;
  border-top: 1px dashed var(--n-divider-color, rgba(128, 128, 128, 0.18));
}

/* 按钮区：桌面主按钮在右、等分；手机上下全宽 */
.form-actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;

  :deep(.n-button) {
    flex: 1 1 0;
  }
}

.form-actions--footer {
  margin-top: 8px;
  padding-top: 14px;
  border-top: 1px solid var(--n-divider-color, rgba(128, 128, 128, 0.14));
}

@media (min-width: 641px) {
  .form-actions {
    flex-direction: row-reverse;
    justify-content: flex-start;
  }
}

@media (max-width: 640px) {
  .form-actions {
    flex-direction: column;
  }

  .qrcode-container {
    padding: 12px 10px;
  }

  .qr-placeholder,
  .qr-image {
    width: 160px;
    height: 160px;
  }
}
</style>
