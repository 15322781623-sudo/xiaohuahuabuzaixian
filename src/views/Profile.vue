<template>
  <div class="profile-page">
    <div class="container">
      <div class="page-header">
        <h1>个人资料</h1>
        <p>管理您的账户信息和偏好设置</p>
      </div>

      <h2>基本信息</h2>
      <a-card>
        <a-form label-placement="left" label-width="80px" :model="userInfo">
          <a-form-item label="用户名">
            <a-input readonly v-model:value="userInfo.username"></a-input>
          </a-form-item>
          <a-form-item label="邮箱">
            <a-input v-model:value="userInfo.email"></a-input>
          </a-form-item>
          <a-form-item label="昵称">
            <a-input
              placeholder="请输入昵称"
              v-model:value="userInfo.nickname"
            ></a-input>
          </a-form-item>
          <a-form-item label="手机">
            <a-input
              placeholder="请输入手机号"
              v-model:value="userInfo.phone"
            ></a-input>
          </a-form-item>
        </a-form>

        <template #actions>
          <a-button type="primary" @click="saveProfile"> 保存更改 </a-button>
        </template>
      </a-card>

      <h2>密码修改</h2>
      <a-card>
        <a-form
          ref="passwordFormRef"
          label-placement="left"
          label-width="100px"
          :model="passwordForm"
        >
          <a-form-item label="当前密码" prop="currentPassword">
            <a-input
              placeholder="请输入当前密码"
              type="password"
              v-model:value="passwordForm.currentPassword"
            ></a-input>
          </a-form-item>
          <a-form-item label="新密码" prop="newPassword">
            <a-input
              placeholder="请输入新密码"
              type="password"
              v-model:value="passwordForm.newPassword"
            ></a-input>
          </a-form-item>
          <a-form-item label="确认新密码" prop="confirmPassword">
            <a-input
              placeholder="请再次输入新密码"
              type="password"
              v-model:value="passwordForm.confirmPassword"
            ></a-input>
          </a-form-item>
        </a-form>
        <template #actions>
          <a-button type="primary" @click="changePassword"> 修改密码 </a-button>
        </template>
      </a-card>

      <h2>系统偏好</h2>
      <a-card>
        <a-form>
          <a-form-item label="主题设置">
            <n-select
              v-model:value="preferences.theme"
              :options="themeOptions"
              @update:value="updateTheme"
            ></n-select>
            <template #extra> 选择您喜欢的界面主题 </template>
          </a-form-item>
          <a-form-item label="语言设置">
            <n-select
              v-model:value="preferences.language"
              :options="languageOptions"
            ></n-select>
            <template #extra> 选择界面显示语言 </template>
          </a-form-item>
          <a-form-item label="通知设置">
            <n-switch v-model:value="preferences.notifications"></n-switch>
            <template #extra> 接收任务完成通知 </template>
          </a-form-item>
          <a-form-item label="开发者模式">
            <n-switch v-model:value="isDevMode"></n-switch>
            <template #extra>
              开启后显示移动端调试控制台，可查看日志/网络/存储等数据（已内置，无需联网）
              <span v-if="devModeStatus === 'loading'"> 加载中… </span>
              <span v-else-if="devModeStatus === 'error'" style="color: var(--error-color)">
                加载失败，请关闭后重新打开
              </span>
            </template>
          </a-form-item>
          <a-form-item label="游戏窗口调试">
            <n-switch :value="gameDebugEnabled" @update:value="toggleGameDebug"></n-switch>
            <template #extra> 开启后游戏窗口右下角出现「调」按钮，可查看 SDK 自检与业务请求（含请求参数/响应数据，点击条目展开；贴图资源已过滤），已打开的游戏窗口实时生效 </template>
          </a-form-item>
          <a-form-item v-if="isTauriEnv" label="桌面端 DevTools">
            <n-switch
              v-model:value="isTauriDevTools"
              :loading="isTogglingDevTools"
              @update:value="toggleTauriDevTools"
            ></n-switch>
            <template #extra> 桌面端（EXE）专用：开启后立即弹出 Chrome 调试面板，并记住到下次启动；默认关闭 </template>
          </a-form-item>
          <a-form-item label="自动执行">
            <n-switch v-model:value="preferences.autoExecute"></n-switch>
            <template #extra> 默认开启任务自动执行 </template>
          </a-form-item>
          <a-form-item v-if="isTauriEnv" label="窗口关闭行为">
            <n-radio-group v-model:value="closeAction">
              <n-radio value="minimize">最小化到托盘</n-radio>
              <n-radio value="exit">退出程序</n-radio>
            </n-radio-group>
            <template #extra> 点击窗口关闭按钮（X）时的默认动作 </template>
          </a-form-item>
          <a-form-item v-if="isTauriEnv" label="关闭直接执行">
            <n-switch v-model:value="closeSkipConfirm"></n-switch>
            <template #extra>
              开启后点 X 不再弹出确认框，直接按上方所选动作执行；关闭则每次弹框确认（也可在弹框中勾选「不再提示」）
            </template>
          </a-form-item>
          <a-form-item label="自动跳转">
            <div style="display: flex; gap: 24px; align-items: center; flex-wrap: wrap;">
              <span v-for="p in redirectPageStates" :key="p.key" style="display: inline-flex; align-items: center; gap: 8px;">
                {{ p.label }}
                <n-switch :value="p.enabled" @update:value="(on) => toggleRedirectPage(p.key, on)"></n-switch>
              </span>
            </div>
            <template #extra> 各页面独立控制，开启后倒计时结束自动跳转到批量日常页面（默认仅首页开启） </template>
          </a-form-item>
          <a-form-item label="默认启动页">
            <n-select
              :value="defaultStartPage"
              :options="DEFAULT_START_PAGES.map(p => ({ label: p.label, value: p.key }))"
              style="width: 160px"
              @update:value="saveDefaultStartPage"
            />
            <template #extra> 打开应用时默认显示的页面，默认为 Token 管理 </template>
          </a-form-item>
          <a-form-item label="跳转倒计时">
            <n-input-number
              v-model:value="autoRedirectSeconds"
              :min="10"
              :max="3600"
              :step="10"
              style="width: 160px"
              @update:value="saveRedirectSeconds"
            ></n-input-number>
            <template #extra> 自动跳转等待秒数（10-3600，默认120秒） </template>
          </a-form-item>
        </a-form>
      </a-card>

      <h2>Token管理</h2>
      <TokenManager></TokenManager>

      <h2>账户安全</h2>
      <a-card>
        <div class="security-items">
          <div class="security-item">
            <div class="security-info">
              <h3>两步验证</h3>
              <p>为您的账户添加额外的安全保护</p>
            </div>
            <n-button @click="setupTwoFactor"> 设置 </n-button>
          </div>

          <div class="security-item">
            <div class="security-info">
              <h3>登录历史</h3>
              <p>查看最近的登录记录</p>
            </div>
            <n-button @click="viewLoginHistory"> 查看 </n-button>
          </div>

          <div class="security-item">
            <div class="security-info">
              <h3>数据导出</h3>
              <p>导出您的所有数据</p>
            </div>
            <n-button @click="exportData"> 导出 </n-button>
          </div>

          <div class="security-item danger">
            <div class="security-info">
              <h3>删除账户</h3>
              <p>永久删除您的账户和所有数据</p>
            </div>
            <n-button type="error" @click="deleteAccount"> 删除 </n-button>
          </div>
        </div>
      </a-card>
    </div>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useDialog, useMessage } from "naive-ui";
import { useAuthStore } from "@/stores/auth";
import { useAutoRedirectSettings, DEFAULT_START_PAGES } from "@/composables/useAutoRedirect";
import { useDeveloperMode } from "@/composables/useDeveloperMode";
import { invoke, isTauri as tauriIsTauri } from "@tauri-apps/api/core";

const router = useRouter();
const message = useMessage();
const dialog = useDialog();
const authStore = useAuthStore();
const passwordFormRef = ref(null);

// 用户信息
const userInfo = reactive({
  username: "",
  email: "",
  nickname: "",
  phone: "",
  avatar: "",
});

// 密码表单
const passwordForm = reactive({
  currentPassword: "",
  newPassword: "",
  confirmPassword: "",
});

// 系统偏好
const preferences = reactive({
  theme: "auto",
  language: "zh-CN",
  notifications: true,
  autoExecute: false,
});

// 自动跳转配置（各页面独立开关，默认仅首页开启，持久化到 localStorage）
const { pageStates: redirectPageStates, seconds: autoRedirectSeconds, startPage: defaultStartPage, togglePage: toggleRedirectPage, saveSeconds: saveRedirectSeconds, saveStartPage: saveDefaultStartPage } = useAutoRedirectSettings();

// 开发者模式（eruda 移动端控制台）
const { isDevMode, devModeStatus } = useDeveloperMode();

// 游戏窗口调试面板开关：读写 localStorage.__game_debug__，
// 游戏页 debug-panel.js 通过同源 storage 事件实时响应（已打开的游戏窗口无需刷新）
const GAME_DEBUG_KEY = "__game_debug__";
const gameDebugEnabled = ref(localStorage.getItem(GAME_DEBUG_KEY) === "1");
const toggleGameDebug = (on) => {
  gameDebugEnabled.value = on;
  try {
    if (on) localStorage.setItem(GAME_DEBUG_KEY, "1");
    else localStorage.removeItem(GAME_DEBUG_KEY);
  } catch (e) {}
};

// 桌面端（EXE）DevTools 开关：默认关闭，持久化在 app_data/devtools-enabled
const isTauriEnv = (() => {
  try {
    return tauriIsTauri();
  } catch {
    return false;
  }
})();
const isTauriDevTools = ref(false);
const isTogglingDevTools = ref(false);

const toggleTauriDevTools = async (on) => {
  isTogglingDevTools.value = true;
  try {
    await invoke("set_devtools_enabled", { enabled: on });
    isTauriDevTools.value = on;
    message.success(on ? "已开启 DevTools（所有窗口）" : "已关闭 DevTools");
  } catch (e) {
    isTauriDevTools.value = !on;
    message.error(`DevTools 开关失败：${e}`);
  } finally {
    isTogglingDevTools.value = false;
  }
};

// 窗口关闭行为（仅桌面端 EXE 生效）：点 X 的默认动作，以及是否跳过确认直接执行。
// 复用 App.vue 关闭守卫读取的 localStorage 键 mainWindowClosePref，即时生效。
const CLOSE_PREF_KEY = "mainWindowClosePref";
const closeAction = ref("minimize"); // 'minimize' | 'exit'
const closeSkipConfirm = ref(false);

function loadCloseBehavior() {
  try {
    const raw = localStorage.getItem(CLOSE_PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && p.action) closeAction.value = p.action === "exit" ? "exit" : "minimize";
      closeSkipConfirm.value = !!(p && p.dontAsk);
    }
  } catch (e) { /* ignore */ }
}

function saveCloseBehavior() {
  try {
    localStorage.setItem(
      CLOSE_PREF_KEY,
      JSON.stringify({ dontAsk: closeSkipConfirm.value, action: closeAction.value })
    );
  } catch (e) { /* ignore */ }
}

// 任意变更即时写入 localStorage（关闭守卫每次点 X 都读取最新值）
watch([closeAction, closeSkipConfirm], saveCloseBehavior);

// 密码验证规则
const passwordRules = {
  currentPassword: [
    { required: true, message: "请输入当前密码", trigger: "blur" },
  ],
  newPassword: [
    { required: true, message: "请输入新密码", trigger: "blur" },
    { min: 6, message: "密码长度不能少于6位", trigger: "blur" },
  ],
  confirmPassword: [
    { required: true, message: "请确认新密码", trigger: "blur" },
    {
      validator: (rule, value) => value === passwordForm.newPassword,
      message: "两次输入的密码不一致",
      trigger: "blur",
    },
  ],
};

// 选项数据
const themeOptions = [
  { label: "跟随系统", value: "auto" },
  { label: "浅色主题", value: "light" },
  { label: "深色主题", value: "dark" },
];

const languageOptions = [
  { label: "简体中文", value: "zh-CN" },
  { label: "English", value: "en-US" },
];

// 方法
const saveProfile = async () => {
  try {
    // 这里应该调用API保存用户信息
    message.success("个人信息保存成功");
  } catch (error) {
    message.error("保存失败，请稍后重试");
  }
};

const changePassword = async () => {
  if (!passwordFormRef.value)
    return;

  try {
    await passwordFormRef.value.validate();

    // 这里应该调用API修改密码
    message.success("密码修改成功");

    // 清空表单
    Object.keys(passwordForm).forEach((key) => {
      passwordForm[key] = "";
    });
  } catch (error) {
    // 验证失败
  }
};

const savePreferences = () => {
  // 保存偏好设置
  localStorage.setItem("userPreferences", JSON.stringify(preferences));
  message.success("偏好设置保存成功");
};

const updateTheme = (theme) => {
  preferences.theme = theme;
  localStorage.setItem("theme", theme);
  if (theme === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
  } else if (theme === "light") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    const prefersDark
      = window.matchMedia
        && window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (prefersDark)
      document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
  }
};

const changeAvatar = () => {
  message.info("头像更换功能开发中...");
};

const setupTwoFactor = () => {
  message.info("两步验证设置功能开发中...");
};

const viewLoginHistory = () => {
  message.info("登录历史查看功能开发中...");
};

const exportData = () => {
  message.info("数据导出功能开发中...");
};

const deleteAccount = () => {
  dialog.warning({
    title: "删除账户",
    content: "此操作将永久删除您的账户和所有数据，且无法恢复。确定要继续吗？",
    positiveText: "确定删除",
    negativeText: "取消",
    onPositiveClick: () => {
      message.error("账户删除功能暂未开放");
    },
  });
};

// 生命周期
onMounted(() => {
  // 读取桌面端 DevTools 开关状态（缺失默认关闭）
  if (isTauriEnv) {
    invoke("get_devtools_enabled")
      .then((on) => {
        isTauriDevTools.value = !!on;
      })
      .catch(() => {});
    loadCloseBehavior();
  }

  // 加载用户信息
  if (authStore.userInfo) {
    Object.assign(userInfo, authStore.userInfo);
  }

  // 加载用户偏好
  const savedPreferences = localStorage.getItem("userPreferences");
  if (savedPreferences) {
    try {
      Object.assign(preferences, JSON.parse(savedPreferences));
    } catch (error) {
      console.error("解析用户偏好失败:", error);
    }
  }
});
</script>

<style scoped lang="scss">
.profile-page {
  min-height: 100dvh;
  background: var(--bg-secondary);
  padding: var(--spacing-xl) 0;
  padding-bottom: calc(var(--spacing-md) + env(safe-area-inset-bottom));
}

.container {
  max-width: 800px;
  margin: 0 auto;
  padding: 0 var(--spacing-lg);
}

.page-header {
  text-align: center;
  margin-bottom: var(--spacing-2xl);

  h1 {
    font-size: var(--font-size-3xl);
    font-weight: var(--font-weight-bold);
    color: var(--text-primary);
    margin-bottom: var(--spacing-sm);
  }

  p {
    color: var(--text-secondary);
    font-size: var(--font-size-lg);
    margin: 0;
  }
}

h2 {
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  margin-bottom: var(--spacing-lg);
}

.profile-section {
  margin-bottom: var(--spacing-2xl);
}

.security-items {
  display: flex;
  gap: var(--spacing-lg);
  flex-direction: column;

  .security-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: var(--spacing-lg);
    border: 1px solid var(--border-light);
    border-radius: var(--border-radius-medium);
    transition: all var(--transition-fast);

    &:hover {
      box-shadow: var(--shadow-light);
    }

    &.danger {
      border-color: var(--error-color);
      background: rgba(208, 48, 80, 0.05);
    }

    .security-info {
      flex: 1;

      h3 {
        font-size: var(--font-size-md);
        font-weight: var(--font-weight-medium);
        color: var(--text-primary);
        margin-bottom: var(--spacing-xs);
      }

      p {
        color: var(--text-secondary);
        font-size: var(--font-size-sm);
        margin: 0;
      }
    }
  }
}

@media (max-width: 768px) {
  .container {
    padding: 0 var(--spacing-md);
  }

  .info-card {
    padding: var(--spacing-lg);
  }

  .preference-item,
  .security-item {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--spacing-md);
  }

  .preference-item .n-select,
  .preference-item .n-switch {
    width: 100%;
  }
}
</style>
