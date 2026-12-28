/**
 * 训练记录状态组合式模块:模块级单例,负责按日本地归档、统计口径与持久化
 * 记录数组始终保持按日期键升序;所有日期口径基于本地时区
 */
import { computed, reactive, ref, toRaw } from 'vue'
import type { ComputedRef } from 'vue'
import { STORAGE_KEYS } from '@/types'
import type { DailyPoint, DailyRecord, RecordsApi, SessionSummary } from '@/types'
import { isRhythmMode, useSettings } from '@/composables/useSettings'
import { addDays, recentDateKeys, toDateKey } from '@/utils/date'
import { loadStorage, saveStorage } from '@/utils/storage'

/** 本地日期键格式(YYYY-MM-DD):仅约束形状,日历真实性由归一化流程二次校验 */
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * 读取有限非负数值,非法时回退指定安全值
 */
function toFiniteCount(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value
  }
  return fallback
}

/**
 * 比较两个日期键的先后,升序排序与插入定位共用
 */
function compareDateKeys(a: string, b: string): number {
  if (a < b) {
    return -1
  }
  if (a > b) {
    return 1
  }
  return 0
}

/**
 * 归一化单条存储记录:日期键非法(形状不符或日历上不存在)返回 null,数值与节奏字段非法回退安全值
 * 日期真实性以本地零点解析后再回转校验,拦截 "2026-02-30" 这类会被 Date 静默进位的非法键
 */
function normalizeRecord(raw: unknown): DailyRecord | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const source = raw as Record<string, unknown>
  if (typeof source.date !== 'string' || !DATE_KEY_PATTERN.test(source.date)) {
    return null
  }
  const parsedDate = new Date(`${source.date}T00:00:00`)
  if (Number.isNaN(parsedDate.getTime()) || toDateKey(parsedDate) !== source.date) {
    return null
  }
  return {
    date: source.date,
    count: toFiniteCount(source.count, 0),
    durationMs: toFiniteCount(source.durationMs, 0),
    sessions: toFiniteCount(source.sessions, 0),
    lastRhythm: isRhythmMode(source.lastRhythm) ? source.lastRhythm : 'standard',
  }
}

/**
 * 归一化存储中的记录数组:过滤非法项、按日期键升序、同日重复按累加口径合并
 * 保证单例状态在任何存储内容下都满足契约的结构与有序约束
 */
function normalizeRecords(raw: unknown): DailyRecord[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const valid = raw
    .map(normalizeRecord)
    .filter((item): item is DailyRecord => item !== null)
    .sort((a, b) => compareDateKeys(a.date, b.date))
  const merged: DailyRecord[] = []
  for (const item of valid) {
    const previous = merged[merged.length - 1]
    if (previous !== undefined && previous.date === item.date) {
      previous.count += item.count
      previous.durationMs += item.durationMs
      previous.sessions += item.sessions
      previous.lastRhythm = item.lastRhythm
    } else {
      merged.push(item)
    }
  }
  return merged
}

/** 模块级单例状态:按日期键升序的记录数组,任意组件调用 useRecords 均共享同一份数据 */
const state = reactive<DailyRecord[]>(
  normalizeRecords(loadStorage<DailyRecord[]>(STORAGE_KEYS.records, [])),
)

/** 设置单例:图表达标判定依赖其中的每日目标 */
const settingsApi = useSettings()

/** 全部记录只读视图:每次变更生成全新数组与记录副本,外部无法借引用改写持久化数据 */
const records = computed<DailyRecord[]>(() => state.map((item) => ({ ...item })))

/**
 * 分钟级时钟信号:存放当前日期键,每 60 秒刷新一次
 * 「今日」口径相关的计算属性在 getter 内以 void 读取本值,仅为注册响应式依赖,使跨午夜后口径自动失效
 * 模块级定时器与单例状态同生命周期,应用存续期间常驻,因此无需清理
 */
const clockTick = ref(toDateKey(new Date()))

setInterval(() => {
  clockTick.value = toDateKey(new Date())
}, 60 * 1000)

/** 今日记录只读副本(无则 null):日期键在每次求值时实时计算,时钟信号保证跨午夜后口径自动失效 */
const todayRecord = computed<DailyRecord | null>(() => {
  void clockTick.value
  const todayKey = toDateKey(new Date())
  const found = state.find((item) => item.date === todayKey)
  return found === undefined ? null : { ...found }
})

/** 今日累计完成次数 */
const todayCount = computed<number>(() => todayRecord.value?.count ?? 0)

/**
 * 连续打卡天数:今天有记录从今天起算,否则昨天有记录从昨天起算,再无则归零
 * 今天未练不视作断签,与契约注释口径一致;时钟信号保证跨午夜后口径自动失效
 */
const streakDays = computed<number>(() => {
  void clockTick.value
  const doneDates = new Set(state.map((item) => item.date))
  const today = new Date()
  const hasToday = doneDates.has(toDateKey(today))
  const hasYesterday = doneDates.has(toDateKey(addDays(today, -1)))
  if (!hasToday && !hasYesterday) {
    return 0
  }
  let cursor = hasToday ? today : addDays(today, -1)
  let streak = 0
  while (doneDates.has(toDateKey(cursor))) {
    streak += 1
    cursor = addDays(cursor, -1)
  }
  return streak
})

/** 全部历史累计完成次数 */
const totalAllTime = computed<number>(() =>
  state.reduce((sum, item) => sum + item.count, 0),
)

/**
 * 单日最佳记录:次数并列时取日期更近者(数组升序遍历,>= 使并列取后出现者)
 */
const bestDay = computed<DailyRecord | null>(() => {
  let best: DailyRecord | null = null
  for (const item of state) {
    if (best === null || item.count >= best.count) {
      best = item
    }
  }
  return best === null ? null : { ...best }
})

/**
 * 将当前记录序列化写回本地存储
 * 通过 toRaw 取原始数组并逐条展开,避免把响应式代理直接交给序列化
 */
function persistRecords(): void {
  saveStorage(STORAGE_KEYS.records, toRaw(state).map((item) => ({ ...item })))
}

/**
 * 按日期键升序将新记录插入原位,保持数组有序
 */
function insertRecord(record: DailyRecord): void {
  const index = state.findIndex((item) => compareDateKeys(item.date, record.date) > 0)
  if (index === -1) {
    state.push(record)
  } else {
    state.splice(index, 0, record)
  }
}

/**
 * 合并一次会话到当日记录并持久化
 * 同日累加次数、净时长与会话数并覆盖最近节奏;新日期插入后仍保持升序
 * 会话不重复提交由调用方保证,本方法不做幂等去重
 */
function addSession(summary: SessionSummary): void {
  const existing = state.find((item) => item.date === summary.date)
  if (existing === undefined) {
    insertRecord({
      date: summary.date,
      count: summary.count,
      durationMs: summary.durationMs,
      sessions: 1,
      lastRhythm: summary.rhythm,
    })
  } else {
    existing.count += summary.count
    existing.durationMs += summary.durationMs
    existing.sessions += 1
    existing.lastRhythm = summary.rhythm
  }
  persistRecords()
}

/**
 * 清空全部记录并持久化
 */
function clearAllRecords(): void {
  state.splice(0, state.length)
  persistRecords()
}

/**
 * 最近 N 天图表数据点工厂:返回真正的响应式计算引用
 * 缺失日补零,序列以今天收尾,isGoalMet 依据设置单例中的当前每日目标判定
 * days 在工厂调用时固化,修改天数需重新调用工厂获取新的计算引用
 */
function recentPoints(days: number): ComputedRef<DailyPoint[]> {
  return computed<DailyPoint[]>(() => {
    void clockTick.value
    const goal = settingsApi.settings.value.dailyGoal
    const todayKey = toDateKey(new Date())
    const byDate = new Map(state.map((item): [string, DailyRecord] => [item.date, item]))
    return recentDateKeys(days).map((key) => {
      const record = byDate.get(key)
      const count = record === undefined ? 0 : record.count
      return {
        date: key,
        count,
        isToday: key === todayKey,
        isGoalMet: count >= goal,
      }
    })
  })
}

/** 对外句柄:模块级唯一实例,避免每次调用重复构建 */
const api: RecordsApi = {
  records,
  todayRecord,
  todayCount,
  streakDays,
  totalAllTime,
  bestDay,
  recentPoints,
  addSession,
  clearAllRecords,
}

/**
 * 训练记录状态入口(模块级单例)
 * 多次调用共享同一份记录;全部只读视图均为副本,写入仅能通过 addSession 与 clearAllRecords
 */
export function useRecords(): RecordsApi {
  return api
}
