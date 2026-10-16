<template>
  <div class="phone-import">
    <!-- 手机号 + 验证码 -->
    <n-form :model="form" label-placement="top">
      <n-form-item label="手机号">
        <n-input
          v-model:value="form.mobile"
          placeholder="请输入11位手机号"
          maxlength="11"
          :allow-input="onlyDigits"
          :disabled="busy"
        />
      </n-form-item>
      <n-form-item label="验证码">
        <n-input-group>
          <n-input
            v-model:value="form.smsCode"
            placeholder="6位验证码"
            maxlength="6"
            :allow-input="onlyDigits"
            :disabled="busy"
          />
          <n-button
            :disabled="countdown > 0 || !validMobile || busy"
            @click="sendCode"
          >
            {{ countdown > 0 ? countdown + "s" : "发送验证码" }}
          </n-button>
        </n-input-group>
      </n-form-item>
    </n-form>

    <div class="form-actions">
      <n-button type="primary" block :loading="busy" @click="login">
        登录并查询区服
      </n-button>
      <n-button block :disabled="busy" @click="$emit('cancel')">取消</n-button>
    </div>

    <n-alert
      v-if="status"
      :type="statusType"
      :title="status"
      style="margin-top: 12px"
    />

    <!-- 角色命名格式 -->
    <n-form
      v-if="serverListData.length"
      :model="importForm"
      label-placement="top"
      style="margin-top: 16px"
    >
      <n-form-item label="角色命名格式">
        <n-input
          v-model:value="importForm.nameTemplate"
          placeholder="{name}-{index}-{id}"
        />
        <template #feedback>
          支持变量: {name}角色名, {id}角色ID, {index}角色序号, {server}区服
        </template>
      </n-form-item>
    </n-form>

    <ServerRoleList
      v-if="serverListData.length"
      :data="serverListData"
      server-column-title="区服ID"
      max-height="50vh"
      @add="addSelectedRole"
      @download="handleDownload"
    />

    <a-list v-if="roleList.length">
      <a-list-item v-for="(role, index) in roleList" :key="index">
        <div
          style="
            display: flex;
            justify-content: space-between;
            align-items: center;
            width: 100%;
          "
        >
          <div>
            <strong>角色名称:</strong> {{ role.name || "未命名角色" }}<br />
            <strong>Token:</strong>
            <span style="word-break: break-all">{{ role.token }}</span
            ><br />
            <strong>服务器:</strong> {{ role.server || "未指定" }}<br />
            <strong>角色序号:</strong> {{ role.roleIndex }}
          </div>
          <n-button type="error" size="small" @click="removeRole(index)">
            删除
          </n-button>
        </div>
      </a-list-item>
    </a-list>

    <div class="form-actions" v-if="roleList.length">
      <n-button type="primary" block @click="handleImport">添加Token</n-button>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { ref, reactive, computed, onUnmounted } from "vue";
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NInputGroup,
  NAlert,
  useMessage,
} from "naive-ui";
import { getTokenId, transformToken, getServerList } from "@/utils/token";
import useIndexedDB from "@/hooks/useIndexedDB";
import { saveBinBackup } from "@/utils/binBackup";
import { g_utils } from "@/utils/bonProtocol";
import { useTokenStore } from "@/stores/tokenStore";
import { downloadFile } from "@/utils/imageExport";
import { hortorLoginWithPhone, sendSmsCode } from "@/utils/hortorLogin";

const emit = defineEmits(["cancel", "ok"]);
const message = useMessage();
const tokenStore = useTokenStore();
const { storeArrayBuffer } = useIndexedDB();

const form = reactive({ mobile: "", smsCode: "" });
const importForm = reactive({ nameTemplate: "{name}-{index}-{id}" });
const busy = ref(false);
const countdown = ref(0);
let timer: any = null;

const validMobile = computed(() => /^1[3-9]\d{9}$/.test(form.mobile));
const status = ref("");
const statusType = ref<"info" | "success" | "error" | "warning">("info");
const setStatus = (msg: string, type: any = "info") => {
  status.value = msg;
  statusType.value = type;
};

const onlyDigits = (v: string) => v.replace(/\D/g, "");

const startCountdown = () => {
  countdown.value = 120;
  timer = setInterval(() => {
    countdown.value -= 1;
    if (countdown.value <= 0) {
      clearInterval(timer);
      timer = null;
    }
  }, 1000);
};

const sendCode = async () => {
  if (!validMobile.value) {
    message.error("请输入有效的手机号");
    return;
  }
  busy.value = true;
  try {
    await sendSmsCode(form.mobile.trim());
    message.success("验证码已发送，请注意接收");
    setStatus("验证码已发送，请查收短信", "success");
    startCountdown();
  } catch (e: any) {
    message.error(e.message || "发送失败");
    setStatus("发送失败：" + (e.message || "未知错误"), "error");
  } finally {
    busy.value = false;
  }
};

const serverListData = ref<any[]>([]);
const originalBinData = ref<any>(null);
const roleList = ref<
  Array<{
    id: string;
    name: string;
    roleId: string;
    token: string;
    server: string;
    roleIndex?: number;
    wsUrl: string;
    importMethod: "phone";
  }>
>([]);

const removeRole = (index: number) => roleList.value.splice(index, 1);

const handleDownload = (roleInfo: any) => {
  if (!originalBinData.value) {
    message.error("Bin数据丢失，请重新登录");
    return;
  }
  try {
    const newData = { ...originalBinData.value };
    newData.serverId = roleInfo.serverId;
    const newBinBuffer = g_utils.encode(newData) as ArrayBuffer;
    let sid = Number(roleInfo.serverId);
    let roleIndex = 0;
    if (sid >= 2000000) {
      roleIndex = 2;
      sid -= 2000000;
    } else if (sid >= 1000000) {
      roleIndex = 1;
      sid -= 1000000;
    }
    const serverNum = sid - 27;
    const fileName = `bin-${serverNum}服-${roleIndex}-${roleInfo.roleId}-${roleInfo.name}.bin`;
    downloadFile(newBinBuffer, fileName);
    message.success(`已开始下载: ${fileName}`);
  } catch (e: any) {
    message.error("下载失败: " + e.message);
  }
};

const addSelectedRole = async (roleInfo: any) => {
  if (!originalBinData.value) {
    message.error("Bin数据丢失，请重新登录");
    return;
  }
  try {
    const newData = { ...originalBinData.value };
    newData.serverId = roleInfo.serverId;
    const newBinBuffer = g_utils.encode(newData) as ArrayBuffer;
    const tokenId = getTokenId(newBinBuffer);
    const roleToken = await transformToken(newBinBuffer);
    const roleName = roleInfo.name || `角色_${roleInfo.roleId}`;

    storeArrayBuffer(tokenId, newBinBuffer);
    saveBinBackup(tokenId, newBinBuffer);

    let sid = Number(roleInfo.serverId);
    let roleIndex = 0;
    if (sid >= 2000000) {
      roleIndex = 2;
      sid -= 2000000;
    } else if (sid >= 1000000) {
      roleIndex = 1;
      sid -= 1000000;
    }
    const serverNum = sid - 27;

    const template = importForm.nameTemplate || "{name}-{index}-{id}";
    const finalName = template
      .replace(/{name}/g, () => roleName)
      .replace(/{index}/g, () => String(roleIndex))
      .replace(/{id}/g, () => String(roleInfo.roleId))
      .replace(/{server}/g, () => `${serverNum}服`);

    if (
      roleList.value.some(
        (r) => r.roleId === roleInfo.roleId && r.name === finalName,
      )
    ) {
      message.warning(`角色 ${finalName} 已在待添加列表中`);
      return;
    }

    roleList.value.push({
      id: tokenId,
      roleId: roleInfo.roleId,
      token: roleToken,
      name: finalName,
      server: `${serverNum}服`,
      roleIndex: roleIndex,
      wsUrl: "",
      importMethod: "phone",
    });
    message.success(`已添加角色: ${finalName}`);
  } catch (e: any) {
    message.error("添加角色失败: " + e.message);
  }
};

const saveAccount = async (arrBuf: ArrayBuffer) => {
  const bin = new Uint8Array(arrBuf);
  try {
    const listStr = await getServerList(bin.buffer);
    const parsedList = JSON.parse(listStr);
    serverListData.value =
      parsedList && typeof parsedList === "object"
        ? Object.values(parsedList).sort((a: any, b: any) => b.power - a.power)
        : [];
    message.success("获取服务器角色列表成功，请选择角色添加");
  } catch (err: any) {
    message.warning("获取服务器角色列表失败：" + (err?.message || "未知错误"));
    serverListData.value = [];
  }
  try {
    const binMsg = g_utils.parse(bin.buffer);
    let binData = binMsg.getData();
    if (!binData && (binMsg as any)._raw) {
      binData = { ...(binMsg as any)._raw };
    }
    originalBinData.value = binData;
  } catch (err: any) {
    console.error("Bin文件解析失败", err);
  }
};

const login = async () => {
  if (!validMobile.value) {
    message.error("请输入有效的手机号");
    return;
  }
  if (form.smsCode.trim().length < 4) {
    message.error("请输入有效的验证码");
    return;
  }
  busy.value = true;
  setStatus("正在通过手机号登录...", "info");
  try {
    const bin = await hortorLoginWithPhone(
      form.mobile.trim(),
      form.smsCode.trim(),
    );
    await saveAccount(bin.buffer);
    setStatus("登录成功，请选择角色添加", "success");
  } catch (e: any) {
    message.error(e.message || "登录失败");
    setStatus("登录失败：" + (e.message || "未知错误"), "error");
  } finally {
    busy.value = false;
  }
};

const handleImport = () => {
  if (roleList.value.length === 0) {
    message.error("请先选择角色");
    return;
  }
  const addedIds = [];
  roleList.value.forEach((role) => {
    const gameToken = tokenStore.gameTokens.find((t) => t.id === role.id);
    if (gameToken) {
      tokenStore.updateToken(gameToken.id, { ...role });
    } else {
      tokenStore.addToken({ ...role });
    }
    addedIds.push(role.id);
  });
  message.success("Token添加成功");
  roleList.value = [];
  // 抛出本次新增/更新的 token id 列表，便于调用方（如批量日常页）做后续同步
  emit("ok", addedIds);
};

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>

<style scoped lang="scss">
.phone-import {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
  padding: var(--spacing-lg) 0;
}

.form-actions {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  margin-top: var(--spacing-xl);
}
</style>
