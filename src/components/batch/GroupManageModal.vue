<template>
  <n-modal
    :show="show"
    preset="card"
    title="分组管理"
    style="width: 90%; max-width: 800px"
    display-directive="show"
    @update:show="$emit('update:show', $event)"
  >
    <div class="settings-content">
      <!-- 导入导出工具 -->
      <div style="display: flex; gap: 12px; margin-bottom: 16px; justify-content: flex-end">
        <n-button size="small" @click="exportGroups">导出分组</n-button>
        <n-button size="small" @click="triggerImportGroups">导入分组</n-button>
      </div>

      <!-- 导入分组文件输入 -->
      <input
        ref="importFileInput"
        type="file"
        accept=".json"
        style="display: none"
        @change="handleImportFile"
      />

      <!-- 创建新分组 -->
      <n-divider title-placement="left" style="margin: 0 0 16px 0">创建新分组</n-divider>
      <div style="margin-bottom: 24px">
        <div style="display: flex; gap: 12px; align-items: center; margin-bottom: 12px; flex-wrap: wrap;">
          <n-input
            v-model:value="newGroupName"
            placeholder="输入分组名称"
            style="width: 200px"
            size="small"
          />
          <div style="display: flex; gap: 8px; align-items: center">
            <span style="font-size: 12px">选择颜色:</span>
            <div style="display: flex; gap: 6px">
              <div
                v-for="color in groupColors"
                :key="color"
                :style="{
                  width: '24px',
                  height: '24px',
                  backgroundColor: color,
                  borderRadius: '4px',
                  border: newGroupColor === color ? '3px solid #000' : '2px solid #ddd',
                  cursor: 'pointer',
                  transition: 'transform 0.2s',
                }"
                @click="newGroupColor = color"
                @mouseover="$event.target.style.transform = 'scale(1.1)'"
                @mouseleave="$event.target.style.transform = 'scale(1)'"
              />
            </div>
          </div>
          <n-button type="primary" size="small" @click="createNewGroup">创建分组</n-button>
        </div>

        <!-- 选择包含的账号 -->
        <div style="background: #f9f9f9; padding: 12px; border-radius: 8px; border: 1px solid #eee;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <span style="font-size: 13px; font-weight: bold;">包含账号 ({{ newGroupSelectedTokens.length }})</span>
            <n-space size="small" align="center">
              <n-input
                v-model:value="groupTokenSearch"
                placeholder="搜索账号(支持多关键词)"
                size="tiny"
                clearable
                style="width: 160px"
              />
              <n-button size="tiny" @click="selectAllNewGroup">全选</n-button>
              <n-button size="tiny" @click="deselectAllNewGroup">全不选</n-button>
            </n-space>
          </div>
          <div style="max-height: 150px; overflow-y: auto;">
            <n-checkbox-group v-model:value="newGroupSelectedTokens">
              <n-grid :cols="3" :x-gap="12" :y-gap="8">
                <n-grid-item v-for="token in visibleGroupTokens" :key="token.id">
                  <n-checkbox :value="token.id">{{ token.name }}</n-checkbox>
                </n-grid-item>
              </n-grid>
            </n-checkbox-group>
            <div v-if="hasMoreGroupTokens" style="text-align: center; margin-top: 8px;">
              <n-button size="tiny" text type="primary" @click="loadMoreGroupTokens">
                显示更多（剩余 {{ filteredGroupTokens.length - visibleGroupTokens.length }} 个）
              </n-button>
            </div>
          </div>
        </div>
      </div>

      <!-- 分组列表 -->
      <n-divider title-placement="left" style="margin: 0 0 16px 0">
        已有分组 ({{ tokenGroups.length }})
      </n-divider>

      <!-- 批量删除工具栏 -->
      <div
        v-if="tokenGroups.length > 0"
        style="display: flex; gap: 12px; align-items: center; margin-bottom: 12px; padding: 8px; background: #fafafa; border-radius: 6px;"
      >
        <n-checkbox
          :checked="batchDeleteSelectedGroupIds.length === tokenGroups.length && tokenGroups.length > 0"
          :indeterminate="batchDeleteSelectedGroupIds.length > 0 && batchDeleteSelectedGroupIds.length < tokenGroups.length"
          @update:checked="toggleSelectAllGroups"
        >
          全选
        </n-checkbox>
        <n-button
          size="small"
          type="error"
          :disabled="batchDeleteSelectedGroupIds.length === 0"
          @click="batchDeleteGroups"
        >
          删除选中 ({{ batchDeleteSelectedGroupIds.length }})
        </n-button>
      </div>

      <div v-if="tokenGroups.length === 0" style="text-align: center; color: #999; padding: 24px;">
        暂无分组，请先创建
      </div>

      <div
        v-for="group in tokenGroups"
        :key="group.id"
        style="margin-bottom: 16px; padding: 12px; border: 1px solid #e8e8e8; border-radius: 8px;"
      >
        <!-- 编辑状态 -->
        <div v-if="editingGroupId === group.id" style="display: flex; gap: 8px; align-items: center; margin-bottom: 8px;">
          <n-input v-model:value="editingGroupName" size="small" placeholder="分组名称" style="width: 200px" />
          <n-button size="small" type="primary" @click="saveEditGroup" style="width: 60px">保存</n-button>
          <n-button size="small" @click="cancelEditGroup" style="width: 60px">取消</n-button>
        </div>
        <!-- 显示模式 -->
        <div v-else>
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
            <n-checkbox
              :checked="batchDeleteSelectedGroupIds.includes(group.id)"
              @update:checked="(checked) => toggleBatchDeleteGroupSelection(group.id, checked)"
            />
            <div
              :style="{
                width: '16px',
                height: '16px',
                backgroundColor: group.color,
                borderRadius: '3px',
              }"
            />
            <span style="font-weight: 500; font-size: 14px">{{ group.name }}</span>
            <n-tag size="small" type="info">
              {{ groupTokenIdsMap.get(group.id)?.length || 0 }} 个账号
            </n-tag>
            <n-space size="small" style="margin-left: auto">
              <n-button size="tiny" @click="startEditGroup(group.id)">编辑</n-button>
              <n-button size="tiny" type="error" @click="deleteGroup(group.id)">删除</n-button>
            </n-space>
          </div>
          <div style="display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 8px;">
            <div
              v-for="tokenId in (groupTokenIdsMap.get(group.id) || [])"
              :key="tokenId"
              style="
                padding: 2px 8px;
                background: white;
                border: 1px solid #ddd;
                border-radius: 4px;
                font-size: 12px;
                display: flex;
                align-items: center;
                gap: 4px;
              "
            >
              {{ tokenNameMap.get(tokenId) || tokenId }}
              <n-button size="tiny" type="error" text @click="removeTokenFromSelectedGroup(group.id, tokenId)">
                ×
              </n-button>
            </div>
          </div>
          <!-- 添加token到分组 -->
          <div style="margin-bottom: 8px">
            <n-select
              placeholder="添加账号到分组"
              size="small"
              filterable
              :options="groupAvailableTokenOptionsMap.get(group.id) || []"
              @update:value="(tokenId) => { if (tokenId) addTokenToSelectedGroup(group.id, tokenId); }"
            />
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <n-button @click="$emit('update:show', false)">关闭</n-button>
    </template>
  </n-modal>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { useTokenStore } from '@/stores/tokenStore';

/**
 * 分组管理弹窗（从 BatchDailyTasks.vue 抽离）
 *
 * 抽离原因：该弹窗原本内联在 29k 行的批量日常页里，`showGroupManageModal`
 * 被主组件的 render 函数直接引用，任何开关都会触发整个页面重渲染（实测 2.75ms，
 * 而弹窗自身仅 0.27~0.54ms，占比 6.9 倍）。抽出为独立组件后，开关只重渲染本组件。
 *
 * 状态归属：本组件内部状态（新建分组表单、编辑态、批量删除选中、搜索词、分页）
 * 全部内聚，不污染父组件；只通过 props 接收共享数据（分组列表 / 账号索引）。
 */
const props = defineProps({
  show: { type: Boolean, default: false },
  /** 分组列表（来自 tokenStore.tokenGroups） */
  tokenGroups: { type: Array, default: () => [] },
  /** groupId -> 有效账号 id 数组 */
  groupTokenIdsMap: { type: Map, default: () => new Map() },
  /** groupId -> 可添加账号的 select options */
  groupAvailableTokenOptionsMap: { type: Map, default: () => new Map() },
  /** tokenId -> 账号名称 */
  tokenNameMap: { type: Map, default: () => new Map() },
  /** 全量账号列表（用于新建分组时选择账号） */
  allTokens: { type: Array, default: () => [] },
});

const emit = defineEmits(['update:show']);

const message = useMessage();
const tokenStore = useTokenStore();

const groupColors = [
  '#1677ff',
  '#52c41a',
  '#faad14',
  '#f5222d',
  '#722ed1',
  '#13c2c2',
  '#eb2f96',
  '#fa8c16',
];

// ===== 新建分组表单 =====
const newGroupName = ref('');
const newGroupColor = ref('#1677ff');
const newGroupSelectedTokens = ref([]);

// ===== 编辑态 =====
const editingGroupId = ref(null);
const editingGroupName = ref('');
const editingGroupColor = ref('');

// ===== 批量删除 =====
const batchDeleteSelectedGroupIds = ref([]);

// ===== 账号搜索 + 分页 =====
const groupTokenSearch = ref('');
const groupTokenSearchDebounced = ref('');
let _groupTokenSearchTimer = null;
const groupTokenDisplayLimit = ref(30);

watch(groupTokenSearch, (val) => {
  if (_groupTokenSearchTimer) clearTimeout(_groupTokenSearchTimer);
  _groupTokenSearchTimer = setTimeout(() => {
    groupTokenSearchDebounced.value = val;
  }, 250);
});
watch(groupTokenSearchDebounced, () => {
  groupTokenDisplayLimit.value = 30;
});

const filteredGroupTokens = computed(() => {
  const keyword = groupTokenSearchDebounced.value.trim();
  const all = props.allTokens || [];
  if (!keyword) return all;
  // 支持多关键词（空格 / 逗号分隔），任一关键词命中即算匹配
  const keywords = keyword
    .split(/[,，\s]+/)
    .filter((k) => k.length > 0)
    .map((k) => k.toLowerCase());
  if (keywords.length === 0) return all;
  return all.filter((token) => {
    const name = token.name?.toLowerCase() || '';
    const server = token.server?.toLowerCase() || '';
    const id = token.id?.toLowerCase() || '';
    // ✅ 用子串匹配（includes）：原实现要求「整串完全相等」或「按分隔符拆段后某段完全相等」，
    //    导致搜索「账号1」搜不到「测试账号1号」这类明显该命中的账号，用户感知为「搜索失效」。
    //    与主页面账号搜索（sortedTokens）保持一致，同样支持 name / server / id 三个字段。
    return keywords.some(
      (kw) => name.includes(kw) || server.includes(kw) || id.includes(kw),
    );
  });
});

const visibleGroupTokens = computed(() =>
  filteredGroupTokens.value.slice(0, groupTokenDisplayLimit.value),
);
const hasMoreGroupTokens = computed(
  () => filteredGroupTokens.value.length > groupTokenDisplayLimit.value,
);
const loadMoreGroupTokens = () => {
  groupTokenDisplayLimit.value += 30;
};

// ===== 打开弹窗时重置选中 =====
watch(
  () => props.show,
  (val) => {
    if (val) batchDeleteSelectedGroupIds.value = [];
  },
);

// ===== 新建分组 =====
const createNewGroup = () => {
  if (!newGroupName.value.trim()) {
    message.warning('请输入分组名称');
    return;
  }
  const newGroup = tokenStore.createTokenGroup(newGroupName.value.trim(), newGroupColor.value);
  if (newGroupSelectedTokens.value.length > 0) {
    newGroupSelectedTokens.value.forEach((tokenId) => {
      tokenStore.addTokenToGroup(newGroup.id, tokenId);
    });
  }
  message.success('分组创建成功');
  newGroupName.value = '';
  newGroupColor.value = '#1677ff';
  newGroupSelectedTokens.value = [];
};

const selectAllNewGroup = () => {
  newGroupSelectedTokens.value = filteredGroupTokens.value.map((t) => t.id);
};
const deselectAllNewGroup = () => {
  newGroupSelectedTokens.value = [];
};

// ===== 编辑分组 =====
const startEditGroup = (groupId) => {
  const group = props.tokenGroups.find((g) => g.id === groupId);
  if (group) {
    editingGroupId.value = groupId;
    editingGroupName.value = group.name;
    editingGroupColor.value = group.color;
  }
};
const saveEditGroup = () => {
  if (!editingGroupId.value) return;
  if (!editingGroupName.value.trim()) {
    message.warning('请输入分组名称');
    return;
  }
  tokenStore.updateTokenGroup(editingGroupId.value, {
    name: editingGroupName.value.trim(),
    color: editingGroupColor.value,
  });
  message.success('分组已更新');
  editingGroupId.value = null;
  editingGroupName.value = '';
  editingGroupColor.value = '';
};
const cancelEditGroup = () => {
  editingGroupId.value = null;
  editingGroupName.value = '';
  editingGroupColor.value = '';
};

// ===== 删除分组 =====
const deleteGroup = (groupId) => {
  if (confirm('确定要删除这个分组吗？分组中的token不会被删除。')) {
    tokenStore.deleteTokenGroup(groupId);
    const idx = batchDeleteSelectedGroupIds.value.indexOf(groupId);
    if (idx !== -1) batchDeleteSelectedGroupIds.value.splice(idx, 1);
  }
};

const toggleBatchDeleteGroupSelection = (groupId, checked) => {
  if (checked) {
    if (!batchDeleteSelectedGroupIds.value.includes(groupId)) {
      batchDeleteSelectedGroupIds.value.push(groupId);
    }
  } else {
    const idx = batchDeleteSelectedGroupIds.value.indexOf(groupId);
    if (idx !== -1) batchDeleteSelectedGroupIds.value.splice(idx, 1);
  }
};

const toggleSelectAllGroups = (checked) => {
  batchDeleteSelectedGroupIds.value = checked
    ? props.tokenGroups.map((g) => g.id)
    : [];
};

const batchDeleteGroups = () => {
  if (batchDeleteSelectedGroupIds.value.length === 0) return;
  const count = batchDeleteSelectedGroupIds.value.length;
  batchDeleteSelectedGroupIds.value.forEach((groupId) => {
    tokenStore.deleteTokenGroup(groupId);
  });
  batchDeleteSelectedGroupIds.value = [];
  message.success(`已删除 ${count} 个分组`);
};

// ===== 账号增删 =====
const addTokenToSelectedGroup = (groupId, tokenId) => {
  tokenStore.addTokenToGroup(groupId, tokenId);
  message.success('已将token添加到分组');
};
const removeTokenFromSelectedGroup = (groupId, tokenId) => {
  tokenStore.removeTokenFromGroup(groupId, tokenId);
  message.success('已将token从分组移除');
};

// ===== 导入导出 =====
const importFileInput = ref(null);

const exportGroups = async () => {
  const result = await tokenStore.exportTokenGroups();
  if (result) message.success('分组导出成功');
  else message.error('分组导出失败');
};

const triggerImportGroups = () => {
  if (importFileInput.value) importFileInput.value.click();
};

const handleImportFile = (event) => {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const jsonData = e.target.result;
      if (jsonData) {
        const success = tokenStore.importTokenGroups(jsonData.toString());
        if (success) message.success('分组导入成功');
      }
    } catch (error) {
      message.error(`导入失败: ${error.message}`);
      console.error('分组导入失败:', error);
    } finally {
      if (importFileInput.value) importFileInput.value.value = '';
    }
  };
  reader.readAsText(file);
};
</script>
