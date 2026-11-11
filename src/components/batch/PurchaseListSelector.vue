<template>
  <n-modal
    :show="show"
    @update:show="(v) => emit('update:show', v)"
    preset="card"
    :bordered="false"
    :closable="true"
    class="ps-modal"
    style="width: min(96vw, 1000px); max-height: calc(100vh - 24px); overflow-y: auto;"
    content-style="padding: 0;"
  >
    <template #header>
      <div class="ps-header">日常黑市采购</div>
    </template>

    <div class="ps-body">
      <!-- 采购说明 + 采购策略 -->
      <div class="ps-desc-row">
        <strong class="ps-label">采购说明</strong>
        <n-select
          v-model:value="strategy"
          class="ps-strategy"
          size="small"
          :options="strategyOptions"
        />
      </div>
      <div class="ps-tip">
        <span class="ps-tip-icon">i</span>
        <span>通过关卡4000即可通过此表同步到游戏内的一键采购清单，也可选择优先按照此表采购，都失败的话也会有采购一个青铜宝箱兜底。</span>
      </div>

      <!-- 快捷操作 -->
      <div class="ps-toolbar">
        <button class="ps-btn" type="button" @click="selectAll">全选</button>
        <button class="ps-btn" type="button" @click="clearAll">清空</button>
        <button
          class="ps-btn ps-btn-daily"
          :class="{ 'is-active': activePreset === 'daily' }"
          type="button"
          @click="applyPreset('daily')"
        >日常</button>
        <button
          class="ps-btn ps-btn-week"
          :class="{ 'is-active': activePreset === 'week' }"
          type="button"
          @click="applyPreset('week')"
        >消耗周</button>
        <button
          class="ps-btn ps-btn-goldfish"
          :class="{ 'is-active': activePreset === 'goldfish' }"
          type="button"
          @click="applyPreset('goldfish')"
        >金鱼周</button>
        <span class="ps-count">已选 {{ selectedIds.length }} / {{ items.length }}</span>
      </div>

      <!-- 采购次数 -->
      <div class="ps-cnt-row">
        <span class="ps-cnt-label">采购次数</span>
        <button class="ps-step" type="button" @click="stepCnt(-1)">−</button>
        <span class="ps-cnt-value">{{ cnt }}</span>
        <button class="ps-step" type="button" @click="stepCnt(1)">+</button>
      </div>

      <!-- 商品清单 -->
      <div class="ps-grid">
        <div
          v-for="item in items"
          :key="item.itemId"
          class="ps-item"
          :class="{ 'is-checked': selectedIds.includes(item.itemId) }"
          @click="toggleItem(item.itemId)"
        >
          <div class="ps-item-top">
            <span class="ps-checkbox" :class="{ 'is-on': selectedIds.includes(item.itemId) }">✓</span>
            <span class="ps-item-name">{{ item.name }}</span>
          </div>
          <div class="ps-item-bottom" @click.stop>
            <span class="ps-expect">期望</span>
            <button
              class="ps-step"
              type="button"
              :disabled="!selectedIds.includes(item.itemId)"
              @click="stepDiscount(item.itemId, -1)"
            >−</button>
            <input
              class="ps-discount-input"
              type="number"
              min="1"
              max="10"
              step="0.5"
              :value="discounts[item.itemId]"
              :disabled="!selectedIds.includes(item.itemId)"
              @change="(e) => onDiscountInput(item.itemId, e.target.value)"
            />
            <button
              class="ps-step"
              type="button"
              :disabled="!selectedIds.includes(item.itemId)"
              @click="stepDiscount(item.itemId, 1)"
            >+</button>
            <span class="ps-unit">折</span>
          </div>
        </div>
      </div>

      <!-- 同步到游戏 -->
      <div class="ps-sync-row">
        <button
          class="ps-sync-btn"
          type="button"
          :disabled="syncing || accountCount === 0"
          @click="handleSync"
        >{{ syncing ? '同步中…' : '同步到所有账号游戏内的采购清单' }}</button>
      </div>
    </div>

    <template #footer>
      <div class="ps-actions">
        <button class="ps-btn ps-cancel" type="button" @click="close">取消</button>
        <button class="ps-save-btn" type="button" @click="handleSave">保存配置</button>
      </div>
    </template>
  </n-modal>
</template>

<script setup>
import { ref, watch } from "vue";
import { NModal, NSelect } from "naive-ui";

const props = defineProps({
  show: { type: Boolean, default: false },
  items: { type: Array, default: () => [] },
  initialConfig: { type: Object, default: () => ({}) },
  accountCount: { type: Number, default: 0 },
  syncing: { type: Boolean, default: false },
});

const emit = defineEmits(["update:show", "save", "sync"]);

// 四种采购策略：前两种为「优先 + 回落」，后两种只走单一方式
const strategyOptions = [
  { label: "游戏内采购清单优先", value: "gameListFirst" },
  { label: "此清单优先", value: "thisListFirst" },
  { label: "仅使用游戏内采购清单", value: "gameListOnly" },
  { label: "仅使用此清单", value: "thisListOnly" },
];
const STRATEGY_VALUES = strategyOptions.map((o) => o.value);
const DEFAULT_STRATEGY = "gameListFirst";

// 快捷预设：日常/消耗周/金鱼周均按各自默认设置截图
const PRESETS = {
  daily: [
    { itemId: 2002, discount: 5 }, // 青铜宝箱
    { itemId: 2003, discount: 6 }, // 黄金宝箱
    { itemId: 2004, discount: 6 }, // 铂金宝箱
    { itemId: 1012, discount: 6 }, // 黄金鱼竿
  ],
  // 消耗周：3 个宝箱 10 折 + 黄金鱼竿 8 折，共 4 件
  week: [
    { itemId: 2002, discount: 10 }, // 青铜宝箱
    { itemId: 2003, discount: 10 }, // 黄金宝箱
    { itemId: 2004, discount: 10 }, // 铂金宝箱
    { itemId: 1012, discount: 8 },  // 黄金鱼竿
  ],
  // 金鱼周：按默认设置截图，8 件全部 10 折
  goldfish: [
    { itemId: 2002, discount: 10 }, // 青铜宝箱
    { itemId: 2003, discount: 10 }, // 黄金宝箱
    { itemId: 2004, discount: 10 }, // 铂金宝箱
    { itemId: 1001, discount: 10 }, // 招募令
    { itemId: 1011, discount: 10 }, // 普通鱼竿
    { itemId: 1012, discount: 10 }, // 黄金鱼竿
    { itemId: 1022, discount: 10 }, // 白玉
    { itemId: 1023, discount: 10 }, // 彩玉
  ],
};

// 默认采购次数：日常 2 次、消耗周 3 次、金鱼周 15 次
const DEFAULT_PURCHASE_CNT = 2;
const PRESET_CNT = {
  daily: DEFAULT_PURCHASE_CNT, // 2
  week: 3,
  goldfish: 15,
};

const strategy = ref(DEFAULT_STRATEGY);
const selectedIds = ref([]);
const discounts = ref({});
const cnt = ref(DEFAULT_PURCHASE_CNT);
const activePreset = ref("");

const clampDiscount = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.max(1, Math.min(10, Math.round(n * 10) / 10));
};

watch(
  () => props.show,
  (visible) => {
    if (!visible) return;
    const config = props.initialConfig || {};
    strategy.value = STRATEGY_VALUES.includes(config.strategy) ? config.strategy : DEFAULT_STRATEGY;
    const nextDiscounts = {};
    props.items.forEach((item) => {
      nextDiscounts[item.itemId] = clampDiscount(config.discounts?.[item.itemId] ?? 10);
    });
    cnt.value = Math.max(1, Math.min(15, Number(config.cnt) || DEFAULT_PURCHASE_CNT));
    discounts.value = nextDiscounts;
    // 从未配置过清单的账号：默认套用「日常」预设，与默认设置截图一致
    if (config.applyDailyPreset) {
      applyPreset("daily");
    } else {
      selectedIds.value = [...(config.list || [])];
      activePreset.value = "";
    }
  },
  { immediate: true },
);

const toggleItem = (itemId) => {
  const index = selectedIds.value.indexOf(itemId);
  if (index >= 0) selectedIds.value.splice(index, 1);
  else selectedIds.value.push(itemId);
  activePreset.value = "";
};

const selectAll = () => {
  selectedIds.value = props.items.map((item) => item.itemId);
  activePreset.value = "";
};

const clearAll = () => {
  selectedIds.value = [];
  activePreset.value = "";
};

// 用函数声明，保证 watch 的 immediate 回调里也能安全调用
function applyPreset(key) {
  const preset = PRESETS[key] || [];
  selectedIds.value = preset.map((p) => p.itemId);
  // 预设自带完整默认值：未勾选商品一律回到 10 折，避免带上上一次的手动折扣
  const nextDiscounts = {};
  props.items.forEach((item) => {
    nextDiscounts[item.itemId] = 10;
  });
  preset.forEach((p) => {
    nextDiscounts[p.itemId] = p.discount;
  });
  discounts.value = nextDiscounts;
  if (PRESET_CNT[key] != null) cnt.value = PRESET_CNT[key];
  activePreset.value = key;
}

const stepCnt = (delta) => {
  cnt.value = Math.max(1, Math.min(15, Number(cnt.value || DEFAULT_PURCHASE_CNT) + delta));
};

const stepDiscount = (itemId, delta) => {
  discounts.value = {
    ...discounts.value,
    [itemId]: clampDiscount(Number(discounts.value[itemId] ?? 10) + delta),
  };
  activePreset.value = "";
};

const onDiscountInput = (itemId, value) => {
  discounts.value = { ...discounts.value, [itemId]: clampDiscount(value) };
  activePreset.value = "";
};

const buildConfig = () => {
  const normalized = {};
  props.items.forEach((item) => {
    normalized[item.itemId] = clampDiscount(discounts.value[item.itemId]);
  });
  return {
    strategy: strategy.value,
    list: [...selectedIds.value],
    discounts: normalized,
    cnt: cnt.value,
  };
};

const close = () => emit("update:show", false);
const handleSave = () => emit("save", buildConfig());
const handleSync = () => emit("sync", buildConfig());
</script>

<style>
.ps-modal .n-card__content {
  padding: 0;
}
.ps-header {
  font-size: 20px;
  font-weight: 600;
  color: #1f2937;
}
.ps-body {
  padding: 4px 20px 16px;
  max-height: min(68vh, 640px);
  overflow-y: auto;
}
.ps-desc-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.ps-label {
  font-size: 15px;
  color: #1f2937;
  white-space: nowrap;
}
.ps-strategy {
  width: 210px;
  flex-shrink: 0;
  margin-left: auto;
}
.ps-strategy .n-base-selection {
  --n-border: 1px solid #18a058;
  border: 1px solid #18a058;
  border-radius: 6px;
}
.ps-tip {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  background: #eaf3ff;
  border-radius: 8px;
  padding: 14px 16px;
  color: #3c4a5c;
  font-size: 15px;
  line-height: 1.7;
  margin-bottom: 16px;
}
.ps-tip-icon {
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #2f88ff;
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  line-height: 22px;
  text-align: center;
  margin-top: 2px;
}
.ps-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.ps-btn {
  background: #fff;
  border: 1px solid #d9dee6;
  border-radius: 6px;
  padding: 5px 14px;
  font-size: 14px;
  color: #333;
  cursor: pointer;
}
.ps-btn:hover {
  border-color: #18a058;
  color: #18a058;
}
.ps-btn-daily {
  border-color: #18a058;
  color: #18a058;
}
.ps-btn-daily.is-active {
  background: #e8f7ee;
  font-weight: 600;
}
.ps-btn-week {
  border-color: #f0a020;
  color: #f0a020;
}
.ps-btn-week.is-active {
  background: #fff4e3;
  font-weight: 600;
}
.ps-btn-goldfish {
  border-color: #4c7cf3;
  color: #4c7cf3;
}
.ps-btn-goldfish:hover {
  border-color: #4c7cf3;
  color: #4c7cf3;
}
.ps-btn-goldfish.is-active {
  background: #eaf0ff;
  font-weight: 600;
}
.ps-count {
  font-size: 14px;
  color: #6b7280;
  white-space: nowrap;
}
.ps-cnt-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
  border: 1px solid #e5e9f0;
  border-radius: 8px;
  padding: 10px 14px;
  width: fit-content;
  min-width: 210px;
}
.ps-cnt-label {
  font-size: 15px;
  color: #333;
  margin-right: auto;
}
.ps-cnt-value {
  min-width: 26px;
  text-align: center;
  font-size: 15px;
  color: #333;
}
.ps-step {
  width: 26px;
  height: 26px;
  border: 1px solid #d9dee6;
  background: #fff;
  border-radius: 5px;
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
  color: #4b5563;
  padding: 0;
}
.ps-step:hover:not(:disabled) {
  border-color: #18a058;
  color: #18a058;
}
.ps-step:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.ps-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.ps-item {
  border: 1px solid #e2e6ed;
  border-radius: 10px;
  background: #fafbfc;
  padding: 12px;
  cursor: pointer;
  user-select: none;
  transition: border-color 0.15s, background 0.15s;
}
.ps-item.is-checked {
  border-color: #4c7cf3;
  background: #f3f7ff;
}
.ps-item-top {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.ps-checkbox {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  border: 1px solid #c8cdd6;
  border-radius: 5px;
  background: #fff;
  color: transparent;
  font-size: 14px;
  line-height: 18px;
  text-align: center;
}
.ps-checkbox.is-on {
  background: #18a058;
  border-color: #18a058;
  color: #fff;
}
.ps-item-name {
  font-size: 15px;
  color: #333;
  font-weight: 500;
}
.ps-item-bottom {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.ps-expect {
  font-size: 14px;
  color: #6b7280;
  margin-right: 2px;
}
.ps-discount-input {
  width: 40px;
  height: 26px;
  text-align: center;
  border: 1px solid #d9dee6;
  border-radius: 5px;
  font-size: 14px;
  color: #333;
  background: #fff;
  -moz-appearance: textfield;
}
.ps-discount-input::-webkit-outer-spin-button,
.ps-discount-input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.ps-discount-input:disabled {
  background: #f3f4f6;
}
.ps-unit {
  font-size: 14px;
  color: #6b7280;
}
.ps-sync-row {
  margin-top: 18px;
}
.ps-sync-btn {
  background: #18a058;
  border: 1px solid #18a058;
  color: #fff;
  border-radius: 6px;
  padding: 10px 16px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.ps-sync-btn:hover:not(:disabled) {
  background: #129247;
}
.ps-sync-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.ps-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}
.ps-cancel {
  padding: 8px 20px;
}
.ps-save-btn {
  background: #18a058;
  border: 1px solid #18a058;
  color: #fff;
  border-radius: 6px;
  padding: 8px 22px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.ps-save-btn:hover {
  background: #129247;
}
/* ==================== 自适应紧凑布局：全部商品一页可见 ==================== */
/* 移除商品区内部滚动，改为整个弹窗卡片随视口滚动，footer 与同步按钮不会被"藏"住 */
.ps-modal {
  max-height: calc(100vh - 24px);
  overflow-y: auto;
}
.ps-modal .n-card__content {
  padding: 0;
}
.ps-body {
  padding: 6px 16px 10px;
  max-height: none;
  overflow-y: visible;
}
.ps-header {
  font-size: 17px;
}
.ps-desc-row {
  gap: 8px;
  margin-bottom: 8px;
}
.ps-label {
  font-size: 14px;
}
.ps-strategy {
  width: 200px;
}
.ps-tip {
  gap: 8px;
  padding: 8px 10px;
  font-size: 13px;
  line-height: 1.5;
  margin-bottom: 8px;
}
.ps-tip-icon {
  flex-basis: 18px;
  width: 18px;
  height: 18px;
  line-height: 18px;
  font-size: 12px;
  margin-top: 1px;
}
.ps-toolbar {
  gap: 6px;
  margin-bottom: 8px;
}
.ps-btn {
  padding: 4px 10px;
  font-size: 13px;
}
.ps-count {
  font-size: 13px;
}
.ps-cnt-row {
  gap: 6px;
  margin-bottom: 10px;
  padding: 6px 10px;
  min-width: 190px;
}
.ps-cnt-label,
.ps-cnt-value {
  font-size: 13px;
}
.ps-step {
  width: 22px;
  height: 22px;
  font-size: 13px;
}
/* 宽屏按可用宽度自动增减列数（1000px 时约 5~6 列，16 个商品只需 3~4 行） */
.ps-grid {
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
}
.ps-item {
  padding: 8px 10px;
  border-radius: 8px;
}
.ps-item-top {
  gap: 6px;
  margin-bottom: 8px;
}
.ps-checkbox {
  flex-basis: 18px;
  width: 18px;
  height: 18px;
  line-height: 16px;
  font-size: 12px;
}
.ps-item-name {
  font-size: 13px;
}
.ps-item-bottom {
  gap: 4px;
}
.ps-expect,
.ps-unit {
  font-size: 12px;
}
.ps-discount-input {
  width: 34px;
  height: 22px;
  font-size: 13px;
}
.ps-sync-row {
  margin-top: 10px;
}
.ps-sync-btn {
  padding: 8px 14px;
  font-size: 13px;
}
.ps-actions {
  gap: 8px;
}
.ps-cancel {
  padding: 6px 16px;
}
.ps-save-btn {
  padding: 6px 18px;
  font-size: 13px;
}

/* 手机端：固定 3 列、隐藏"期望"二字、压缩卡片，16 项 6 行即可全部显示 */
@media (max-width: 720px) {
  .ps-body {
    padding: 6px 10px 8px;
  }
  .ps-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  .ps-item {
    padding: 6px 6px 7px;
  }
  .ps-item-top {
    gap: 4px;
    margin-bottom: 6px;
  }
  .ps-checkbox {
    flex-basis: 16px;
    width: 16px;
    height: 16px;
    line-height: 14px;
    font-size: 11px;
    border-radius: 4px;
  }
  .ps-item-name {
    font-size: 12px;
  }
  .ps-expect {
    display: none;
  }
  .ps-item-bottom {
    gap: 3px;
  }
  .ps-step {
    width: 19px;
    height: 20px;
    font-size: 12px;
  }
  .ps-discount-input {
    width: 28px;
    height: 20px;
    font-size: 12px;
  }
  .ps-unit {
    font-size: 11px;
  }
  .ps-strategy {
    width: 180px;
  }
  .ps-tip {
    font-size: 12px;
    padding: 7px 9px;
  }
}
/* 极窄屏退化为 2 列，避免卡片挤压 */
@media (max-width: 370px) {
  .ps-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .ps-expect {
    display: inline;
  }
  .ps-desc-row {
    flex-wrap: wrap;
  }
  .ps-strategy {
    width: 100%;
  }
}
/* 矮屏（手机横屏 / 小窗）进一步收紧纵向间距 */
@media (max-height: 760px) {
  .ps-body {
    padding-top: 2px;
    padding-bottom: 6px;
  }
  .ps-tip {
    padding: 6px 9px;
    line-height: 1.4;
  }
  .ps-grid {
    gap: 6px;
  }
  .ps-item {
    padding: 5px 6px;
  }
  .ps-item-top {
    margin-bottom: 4px;
  }
  .ps-sync-row {
    margin-top: 8px;
  }
}
</style>
