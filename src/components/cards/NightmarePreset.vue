<template>
  <!-- 预设列表弹窗 -->
  <n-modal v-model:show="showPresetList" preset="card" title="一键挑战预设" style="width: 90%; max-width: 700px"
    :bordered="true" :closable="true" :mask-closable="true">
    <div class="preset-list">
      <div class="preset-toolbar">
        <n-button type="primary" size="small" @click="createNewPreset">新建预设</n-button>
        <n-button size="small" type="success" @click="executeAllPresets" :disabled="presets.length === 0">
          按顺序执行全部 ({{ presets.filter(p => p.usePresetTeam !== false).length }}/{{ presets.length }})
        </n-button>
        <n-button size="small" @click="exportPresets">导出预设</n-button>
        <n-upload
          :show-file-list="false"
          accept=".json"
          :custom-request="handleImportPresets"
        >
          <n-button size="small">导入预设</n-button>
        </n-upload>
        <n-popconfirm @positive-click="deleteAllPresets">
          <template #trigger>
            <n-button size="small" type="error" :disabled="presets.length === 0">删除全部</n-button>
          </template>
          确认删除全部 {{ presets.length }} 个预设？此操作不可撤销
        </n-popconfirm>
        <div class="toolbar-switch-group" style="display: flex; align-items: center; gap: 8px;">
          <span style="font-size: 12px; white-space: nowrap;">卡点</span>
          <n-switch
            :value="allWaitLevel8"
            @update:value="toggleAllWaitLevel8"
            :disabled="presets.length === 0"
            size="small"
            class="feature-switch"
          >
            <template #checked>启用</template>
            <template #unchecked>关闭</template>
          </n-switch>
          <span style="font-size: 12px; white-space: nowrap;">队伍</span>
          <n-switch
            :value="allPresetTeam"
            @update:value="toggleAllPresetTeam"
            :disabled="presets.length === 0"
            size="small"
            class="feature-switch"
          >
            <template #checked>启用</template>
            <template #unchecked>关闭</template>
          </n-switch>
        </div>
      </div>
      <div v-for="(preset, pIdx) in presets" :key="preset.id" class="preset-item">
        <div class="preset-info">
          <span class="preset-name">
            {{ pIdx + 1 }}. {{ preset.name }}
            <n-tag v-if="preset.waitLevel8" size="tiny" type="warning" :bordered="false" style="margin-left: 4px;">🕐卡点</n-tag>
            <n-tag v-else size="tiny" :bordered="false" style="margin-left: 4px; opacity: 0.5;">卡点:关</n-tag>
            <n-tag v-if="preset.usePresetTeam !== false" size="tiny" type="success" :bordered="false">✅队伍</n-tag>
            <n-tag v-else size="tiny" type="error" :bordered="false" style="opacity: 0.6;">❎队伍</n-tag>
          </span>
          <span class="preset-meta">
            👑{{ getTokenName(preset.captainTokenId) }}
            <template v-if="preset.memberTokenIds?.length">
              | 队员: {{ preset.memberTokenIds.map(id => getTokenName(id)).join(', ') }}
            </template>
            <template v-else> | 无队员</template>
          </span>
        </div>
        <div class="preset-actions">
          <n-button size="tiny" @click="editPreset(preset)">编辑</n-button>
          <n-button size="tiny" type="success" @click="executePreset(preset)">一键挑战</n-button>
          <n-button size="tiny" type="error" @click="deletePreset(preset.id)">删除</n-button>
          <n-switch
            :value="preset.usePresetTeam !== false"
            @update:value="(val) => { preset.usePresetTeam = val; savePresets(); }"
            size="small"
            class="team-switch"
          >
            <template #checked>队伍</template>
            <template #unchecked>队伍</template>
          </n-switch>
        </div>
      </div>
      <div v-if="presets.length === 0" class="preset-empty">暂无预设，点击"新建预设"创建</div>
    </div>
  </n-modal>

  <!-- 编辑弹窗 -->
  <n-modal v-model:show="showEditor" preset="card" :title="editingPreset ? `编辑预设: ${editingPreset.name}` : '新建预设'"
    style="width: 90%; max-width: 760px" :bordered="true" :closable="true" :mask-closable="false">
    <div class="preset-editor" v-if="form" :key="form.id">
      <!-- 名称 -->
      <div class="editor-row">
        <span class="editor-label">预设名称：</span>
        <n-input v-model:value="form.name" placeholder="输入预设名称" size="small" style="flex: 1;" />
      </div>


      <!-- 成员卡片 -->
      <div class="member-cards">
        <div v-for="(tid, idx) in allMemberIds" :key="tid" class="member-card-item">
          <div class="member-card-info">
            <span class="member-card-badge">{{ idx === 0 ? '👑' : (idx + 1) }}</span>
            <span class="member-card-name">{{ getTokenName(tid) }}</span>
            <n-tag v-if="idx === 0" size="tiny" type="warning">队长</n-tag>
            <n-tag v-else size="tiny">队员</n-tag>
            <n-tag v-if="getPillowCnt(tid) != null" size="tiny" :type="getPillowCnt(tid) === 0 ? 'error' : 'info'">
              🛏{{ getPillowCnt(tid) }}
            </n-tag>
            <n-tag v-if="isInOtherPreset(tid)" size="tiny" type="warning">已在其他预设</n-tag>
          </div>
          <div class="member-card-slot">
            <span class="slot-label">阵容</span>
            <n-select
              :value="getTeamSlot(tid)"
              :options="teamSlotOptions"
              size="tiny"
              style="width: 72px;"
              @update:value="(val) => setTeamSlot(tid, val)"
            />
          </div>
          <n-button
            v-if="idx !== 0"
            size="tiny"
            quaternary
            type="warning"
            @click="setAsCaptain(tid)"
            title="将该成员设为队长，原队长自动转为队员"
          >
            👑设为队长
          </n-button>
          <n-button size="tiny" quaternary type="error" @click="removeMember(tid)">×</n-button>
        </div>
        <n-select
          :value="null"
          :options="addMemberOptions"
          size="small"
          filterable
          clearable
          placeholder="🔍 搜索并添加成员..."
          style="width: 260px;"
          @update:value="addMember"
        />
        <span v-if="addMemberOptions.length === 0" style="font-size: 12px; color: #999;">（无可用成员）</span>
      </div>

      <!-- 关卡配置网格 -->
      <div class="levels-section">
        <div class="levels-header">
          <span class="levels-title">关卡配置</span>
          <n-button size="tiny" @click="applyLv1ToAll">套用第1关到所有关</n-button>
        </div>
        <div class="level-grid-table" :style="{ gridTemplateColumns: `60px repeat(${Math.max(allMemberIds.length, 1)}, 1fr)` }">
          <!-- 表头：成员名 -->
          <div class="grid-header-cell"></div>
          <div v-for="tid in allMemberIds" :key="`h-${tid}`" class="grid-header-cell">
            <span class="grid-header-name">{{ getRoleName(tid) }}</span>
          </div>
          <!-- 每行：关卡 -->
          <template v-for="lv in 8" :key="lv">
            <div class="grid-level-cell">
              <span class="grid-level-name">第{{ lv }}关</span>
              <span class="grid-level-boss">{{ BOSS_NAME[lv] }}</span>
            </div>
            <div v-for="tid in allMemberIds" :key="`c-${lv}-${tid}`" class="grid-cell">
              <div class="grid-cell-btns">
                <n-button
                  size="tiny"
                  :type="getAttackOrder(lv, tid) > 0 ? 'primary' : 'default'"
                  :class="{ 'btn-active': getAttackOrder(lv, tid) > 0 }"
                  @click="toggleAttack(lv, tid)"
                >出战{{ getAttackOrder(lv, tid) > 0 ? ' ' + getAttackOrder(lv, tid) : '' }}</n-button>
                <n-button
                  size="tiny"
                  :type="isRecovery(lv, tid) ? 'warning' : 'default'"
                  :class="{ 'btn-active': isRecovery(lv, tid) }"
                  @click="toggleRecovery(lv, tid)"
                >恢复</n-button>
                <n-button
                  size="tiny"
                  :type="isFullRage(lv, tid) ? 'error' : 'default'"
                  :class="{ 'btn-active': isFullRage(lv, tid) }"
                  @click="toggleFullRage(lv, tid)"
                >满怒</n-button>
              </div>
            </div>
          </template>
        </div>
      </div>

      <!-- 凌晨卡点开关 -->
      <div class="editor-row" style="margin-top: 10px; display: flex; align-items: center; padding: 8px; background: var(--bg-secondary, #f5f5f5); border-radius: 6px;">
        <span class="editor-label">凌晨卡点：</span>
        <n-switch
          :value="form.waitLevel8"
          @update:value="(val) => { form.waitLevel8 = val; }"
          class="feature-switch"
        >
          <template #checked>启用</template>
          <template #unchecked>关闭</template>
        </n-switch>
        <span style="font-size: 12px; color: #888; margin-left: 8px;">
          开启后，周日执行时打完第7关会等待至周一00:00再挑战第8关
        </span>
      </div>

      <!-- 预设队伍开关 -->
      <div class="editor-row" style="margin-top: 6px; display: flex; align-items: center; padding: 8px; background: var(--bg-secondary, #f5f5f5); border-radius: 6px;">
        <span class="editor-label">预设队伍：</span>
        <n-switch
          :value="form.usePresetTeam !== false"
          @update:value="(val) => { form.usePresetTeam = val; }"
          class="feature-switch"
        >
          <template #checked>启用</template>
          <template #unchecked>关闭</template>
        </n-switch>
        <span style="font-size: 12px; color: #888; margin-left: 8px;">
          开启后，执行预设时会自动切换各成员的十殿阵容
        </span>
      </div>

      <!-- 保存按钮 -->
      <div class="editor-actions">
        <n-button type="primary" @click="savePreset">保存预设</n-button>
        <n-button @click="showEditor = false">取消</n-button>
      </div>
    </div>
  </n-modal>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useTokenStore } from '@/stores/tokenStore';
import { useMessage } from 'naive-ui';
import { NUpload } from 'naive-ui';
import { downloadFile } from '@/utils/imageExport';

const props = defineProps({
  captainTokenId: { type: String, default: '' },
  memberTokenIds: { type: Array, default: () => [] },
});
const emit = defineEmits(['execute', 'execute-all']);

const tokenStore = useTokenStore();
const message = useMessage();

const BOSS_NAME = {
  1: "秦广王", 2: "楚江王", 3: "宋帝王", 4: "五官王",
  5: "阎罗王", 6: "卞城王", 7: "泰山王", 8: "都市王",
};

const STORAGE_KEY = 'nightmare-presets';

const showPresetList = ref(false);
const showEditor = ref(false);
const presets = ref([]);
const editingPreset = ref(null);
const form = ref(null);

const allMemberIds = computed(() => {
  if (!form.value) return [];
  const ids = [];
  if (form.value.captainTokenId) ids.push(form.value.captainTokenId);
  if (form.value.memberTokenIds) ids.push(...form.value.memberTokenIds);
  return ids;
});

// 成员变更后同步更新关卡配置（保留已有恢复/满怒设置，清理已移除成员）
const reinitAllLevels = () => {
  if (!form.value) return;
  const currentIds = [
    ...(form.value.memberTokenIds || []),
    ...(form.value.captainTokenId ? [form.value.captainTokenId] : []),
  ];
  for (let lv = 1; lv <= 8; lv++) {
    if (!form.value.levelConfig) form.value.levelConfig = {};
    if (!form.value.levelConfig[lv]) {
      form.value.levelConfig[lv] = { priority: [...currentIds], recovery: {}, fullRage: {} };
    } else {
      // ✅ 更新优先级列表：必须「保留原有顺序 + 追加新成员」，不能整体重置。
      //    原实现直接 `priority = [...currentIds]`，即使用户只是加/删了一个队员，
      //    8 关精心排好的出战顺序（toggleAttack / applyLv1ToAll 的成果）也会被静默清空，
      //    并立刻影响下一次执行。
      const oldPriority = Array.isArray(form.value.levelConfig[lv].priority)
        ? form.value.levelConfig[lv].priority
        : [];
      const kept = oldPriority.filter((id) => currentIds.includes(id));
      const appended = currentIds.filter((id) => !kept.includes(id));
      form.value.levelConfig[lv].priority = [...kept, ...appended];
      // 清理已移除成员的恢复/满怒配置
      const rec = form.value.levelConfig[lv].recovery || {};
      const rage = form.value.levelConfig[lv].fullRage || {};
      for (const key of Object.keys(rec)) {
        if (!currentIds.includes(key)) delete rec[key];
      }
      for (const key of Object.keys(rage)) {
        if (!currentIds.includes(key)) delete rage[key];
      }
    }
  }
};

const getTokenName = (tokenId) => {
  if (!tokenId) return '未知';
  const t = tokenStore.gameTokens.find((x) => x.id === tokenId);
  return t ? t.name : tokenId.slice(0, 8);
};

const getRoleName = (id) => {
  if (!id) return '未知';
  // 优先按 tokenId 查找
  const byTokenId = tokenStore.gameTokens.find((x) => x.id === id);
  if (byTokenId) return byTokenId.name;
  // 兼容旧数据：按 roleId 查找
  const byRoleId = tokenStore.gameTokens.find((x) => x.roleId && String(x.roleId) === String(id));
  return byRoleId ? byRoleId.name : `ID:${String(id).slice(-4)}`;
};

// ====== localStorage CRUD ======
const loadPresets = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) { presets.value = []; return; }
    const parsed = JSON.parse(raw);
    // ✅ 必须校验是数组：localStorage 被写成对象/字符串（跨版本迁移、手工修改、导入异常）时，
    //    presets.value 会变成非数组，模板里的 presets.filter(...) 与 v-for 立刻抛错，
    //    整个预设弹窗打不开且无任何提示。卡片侧的 loadPresetsFromStorage 已有此校验，
    //    两处口径统一。
    if (!Array.isArray(parsed)) {
      console.warn('[十殿预设] localStorage nightmare-presets 数据格式异常（非数组），已重置为空列表');
      presets.value = [];
      return;
    }
    // 过滤掉结构明显损坏的条目（无 id / 非对象），避免后续 find/save 时踩空
    presets.value = parsed.filter((p) => p && typeof p === 'object' && p.id);
  } catch (e) {
    console.warn('[十殿预设] 读取预设失败，已重置为空列表:', e?.message || e);
    presets.value = [];
  }
};

const savePresets = () => {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(presets.value)); } catch {}
};

// ====== 初始化关卡配置 ======
const initLevelConfig = (lv) => {
  const priority = [];
  // 从表单中已选的队员开始（使用 tokenId 作为标识符，确保所有成员都出现）
  for (const tid of (form.value?.memberTokenIds || [])) {
    priority.push(tid);
  }
  // 队长放最后
  if (form.value?.captainTokenId) {
    priority.push(form.value.captainTokenId);
  }
  if (!form.value.levelConfig) form.value.levelConfig = {};
  form.value.levelConfig[lv] = { priority, recovery: {}, fullRage: {} };
};

const initAllLevels = () => {
  for (let lv = 1; lv <= 8; lv++) initLevelConfig(lv);
};

// ====== 网格操作 ======
const getAttackOrder = (lv, tokenId) => {
  const priority = form.value?.levelConfig?.[lv]?.priority || [];
  const idx = priority.indexOf(tokenId);
  return idx >= 0 ? idx + 1 : 0;
};

const toggleAttack = (lv, tokenId) => {
  if (!form.value?.levelConfig?.[lv]) return;
  const priority = form.value.levelConfig[lv].priority;
  const idx = priority.indexOf(tokenId);
  if (idx >= 0) {
    priority.splice(idx, 1);
  } else {
    priority.push(tokenId);
  }
};

const isRecovery = (lv, tokenId) => {
  return !!form.value?.levelConfig?.[lv]?.recovery?.[tokenId];
};

const isFullRage = (lv, tokenId) => {
  return !!form.value?.levelConfig?.[lv]?.fullRage?.[tokenId];
};

const toggleRecovery = (lv, tokenId) => {
  if (!form.value?.levelConfig?.[lv]) return;
  if (!form.value.levelConfig[lv].recovery) form.value.levelConfig[lv].recovery = {};
  form.value.levelConfig[lv].recovery[tokenId] = !form.value.levelConfig[lv].recovery[tokenId];
};

const toggleFullRage = (lv, tokenId) => {
  if (!form.value?.levelConfig?.[lv]) return;
  if (!form.value.levelConfig[lv].fullRage) form.value.levelConfig[lv].fullRage = {};
  form.value.levelConfig[lv].fullRage[tokenId] = !form.value.levelConfig[lv].fullRage[tokenId];
};

// ====== 阵容槽位配置 ======
const teamSlotOptions = [
  { label: '不切换', value: 0 },
  { label: '阵容1', value: 1 },
  { label: '阵容2', value: 2 },
  { label: '阵容3', value: 3 },
  { label: '阵容4', value: 4 },
  { label: '阵容5', value: 5 },
  { label: '阵容6', value: 6 },
];

const getTeamSlot = (tokenId) => {
  return form.value?.teamSlots?.[tokenId] ?? 0;
};

const setTeamSlot = (tokenId, val) => {
  if (!form.value) return;
  if (!form.value.teamSlots) form.value.teamSlots = {};
  form.value.teamSlots[tokenId] = val || 0;
};

// ====== 成员管理（卡片操作） ======
const pillowCache = ref({});
const loadPillowCache = () => {
  try {
    const raw = JSON.parse(localStorage.getItem('nightmare-pillow-cache') || '{}');
    pillowCache.value = raw && typeof raw === 'object' ? raw : {};
  } catch { pillowCache.value = {}; }
};

/**
 * ✅ 读取枕头数量的统一入口，兼容新旧两种缓存格式：
 *   · v1（旧）：{ [tokenId]: 数字 }
 *   · v2（新，见 NightmareChallengeCard 迁移逻辑）：{ [tokenId]: { cnt, ts } }
 * 原实现直接 `Number(raw) - 1`，v2 格式下 `Number({cnt:5,ts:...})` 得到 NaN，
 * 而 `NaN != null` 为 true → 界面渲染出「🛏NaN」，用户据此判断能否参战时会被误导。
 *
 * @param {string} tokenId
 * @returns {number|null} 可用数量（已扣掉当前本次消耗），无法判定返回 null
 */
const getPillowCnt = (tokenId) => {
  const raw = pillowCache.value[tokenId];
  if (raw == null) return null;
  const cnt = (raw && typeof raw === 'object') ? raw.cnt : raw;
  const n = Number(cnt);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, n - 1);
};

// ✅ 卡片侧更新枕头缓存后会派发该事件，此处同步刷新，避免两边数据长期不一致
const onPillowCacheUpdated = () => { loadPillowCache(); };

// 检查成员是否在其他预设中
const isInOtherPreset = (tokenId) => {
  const editingId = editingPreset.value?.id;
  for (const p of presets.value) {
    if (p.id === editingId) continue;
    if (p.captainTokenId === tokenId) return true;
    if (p.memberTokenIds?.includes(tokenId)) return true;
  }
  return false;
};

const addMemberOptions = computed(() => {
  // 当前预设已使用的成员
  const currentUsedIds = new Set([
    ...(form.value?.memberTokenIds || []),
    ...(form.value?.captainTokenId ? [form.value.captainTokenId] : []),
  ]);

  // 其他预设已使用的成员（排除当前正在编辑的预设）
  const otherPresetUsedIds = new Set();
  const editingId = editingPreset.value?.id;
  for (const p of presets.value) {
    if (p.id === editingId) continue; // 跳过当前编辑的预设
    if (p.captainTokenId) otherPresetUsedIds.add(p.captainTokenId);
    for (const mid of (p.memberTokenIds || [])) otherPresetUsedIds.add(mid);
  }

  return (tokenStore.gameTokens || [])
    .filter(t => !currentUsedIds.has(t.id))
    .map(t => {
      // ✅ 复用统一解析函数，兼容 v1（数字）与 v2（{cnt,ts}）缓存格式，避免出现「🛏NaN」
      const realPillow = getPillowCnt(t.id);
      const pillowStr = realPillow != null ? ` 🛏${realPillow}` : '';
      const inOther = otherPresetUsedIds.has(t.id);
      const otherStr = inOther ? ' [已在其他预设]' : '';
      return { label: `${t.name}${pillowStr}${otherStr}`, value: t.id, disabled: false };
    });
});

const addMember = (tokenId) => {
  if (!tokenId || !form.value) return;
  if (!form.value.memberTokenIds) form.value.memberTokenIds = [];
  const totalMembers = (form.value.captainTokenId ? 1 : 0) + form.value.memberTokenIds.length;
  if (totalMembers >= 5) {
    message.warning('最多5名成员（含队长）');
    return;
  }
  // 第一个添加的成员自动成为队长
  if (!form.value.captainTokenId) {
    form.value.captainTokenId = tokenId;
  } else {
    form.value.memberTokenIds.push(tokenId);
  }
  reinitAllLevels();
};

const removeMember = (tokenId) => {
  if (!form.value) return;
  if (form.value.captainTokenId === tokenId) {
    // 队长移除后，第一个队员自动晋升为队长
    if (form.value.memberTokenIds && form.value.memberTokenIds.length > 0) {
      form.value.captainTokenId = form.value.memberTokenIds.shift();
    } else {
      form.value.captainTokenId = '';
    }
  } else {
    if (form.value.memberTokenIds) {
      form.value.memberTokenIds = form.value.memberTokenIds.filter(id => id !== tokenId);
    }
  }
  // 清理已移除成员的阵容槽位配置
  if (form.value.teamSlots && form.value.teamSlots[tokenId] !== undefined) {
    delete form.value.teamSlots[tokenId];
  }
  reinitAllLevels();
};

// 更换队长：将指定成员设为队长，原队长自动转为队员
// ✅ 只切换队长身份，不修改任何关卡配置（出战顺序/恢复/满怒均按角色绑定）
const setAsCaptain = (tokenId) => {
  if (!form.value || !tokenId || tokenId === form.value.captainTokenId) return;
  const oldCaptain = form.value.captainTokenId;
  const idx = (form.value.memberTokenIds || []).indexOf(tokenId);
  if (idx < 0) return;

  if (oldCaptain) {
    // 身份交换：原队员位置替换为原队长（保持其余成员相对顺序不变）
    form.value.memberTokenIds[idx] = oldCaptain;
    form.value.captainTokenId = tokenId;
  } else {
    // 旧数据无队长：直接晋升
    form.value.memberTokenIds.splice(idx, 1);
    form.value.captainTokenId = tokenId;
  }
  // 注意：不调用 reinitAllLevels()，避免覆盖用户已配置好的各关卡出战设置
  message.success(`已将「${getTokenName(tokenId)}」设为队长`);
};

// ====== 套用第1关 ======
const applyLv1ToAll = () => {
  const lv1 = form.value.levelConfig[1];
  if (!lv1) return;
  for (let lv = 2; lv <= 8; lv++) {
    form.value.levelConfig[lv] = JSON.parse(JSON.stringify(lv1));
  }
  message.success('已将第1关配置套用到所有关卡');
};

// ====== CRUD ======
const createNewPreset = () => {
  editingPreset.value = null;
  form.value = {
    id: 'nm_preset_' + Date.now(),
    name: '新预设',
    captainTokenId: '',
    memberTokenIds: [],
    teamSlots: {},
    levelConfig: {},
    waitLevel8: false,
    usePresetTeam: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  initAllLevels();
  showEditor.value = true;
};

const editPreset = (preset) => {
  editingPreset.value = preset;
  form.value = JSON.parse(JSON.stringify(preset));
  // 补全缺失字段
  if (!form.value.memberTokenIds) form.value.memberTokenIds = [];
  if (!form.value.teamSlots) form.value.teamSlots = {};
  if (form.value.waitLevel8 === undefined) form.value.waitLevel8 = false;
  if (form.value.usePresetTeam === undefined) form.value.usePresetTeam = true;
  // ✅ 必须兜底 levelConfig 本身：老版本 / 手工编辑 / 第三方导入的数据可能整体缺少该字段，
  //    下面 `form.value.levelConfig[lv]` 会直接抛
  //    "Cannot read properties of undefined (reading '1')"，编辑弹窗白屏且用户无法自救。
  if (!form.value.levelConfig || typeof form.value.levelConfig !== 'object') {
    form.value.levelConfig = {};
  }
  // ✅ 队员去重并剔除队长（导入/旧数据可能把队长重复写进成员列表，
  //    会导致模板 :key 重复、批量侧把队长重复计一次成员）
  if (form.value.captainTokenId) {
    form.value.memberTokenIds = [...new Set(form.value.memberTokenIds)]
      .filter((tid) => tid && tid !== form.value.captainTokenId);
  } else {
    form.value.memberTokenIds = [...new Set(form.value.memberTokenIds)].filter(Boolean);
  }
  const currentIds = [
    ...(form.value.memberTokenIds || []),
    ...(form.value.captainTokenId ? [form.value.captainTokenId] : []),
  ];
  // 补全缺失的关卡配置，并清理已移除成员的恢复/满怒
  for (let lv = 1; lv <= 8; lv++) {
    if (!form.value.levelConfig[lv]) {
      initLevelConfig(lv);
    } else {
      if (!form.value.levelConfig[lv].fullRage) form.value.levelConfig[lv].fullRage = {};
      if (!form.value.levelConfig[lv].recovery) form.value.levelConfig[lv].recovery = {};
      // 清理已移除成员的配置
      for (const key of Object.keys(form.value.levelConfig[lv].recovery)) {
        if (!currentIds.includes(key)) delete form.value.levelConfig[lv].recovery[key];
      }
      for (const key of Object.keys(form.value.levelConfig[lv].fullRage)) {
        if (!currentIds.includes(key)) delete form.value.levelConfig[lv].fullRage[key];
      }
    }
  }
  showEditor.value = true;
};

const savePreset = () => {
  if (!form.value.name?.trim()) { message.warning('请输入预设名称'); return; }
  if (!form.value.captainTokenId) { message.warning('请选择队长'); return; }
  form.value.updatedAt = Date.now();
  const idx = presets.value.findIndex((p) => p.id === form.value.id);
  if (idx !== -1) presets.value[idx] = { ...form.value };
  else presets.value.push({ ...form.value });
  savePresets();
  showEditor.value = false;
  message.success('预设已保存');
};

/**
 * ✅ 删除预设后清理外部引用。
 * 定时任务的 task.nightmarePresetIds 会保存预设 id，删除预设后不会自动清理，
 * 表现为：任务照常保存成功，到点执行时过滤出空数组，只打一条「选中的预设不存在，跳过」，
 * 而 UI 勾选框里已没有该预设，用户无法取消这个脏 id → 任务被静默跳过。
 */
const cleanupPresetRefs = (removedIds) => {
  if (!removedIds || removedIds.length === 0) return;
  const removed = new Set(removedIds);
  // 1) 清理跨标签页运行标记，避免残留 nightmare-running-* 最长 3 小时
  removed.forEach((id) => {
    try { localStorage.removeItem(`nightmare-running-${id}`); } catch (e) { /* ignore */ }
  });
  // 2) 清理定时任务里的预设 id 引用
  try {
    const raw = localStorage.getItem('scheduledTasks');
    if (!raw) return;
    const tasks = JSON.parse(raw);
    if (!Array.isArray(tasks)) return;
    let changed = false;
    tasks.forEach((task) => {
      if (task && Array.isArray(task.nightmarePresetIds)) {
        const kept = task.nightmarePresetIds.filter((pid) => !removed.has(pid));
        if (kept.length !== task.nightmarePresetIds.length) {
          task.nightmarePresetIds = kept;
          changed = true;
        }
      }
    });
    if (changed) {
      localStorage.setItem('scheduledTasks', JSON.stringify(tasks));
      // 通知已打开的批量日常页刷新其预设勾选列表（否则内存里仍是旧数组）
      try { window.dispatchEvent(new CustomEvent('nightmare-presets-changed')); } catch (e) { /* ignore */ }
    }
  } catch (e) {
    console.warn('[十殿预设] 清理定时任务预设引用失败:', e?.message || e);
  }
};

const deletePreset = (id) => {
  presets.value = presets.value.filter((p) => p.id !== id);
  savePresets();
  cleanupPresetRefs([id]);
  message.success('预设已删除');
};

const deleteAllPresets = () => {
  const count = presets.value.length;
  const removedIds = presets.value.map((p) => p.id).filter(Boolean);
  presets.value = [];
  savePresets();
  cleanupPresetRefs(removedIds);
  message.success(`已删除全部 ${count} 个预设`);
};

const executePreset = (preset) => {
  showPresetList.value = false;
  emit('execute', preset);
};

const executeAllPresets = () => {
  if (presets.value.length === 0) { message.warning('暂无预设可执行'); return; }
  // ✅ 按「队伍」开关过滤：该开关（✅队伍 / ❎队伍）是用户控制
  //    「此预设是否参与自动执行」的启用开关，关闭的预设不参与批量执行。
  const activePresets = presets.value.filter(p => p.usePresetTeam !== false);
  const skippedCount = presets.value.length - activePresets.length;
  if (activePresets.length === 0) { message.warning('所有预设队伍已关闭，无可执行的预设'); return; }
  showPresetList.value = false;
  if (skippedCount > 0) {
    message.info(`跳过 ${skippedCount} 个队伍关闭的预设，开始执行 ${activePresets.length} 个预设...`);
  } else {
    message.info(`开始按顺序执行 ${activePresets.length} 个预设...`);
  }
  emit('execute-all', [...activePresets]);
};

// ====== 卡点 + 队伍 独立开关 ======
const allWaitLevel8 = computed(() => presets.value.length > 0 && presets.value.every(p => p.waitLevel8));
const allPresetTeam = computed(() => presets.value.length > 0 && presets.value.every(p => p.usePresetTeam !== false));

const toggleAllWaitLevel8 = (val) => {
  presets.value.forEach(p => { p.waitLevel8 = val; });
  savePresets();
};

const toggleAllPresetTeam = (val) => {
  presets.value.forEach(p => { p.usePresetTeam = val; });
  savePresets();
};

// ====== 导入/导出 ======
const exportPresets = async () => {
  if (presets.value.length === 0) { message.warning('暂无预设可导出'); return; }
  const data = JSON.stringify(presets.value, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  // ✅ 使用通用下载函数：APK环境走 Capacitor Filesystem + Share 分享，Web/EXE 走 <a> 下载
  const ok = await downloadFile(blob, `nightmare-presets_${new Date().toISOString().slice(0, 10)}.json`);
  if (ok) {
    message.success(`已导出 ${presets.value.length} 个十殿预设`);
  } else {
    message.error('导出失败');
  }
};

const handleImportPresets = async ({ file }) => {
  try {
    const text = await file.file.text();
    const imported = JSON.parse(text);
    if (!Array.isArray(imported)) { message.error('文件格式无效：需要预设数组'); return; }
    const existingIds = new Set(presets.value.map((p) => p.id));
    let added = 0;
    imported.forEach((p) => {
      if (!p || typeof p !== 'object' || !p.id || !p.name) return;
      if (existingIds.has(p.id)) return; // 跳过与已有预设重复的
      // ✅ 重要：push 之后必须把 id 记入 existingIds。
      //    原实现只在初始化时构建集合，同一份 JSON 里若含两条相同 id（手工拼接/导出合并），
      //    会全部被 push，导致 presets 出现重复 id → 列表 :key 重复、
      //    editPreset 按 id findIndex 只命中第一条、deletePreset 一次删两条。
      // 补充缺失的卡点/队伍默认值
      if (p.waitLevel8 === undefined) p.waitLevel8 = false;
      if (p.usePresetTeam === undefined) p.usePresetTeam = true;
      if (!p.teamSlots) p.teamSlots = {};
      if (!p.levelConfig || typeof p.levelConfig !== 'object') p.levelConfig = {};
      if (!p.memberTokenIds) p.memberTokenIds = [];
      // 队员去重并剔除队长（避免队长重复出现在成员列表里）
      const memberIds = [...new Set(p.memberTokenIds)].filter(Boolean);
      p.memberTokenIds = p.captainTokenId
        ? memberIds.filter((tid) => tid !== p.captainTokenId)
        : memberIds;
      presets.value.push(p);
      existingIds.add(p.id);
      added++;
    });
    savePresets();
    message.success(`导入成功：新增 ${added} 个预设`);
  } catch (err) {
    message.error(`导入失败: ${err.message || err}`);
  }
};

// ====== 对外暴露 ======
const open = () => {
  loadPresets();
  loadPillowCache();
  showPresetList.value = true;
};

const close = () => {
  showPresetList.value = false;
  showEditor.value = false;
};

// ✅ 监听卡片侧的「枕头缓存已更新」事件，保持两边数据一致
//    （卡片会在 fetchBagPillow / decrementPillowCacheForTeam 后派发该事件）
onMounted(() => {
  window.addEventListener('nightmare-pillow-cache-updated', onPillowCacheUpdated);
  // 初始化时也读一次，避免首次打开列表时显示旧的/空数据
  loadPillowCache();
});
onBeforeUnmount(() => {
  window.removeEventListener('nightmare-pillow-cache-updated', onPillowCacheUpdated);
});

defineExpose({ open, close });
</script>

<style lang="scss" scoped>
.preset-list {
  .preset-toolbar {
    display: flex; gap: 8px; margin-bottom: 12px; align-items: center; flex-wrap: wrap;
  }
  .preset-item {
    display: flex; justify-content: space-between; align-items: center; padding: 10px;
    border: 1px solid var(--border-color); border-radius: 8px; margin-bottom: 8px;
    .preset-info {
      .preset-name { font-weight: bold; display: block; }
      .preset-meta { font-size: 12px; color: var(--text-tertiary); }
    }
    .preset-actions { display: flex; gap: 4px; align-items: center; }
  }
  .preset-empty { text-align: center; color: var(--text-tertiary); padding: 20px; }
}
.preset-editor {
  .editor-row {
    display: flex; align-items: center; gap: 8px; margin-bottom: 12px;
    .editor-label { font-weight: bold; white-space: nowrap; color: var(--text-primary); }
  }
  .member-cards {
    display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; align-items: center;
  }
  .member-card-item {
    display: flex; align-items: center; gap: 6px; padding: 6px 10px;
    border: 1px solid var(--border-color); border-radius: 8px; background: var(--bg-secondary);
    .member-card-info { display: flex; align-items: center; gap: 4px; }
    .member-card-badge { font-size: 16px; }
    .member-card-name { font-size: 12px; font-weight: bold; max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .member-card-slot {
      display: flex; align-items: center; gap: 4px;
      .slot-label { font-size: 11px; color: var(--text-tertiary); white-space: nowrap; }
    }
  }
  .levels-section {
    margin-bottom: 16px;
    .levels-header {
      display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;
      .levels-title { font-weight: bold; color: var(--text-primary); }
    }
  }
  .level-grid-table {
    display: grid; gap: 2px; align-items: center;
  }
  .grid-header-cell {
    padding: 4px 2px; text-align: center; font-size: 11px; font-weight: bold;
    color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    .grid-header-name { display: block; max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 0 auto; }
  }
  .grid-level-cell {
    padding: 4px 6px; display: flex; flex-direction: column; align-items: flex-end;
    .grid-level-name { font-size: 12px; font-weight: bold; color: var(--text-primary); }
    .grid-level-boss { font-size: 10px; color: var(--text-tertiary); }
  }
  .grid-cell {
    padding: 3px 2px;
    .grid-cell-btns { display: flex; flex-direction: column; gap: 2px; }
    .btn-active { font-weight: bold; }
  }
  .editor-actions { display: flex; gap: 8px; margin-top: 16px; }
}
// 绿色开关样式（工具栏 + 编辑器 + 列表）
:deep(.feature-switch) {
  --n-rail-color-active: #18a058 !important;
  --n-rail-color: #ccc !important;
  min-width: 64px;
  .n-switch__rail {
    min-width: 64px;
  }
}
:deep(.team-switch) {
  --n-rail-color-active: #18a058 !important;
  --n-rail-color: #ccc !important;
}
</style>
