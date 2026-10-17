/**
 * 商店多选购买的「配置」对象（v-model 直接绑定）。
 *
 * 从 tasksStore.js / tasksFilm.js 抽出：主页面与页签组件在打开配置弹窗时就要读写这些
 * ref，而任务模块本体已改为按需懒加载；若继续从 tasksXxx.js 静态引入，会把整个任务
 * 模块拉进首屏。原模块从本文件导入后再 re-export，保持单一数据源。
 */
import { ref } from "vue";
import { FILM_SHOP_GOODS } from "./taskItems.js";

/** 盐晶商店多选购买配置 */
export const saltCrystalShopConfig = ref([
  { id: 201, name: "四圣蓝玉", count: 0, limit: 60, cost: 10 },
  { id: 202, name: "四圣红玉", count: 5, limit: 50, cost: 10 },
  { id: 203, name: "成长脆饼", count: 0, limit: 60, cost: 10 },
  { id: 204, name: "幻彩灵果", count: 0, limit: 60, cost: 10 },
  { id: 205, name: "斑点蛋", count: 5, limit: 5, cost: 1 },
]);

/** 逐鹿商店购买配置 */
export const apexShopConfig = ref([
  { id: 1, name: "饼干", count: 0, limit: 25, cost: 20, itemType: "currency", itemId: 16002 },
  { id: 2, name: "幻彩灵果", count: 0, limit: 75, cost: 20, itemType: "currency", itemId: 16002 },
  { id: 3, name: "四圣转换镜", count: 0, limit: 1, cost: 1500, itemType: "currency", itemId: 16002 },
]);

/** 盐锭商店多选购买配置 */
export const saltIngotShopConfig = ref([
  { id: 1, name: "皮肤币", count: 0, limit: 5, cost: 2 },
  { id: 2, name: "军团币", count: 0, limit: 1, cost: 100 },
  { id: 3, name: "进阶石", count: 0, limit: 1, cost: 100 },
  { id: 4, name: "精铁", count: 0, limit: 1, cost: 100 },
  { id: 5, name: "白玉", count: 0, limit: 1, cost: 100 },
  { id: 6, name: "四圣宝珠碎片", count: 1, limit: 1, cost: 40 },
]);

/** 胶卷商店商品勾选配置（手动执行弹窗直接绑定本 ref，带单价供弹窗显示 / 计算预计消耗） */
export const filmShopConfig = ref(
  FILM_SHOP_GOODS.map((g) => ({
    seq: g.seq,
    name: g.name,
    limit: g.limit,
    cost: g.cost,
    count: 0,
  })),
);