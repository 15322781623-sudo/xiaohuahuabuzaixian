/**
 * 任务模块按需加载注册器。
 *
 * 背景：批量日常页原先在 <script setup> 顶层一次性 `createTasksXxx(createTaskDeps())`
 * 创建全部 12 个任务模块（约 1.3MB 源码），无论本次会不会用到，都会随首屏一起下载并执行。
 * 现改为：模块只有在其某个任务函数**第一次被调用**时才动态 import 并创建。
 *
 * 关键设计：为了让主页面里原有的
 *   const { claimHangUpRewards, ... } = tasksHangUp;
 *   const taskFunctionMap = { ...tasksHangUp, ... };
 * 这两种写法（解构 / 整模块展开）都能继续工作，这里返回一个 Proxy：
 *   - get(name)          -> 返回「惰性任务函数」，调用时才加载模块并转发（含原 wrapTaskFunctions 的用时日志）
 *   - ownKeys/getOwnPropertyDescriptor -> 返回注册表中该模块的全部函数名，使展开与取属性都能枚举到
 * 因此主页面除创建方式外，其余写法一律不变。
 */
import { TASK_MODULE_KEYS } from "./taskModuleRegistry.js";

/** 模块名 -> 动态 import 工厂（必须静态书写，打包器才能生成独立 chunk） */
const MODULE_LOADERS = {
  hangUp: () => import("@/utils/batch/tasksHangUp.js"),
  bottle: () => import("@/utils/batch/tasksBottle.js"),
  tower: () => import("@/utils/batch/tasksTower.js"),
  film: () => import("@/utils/batch/tasksFilm.js"),
  saltField: () => import("@/utils/batch/tasksSaltField.js"),
  club: () => import("@/utils/batch/tasksClub.js"),
  xuanwu: () => import("@/utils/batch/tasksXuanwu.js"),
  item: () => import("@/utils/batch/tasksItem.js"),
  dungeon: () => import("@/utils/batch/tasksDungeon.js"),
  arena: () => import("@/utils/batch/tasksArena.js"),
  store: () => import("@/utils/batch/tasksStore.js"),
  legacy: () => import("@/utils/batch/tasksLegacy.js"),
};

/** 模块名 -> 导出的工厂函数名 */
const FACTORY_NAMES = {
  hangUp: "createTasksHangUp",
  bottle: "createTasksBottle",
  tower: "createTasksTower",
  film: "createTasksFilm",
  saltField: "createTasksSaltField",
  club: "createTasksClub",
  xuanwu: "createTasksXuanwu",
  item: "createTasksItem",
  dungeon: "createTasksDungeon",
  arena: "createTasksArena",
  store: "createTasksStore",
  legacy: "createTasksLegacy",
};

/**
 * 创建惰性任务模块集合
 * @param {Object} opts
 * @param {Function} opts.createTaskDeps - 创建任务依赖（主页面状态），仅在模块首次加载时调用
 * @param {Function} opts.wrapTaskFunctions - 用时日志包装（与原实现一致）
 * @returns {Object} { modules: { [moduleName]: Proxy } }
 */
export const createLazyTaskRegistry = ({ createTaskDeps, wrapTaskFunctions }) => {
  const loaded = new Map(); // moduleName -> 已创建（并包装过）的任务对象
  const pending = new Map(); // moduleName -> 正在加载的 Promise（并发去重）

  const loadModule = async (moduleName) => {
    if (loaded.has(moduleName)) return loaded.get(moduleName);
    if (pending.has(moduleName)) return pending.get(moduleName);
    const p = (async () => {
      const mod = await MODULE_LOADERS[moduleName]();
      const create = mod[FACTORY_NAMES[moduleName]];
      if (typeof create !== "function") {
        throw new Error(`任务模块 ${moduleName} 缺少工厂函数 ${FACTORY_NAMES[moduleName]}`);
      }
      const instance = wrapTaskFunctions(create(createTaskDeps()));
      loaded.set(moduleName, instance);
      pending.delete(moduleName);
      return instance;
    })();
    pending.set(moduleName, p);
    return p;
  };

  /** 惰性任务函数：首次调用才加载模块，随后转发真实函数 */
  const lazyFn = (moduleName, fnName) => {
    const fn = async (...args) => {
      const instance = await loadModule(moduleName);
      const real = instance?.[fnName];
      if (typeof real !== "function") {
        throw new Error(`任务函数不存在: ${moduleName}.${fnName}`);
      }
      return real(...args);
    };
    Object.defineProperty(fn, "name", { value: fnName, configurable: true });
    return fn;
  };

  const buildModule = (moduleName) => {
    const keys = TASK_MODULE_KEYS[moduleName] || [];
    const cache = new Map();
    const ensure = (fnName) => {
      if (!cache.has(fnName)) cache.set(fnName, lazyFn(moduleName, fnName));
      return cache.get(fnName);
    };
    return new Proxy({}, {
      has: (t, key) => typeof key === "string" && keys.includes(key),
      ownKeys: () => keys.slice(),
      getOwnPropertyDescriptor: (t, key) => {
        if (typeof key !== "string" || !keys.includes(key)) return undefined;
        // 展开（{...mod}）与 Object.keys 都需要 enumerable + 可读取的值
        return { configurable: true, enumerable: true, get: () => ensure(key) };
      },
      get: (t, key) => {
        if (typeof key !== "string") return undefined;
        if (!keys.includes(key)) return undefined;
        return ensure(key);
      },
    });
  };

  const modules = {};
  for (const name of Object.keys(MODULE_LOADERS)) modules[name] = buildModule(name);

  return { modules, loadModule };
};