/**
 * 设置状态组合式模块:模块级单例,负责用户设置的校验、更新与本地持久化
 * 校验口径:dailyGoal 向下取整后钳制到 [1,2000];defaultRhythm 必须在节奏注册表内;soundEnabled 必须为布尔
 */
import { computed, reactive, toRaw } from 'vue'
import { RHYTHM_REGISTRY, STORAGE_KEYS } from '@/types'
import type { RhythmMode, Settings, SettingsApi } from '@/types'
import { loadStorage, saveStorage } from '@/utils/storage'

/** 每日目标次数的合法下限 */
const DAILY_GOAL_MIN = 1

/** 每日目标次数的合法上限 */
const DAILY_GOAL_MAX = 2000

/** 默认设置:首次启动与重置共用,任何消费处必须展开拷贝,禁止直接改写本常量 */
const DEFAULT_SETTINGS: Settings = {
  dailyGoal: 50,
  defaultRhythm: 'standard',
  soundEnabled: true,
}

/**
 * 判断值是否为节奏注册表中的合法模式标识
 * 供设置与记录状态模块共用,避免两处校验口径分叉
 * 使用自有属性检查,防止原型链键(如 toString)误判为合法
 */
export function isRhythmMode(value: unknown): value is RhythmMode {
  return (
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(RHYTHM_REGISTRY, value)
  )
}

/**
 * 校验每日目标次数
 * 先向下取整以匹配「次数」的整数语义(与训练引擎计划次数口径一致),再钳制区间 [1,2000]
 * 非有限数值视为无效返回 null,交由调用方忽略该项
 */
function sanitizeDailyGoal(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }
  const floored = Math.floor(value)
  if (floored <= 0) {
    return DAILY_GOAL_MIN
  }
  if (floored > DAILY_GOAL_MAX) {
    return DAILY_GOAL_MAX
  }
  return floored
}

/**
 * 将补丁校验后浅合并进基准设置,返回全新普通对象
 * 无效字段被整体忽略,不会写入结果
 */
function mergeSettings(base: Settings, patch: Partial<Settings>): Settings {
  const next: Settings = { ...base }
  const goal = sanitizeDailyGoal(patch.dailyGoal)
  if (goal !== null) {
    next.dailyGoal = goal
  }
  if (isRhythmMode(patch.defaultRhythm)) {
    next.defaultRhythm = patch.defaultRhythm
  }
  if (typeof patch.soundEnabled === 'boolean') {
    next.soundEnabled = patch.soundEnabled
  }
  return next
}

/**
 * 归一化本地存储中的设置:整体非法回退默认值,字段级非法按字段忽略
 * 保证单例状态在任何存储内容下都是结构完整的 Settings
 */
function normalizeSettings(raw: unknown): Settings {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_SETTINGS }
  }
  return mergeSettings(DEFAULT_SETTINGS, raw as Partial<Settings>)
}

/** 模块级单例状态:任意组件调用 useSettings 均共享同一份响应式数据 */
const state = reactive<Settings>(
  normalizeSettings(loadStorage(STORAGE_KEYS.settings, { ...DEFAULT_SETTINGS })),
)

/** 只读设置视图:每次求值生成全新普通对象,外部无法借引用绕过校验直接改状态 */
const settings = computed<Settings>(() => ({ ...state }))

/**
 * 将当前设置序列化写回本地存储
 * 通过 toRaw 取原始对象后再展开,避免把响应式代理直接交给序列化
 */
function persistSettings(): void {
  saveStorage(STORAGE_KEYS.settings, { ...toRaw(state) })
}

/**
 * 浅合并更新设置并立即持久化
 * 约束:仅接受合法字段,非法项按模块头注释口径钳制或忽略
 */
function updateSettings(patch: Partial<Settings>): void {
  const next = mergeSettings(toRaw(state), patch)
  Object.assign(state, next)
  persistSettings()
}

/**
 * 恢复默认设置并立即持久化
 */
function resetSettings(): void {
  Object.assign(state, DEFAULT_SETTINGS)
  persistSettings()
}

/** 对外句柄:模块级唯一实例,避免每次调用重复构建 */
const api: SettingsApi = {
  settings,
  updateSettings,
  resetSettings,
}

/**
 * 设置状态入口(模块级单例)
 * 任意组件多次调用共享同一份状态;settings 为只读视图,写入仅能通过 updateSettings 与 resetSettings
 */
export function useSettings(): SettingsApi {
  return api
}
