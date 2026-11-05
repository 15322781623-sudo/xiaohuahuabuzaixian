<script setup>
import { computed } from 'vue';
import { InformationCircleOutline } from '@vicons/ionicons5';
import { LINEUP_RULES } from '@/utils/HeroList.js';

const props = defineProps({
  modelValue: { type: Object, required: true },
});
const emit = defineEmits(['update:modelValue']);

const form = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
});
const set = (key, val) => emit('update:modelValue', { ...props.modelValue, [key]: val });

// 挑战奖励优先走「分阶段保底」固定流程：先硬打高分真人（畏首畏尾不参与），
// 累计真人失败达上限（无通行证10次→4、有通行证15次→9）后改挑最弱守军最多3次，最后空投补足。
// 因此畏首畏尾/强度阈值/行为管理/屡战屡败在 rewardFirst 下不再生效，UI 置灰提示。
// form 是 computed，脚本里必须取 .value；漏掉会恒为 false，导致 rewardFirst 下的置灰与提示全部失效
const isRewardFirst = computed(() => form.value.strategy === 'rewardFirst');

const strategyOptions = [
  { label: '清空区域优先', value: 'clearArea' },
  { label: '挑战奖励优先（硬打·分阶段保底）', value: 'rewardFirst' },
  { label: '仅空投（挑战虚拟对手）', value: 'airdropOnly' },
];
const targetFilterOptions = [
  { label: '无限制', value: 'none' },
  { label: '仅挑战统帅/骁将', value: 'commanderGeneral' },
  { label: '仅挑战困难/炼狱', value: 'hardHell' },
  { label: '仅挑战统帅/骁将/困难/炼狱', value: 'both' },
];
// 清空区域优先按难度筛选守军：守军难度由胜场(wins)决定 → 0~2普通、3困难、4炼狱、5已击倒
const difficultyFilterOptions = [
  { label: '无限制（默认）', value: 'none' },
  { label: '仅普通难度', value: 'normal' },
  { label: '仅困难难度', value: 'hard' },
  { label: '仅炼狱难度', value: 'hell' },
];
const formationOptions = [
  { label: '盐场蟠桃预设', value: 'peach' },
  { label: '竞技场阵容', value: 'arena' },
  { label: '不切换（使用当前阵容）', value: 'current' },
];
const behaviorOptions = [
  { label: '打不动就收手，收尾空投补足', value: 'airdrop' },
  { label: '打不动就停手（不空投）', value: 'pause' },
  { label: '挑战次数全部打真人', value: 'useAll' },
];
// 行为管理说明：随「策略 + 畏首畏尾 + 当前行为」联动展示
const behaviorHint = computed(() => {
  const { strategy, behavior, cowardEnabled } = form.value;
  // 空投不占用挑战次数（10/15次），仅成功后计入成功击败次数，每日上限 3 次
  if (strategy === 'rewardFirst') return '挑战奖励优先：前 7 次（通行证 12 次）按积分硬打真人，累计失败到上限后剩余 3 次改打全营最弱守军，仍打不过收尾用最多 3 次空投补足（空投不占挑战次数）';
  if (strategy === 'airdropOnly') return '仅空投（挑战虚拟对手）：每日最多 3 次，不占用真人挑战次数，本项不生效';
  const cowardOn = cowardEnabled !== false;
  if (behavior === 'airdrop') {
    return cowardOn
      ? '空投不占挑战次数：畏首畏尾范围内无合适真人时，按「挑战奖励优先」式保底（轮流硬打→挑最弱），仍打不过则收手，收尾用最多 3 次空投补足击败数'
      : '营内无可挑战真人、或最弱守军连败到上限仍打不过时收手，收尾用最多 3 次空投补足击败数后领奖';
  }
  if (behavior === 'pause') {
    return '出现无失败余地或营内无可挑战真人时停手，不使用空投，直接领奖收场';
  }
  return '不设失败保护：挑战次数全部用于真人守军。击败达标（3/3）即跳过执行；只有未达标的账号才继续打，累计失败 7 次（通行证 12 次）后剩余 3 次改打全营最弱守军；次数用尽仍未达标，收尾才用最多 3 次空投补足（空投不占挑战次数）';
});
// 「清空区域优先」时可指定优先清空的区域（上/中/下），否则按剩余最少自动
const regionFirstOptions = [
  { label: '自动（按剩余最少）', value: 'auto' },
  { label: '优先清空上区', value: 'top' },
  { label: '优先清空中区', value: 'middle' },
  { label: '优先清空下区', value: 'bottom' },
];
</script>

<template>
  <div class="camp-challenge-config">
    <div class="camp-cols">
      <n-form-item label="挑战策略">
        <n-select
          :value="form.strategy"
          :options="strategyOptions"
          size="small"
          @update:value="set('strategy', $event)"
        />
      </n-form-item>
      <n-form-item label="目标筛选">
        <n-select
          :value="form.targetFilter"
          :options="targetFilterOptions"
          size="small"
          :disabled="form.strategy !== 'rewardFirst'"
          @update:value="set('targetFilter', $event)"
        />
        <span v-if="isRewardFirst" class="camp-hint">
          仅作为优先挑战范围：范围内无人可打时自动放开限制，继续按奖励积分硬打剩余真人，不会提前空投
        </span>
      </n-form-item>
    </div>

    <n-form-item v-if="form.strategy === 'clearArea'" label="优先清空区域">
      <div class="camp-region-row">
        <n-select
          :value="form.regionFirst ?? 'auto'"
          :options="regionFirstOptions"
          size="small"
          @update:value="set('regionFirst', $event)"
        />
        <span class="camp-hint">
          选中后先集中打完所选区域（上/中/下）守卫；该区清空后再自动清空剩余区域
        </span>
      </div>
    </n-form-item>

    <n-form-item v-if="form.strategy === 'clearArea'" label="难度筛选">
      <div class="camp-region-row">
        <n-select
          :value="form.difficultyFilter ?? 'none'"
          :options="difficultyFilterOptions"
          size="small"
          @update:value="set('difficultyFilter', $event)"
        />
        <span class="camp-hint">
          清空区域优先时按难度筛选守军：仅挑战所选难度的守卫；无限制则本区所有难度一起清空
        </span>
      </div>
    </n-form-item>

    <n-form-item label="排除对手">
      <n-checkbox-group
        :value="form.excludeLineups"
        class="camp-exclude-group"
        @update:value="set('excludeLineups', $event)"
      >
        <n-checkbox
          v-for="r in LINEUP_RULES"
          :key="r.name"
          :value="r.name"
          :label="r.name"
          size="small"
        />
      </n-checkbox-group>
    </n-form-item>

    <n-form-item label="畏首畏尾">
      <div class="camp-coward-wrap">
        <n-switch
          :value="form.cowardEnabled !== false"
          size="small"
          :disabled="isRewardFirst"
          @update:value="set('cowardEnabled', $event)"
        />
        <span class="camp-hint">
          {{
            isRewardFirst
              ? '挑战奖励优先已内置硬打流程（先强攻高分真人，累计失败到上限转最弱守军≤3次，再空投补足），此项不参与'
              : form.cowardEnabled !== false
                ? '已开启：遇到强力对手会跳过后再选；若全营真人守军都过强：行为=空投时会转为「挑战奖励优先」式保底（先轮流硬打剩余真人，最后保留次数空投补足，不提前空投），行为=暂停/用完则先试打最弱守军再按行为收尾'
                : '已关闭：不因对手过强而退缩（下方倍数不生效）'
          }}
        </span>
      </div>
    </n-form-item>

    <n-form-item label=" ">
      <div class="camp-ratio-row">
        <span class="camp-ratio-label">对手战力是自己</span>
        <n-input-number
          :value="form.powerRatio"
          :min="0.8"
          :max="5.0"
          :step="0.1"
          size="small"
          style="width: 110px"
          :disabled="isRewardFirst || form.cowardEnabled === false"
          @update:value="set('powerRatio', $event)"
        />
        <span class="camp-ratio-label">倍时退缩</span>
      </div>
      <div class="camp-ratio-row">
        <span class="camp-ratio-label">对手总红淬炼是自己</span>
        <n-input-number
          :value="form.quenchRatio"
          :min="0.8"
          :max="5.0"
          :step="0.1"
          size="small"
          style="width: 110px"
          :disabled="isRewardFirst || form.cowardEnabled === false"
          @update:value="set('quenchRatio', $event)"
        />
        <span class="camp-ratio-label">倍时退缩</span>
      </div>
    </n-form-item>

    <div class="camp-cols">
      <n-form-item label="出战阵容">
        <n-select
          :value="form.formation"
          :options="formationOptions"
          size="small"
          @update:value="set('formation', $event)"
        />
      </n-form-item>
      <n-form-item>
        <template #label>
          行为管理
          <n-tooltip trigger="hover">
            <template #trigger>
              <n-icon
                size="15"
                :depth="3"
                style="cursor: help; vertical-align: -2px; margin-left: 4px"
              >
                <InformationCircleOutline />
              </n-icon>
            </template>
            <div style="max-width: 280px; line-height: 1.5">
              {{ behaviorHint }}
            </div>
          </n-tooltip>
        </template>
        <n-select
          :value="form.behavior"
          :options="behaviorOptions"
          size="small"
          :disabled="isRewardFirst"
          @update:value="set('behavior', $event)"
        />
      </n-form-item>
    </div>

    <n-form-item label="屡战屡败">
      <div class="camp-coward-wrap">
        <n-input-number
          :value="form.maxConsecutiveFail"
          :min="1"
          :max="10"
          :step="1"
          size="small"
          style="width: 110px"
          :disabled="isRewardFirst"
          @update:value="set('maxConsecutiveFail', $event)"
        />
        <span class="camp-hint">
          {{
            isRewardFirst
              ? '挑战奖励优先不按单守军连败换人，改为「真人累计失败」计数（10次上限→4、15次→9）后整体转保底'
              : '同一对手允许连续挑战失败次数（1~10）'
          }}
        </span>
      </div>
    </n-form-item>
  </div>
</template>

<style scoped>
.camp-challenge-config {
  width: 100%;
}
.camp-cols {
  display: flex;
  gap: 12px;
}
.camp-cols > :deep(.n-form-item) {
  flex: 1 1 0;
  min-width: 0;
}
.camp-challenge-config :deep(.n-form-item) {
  margin-bottom: 12px;
}
.camp-challenge-config :deep(.n-form-item-label) {
  min-width: 78px;
}
.camp-exclude-group {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 14px;
}
.camp-coward-wrap,
.camp-region-row,
.camp-ratio-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.camp-region-row {
  width: 100%;
  flex-wrap: wrap;
}
.camp-region-row :deep(.n-select) {
  width: 220px;
  max-width: 100%;
}
.camp-region-row .camp-hint {
  flex: 1 1 220px;
  min-width: 0;
}
.camp-hint {
  font-size: 12px;
  opacity: 0.7;
}
.camp-ratio-row {
  width: 100%;
  padding: 2px 0;
}
.camp-ratio-label {
  font-size: 13px;
  white-space: nowrap;
}

/* ==================== 手机端自适应 ==================== */
@media (max-width: 768px) {
  /* 双列排布改为单列，避免窄屏下被挤压 */
  .camp-cols {
    flex-direction: column;
    gap: 0;
  }
  /* 开关与其说明文字允许换行，说明独占一行，避免横向溢出 */
  .camp-coward-wrap {
    flex-wrap: wrap;
    align-items: flex-start;
  }
}

@media (max-width: 600px) {
  /* 左侧标签宽度收缩，给控件留更多空间 */
  .camp-challenge-config :deep(.n-form-item-label) {
    min-width: 64px;
  }
  .camp-challenge-config :deep(.n-form-item) {
    margin-bottom: 10px;
  }
  /* 输入框宽度收缩，防窄屏溢出 */
  .camp-challenge-config :deep(.n-input-number) {
    width: 100px !important;
  }
  /* 倍率行：长文本 + 输入框放不下时换行排布 */
  .camp-ratio-row {
    flex-wrap: wrap;
    row-gap: 4px;
  }
  .camp-ratio-label {
    font-size: 12px;
    line-height: 1.4;
    white-space: normal;
  }
  /* 优先清空区域：下拉与说明占满整行可换行 */
  .camp-region-row :deep(.n-select) {
    width: 100%;
    max-width: 240px;
  }
  .camp-region-row .camp-hint {
    flex-basis: 100%;
    margin-left: 0;
  }
  /* 畏首畏尾说明另起一行完整展示 */
  .camp-coward-wrap .camp-hint {
    flex-basis: 100%;
    margin-left: 0;
  }
  .camp-hint {
    font-size: 11px;
    line-height: 1.5;
  }
}
</style>
