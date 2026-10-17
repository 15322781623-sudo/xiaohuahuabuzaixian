/**
 * 批量日常页「批量功能」按钮区的上下文 key（Symbol，避免与其它 provide 冲突）。
 *
 * 背景：12 个功能页签的上百个按钮原先直接写在 BatchDailyTasks.vue 模板里，
 * 导致单文件体积过大、首屏加载慢。现已按页签原样搬迁到
 * src/components/batch/manualTabs/ 下的独立组件，并用 defineAsyncComponent 异步加载
 * （配合 n-tab-pane 默认懒渲染，点开该页签才下载对应 chunk）。
 *
 * 按钮模板依赖主页面的大量状态（isRunning、selectedTokens…）与动作
 *（executeManualTaskWithRecord、openXxxModal…），搬迁后无法直接访问，
 * 故由主页面 provide 本上下文、各页签组件 inject 后解构为局部变量使用，
 * 使模板内表达式与迁移前保持完全一致（无需任何改写）。
 *
 * 单独抽出本文件可避免「主页面 ↔ 页签组件」循环依赖。
 */
export const MANUAL_TASK_CTX = Symbol("MANUAL_TASK_CTX");
