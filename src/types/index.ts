/**
 * 全局类型契约与共享常量
 * 所有模块之间只允许通过本文件的类型与常量交互,禁止互相引用内部实现类型
 * 修改本文件必须同步核对:core 引擎、composables 状态层、views 视图层
 */
import type { ComputedRef } from 'vue'

/** 节奏模式标识 */
export type RhythmMode = 'quick' | 'standard' | 'deep'

/**
 * 节奏配置:一次完整训练循环 = 收缩相位 + 放松相位
 * 时长依据凯格尔训练常规方案设定
 */
export interface RhythmConfig {
  /** 模式标识 */
  mode: RhythmMode
  /** 显示名称(简体中文) */
  label: string
  /** 副标题描述 */
  description: string
  /** 单次收缩保持时长(毫秒) */
  contractMs: number
  /** 单次放松时长(毫秒) */
  relaxMs: number
}

/** 节奏模式注册表(唯一权威来源) */
export const RHYTHM_REGISTRY: Record<RhythmMode, RhythmConfig> = {
  quick: {
    mode: 'quick',
    label: '快速节奏',
    description: '短促收缩,锻炼快肌反应',
    contractMs: 1000,
    relaxMs: 1000,
  },
  standard: {
    mode: 'standard',
    label: '标准节奏',
    description: '均衡训练,适合日常打卡',
    contractMs: 3000,
    relaxMs: 3000,
  },
  deep: {
    mode: 'deep',
    label: '深度保持',
    description: '长时收缩,强化耐力控制',
    contractMs: 5000,
    relaxMs: 5000,
  },
}

/** 节奏模式键的有序清单(选择器遍历用) */
export const RHYTHM_ORDER: RhythmMode[] = ['quick', 'standard', 'deep']

/** 游戏会话运行阶段 */
export type GamePhase = 'idle' | 'countdown' | 'running' | 'paused' | 'finished'

/** 单次训练会话摘要(结算产物) */
export interface SessionSummary {
  /** 本次实际完成次数(进行中结束则只计完整循环) */
  count: number
  /** 本次训练净时长(毫秒,不含倒计时与暂停) */
  durationMs: number
  /** 本次使用的节奏模式 */
  rhythm: RhythmMode
  /** 结算时刻的本地日期键(YYYY-MM-DD) */
  date: string
}

/** 取消订阅函数 */
export type Unsubscribe = () => void

/**
 * 引擎每帧快照:渲染层与 HUD 的唯一数据来源
 * 视图层据此做边沿检测驱动音效与呼吸球
 */
export interface EngineSnapshot {
  phase: GamePhase
  /** 会话已进行的净时长(毫秒,不含暂停,含倒计时) */
  elapsedMs: number
  /** 本次计划总次数 */
  plannedCount: number
  /** 已完成循环次数 */
  completedCount: number
  /** 当前是否处于收缩相位 */
  isContracting: boolean
  /** 当前收缩相位进度 0-1(收缩相位外恒为 0) */
  contractProgress: number
  /** 当前放松相位进度 0-1(放松相位外恒为 0) */
  relaxProgress: number
  /** 倒计时剩余整秒数(仅 countdown 阶段有效,向上取整) */
  countdownRemain: number
}

/** 单个下落音符的绘制描述(长条音符,长度即收缩时长) */
export interface NoteView {
  /** 循环序号(0 起) */
  index: number
  /** 音符头到达判定线的会话时间戳(毫秒) */
  hitAtMs: number
  /** 长条长度对应的收缩时长(毫秒) */
  holdMs: number
}

/** 引擎工厂参数 */
export interface EngineOptions {
  /** 节奏配置 */
  rhythm: RhythmConfig
  /** 开始倒计时秒数 */
  countdownSeconds: number
}

/**
 * 节奏引擎:驱动一次训练会话的相位调度与计数
 * 纯时间驱动,由外部渲染循环调用 tick() 推进,自身不持有定时器
 */
export interface RhythmEngine {
  /** 开始会话:先倒计时后训练;仅在 idle/finished 阶段可调用 */
  start(plannedCount: number): void
  /** 暂停:冻结内部时钟(countdown/running 阶段有效) */
  pause(): void
  /** 恢复:重新锚定内部时钟(paused 阶段有效) */
  resume(): void
  /**
   * 终止会话:idle/finished 阶段返回 null
   * 其余阶段返回截至当前的结算并触发一次 onFinish
   */
  stop(): SessionSummary | null
  /** 推进并返回最新快照;任意阶段调用均安全,finished 后返回终态 */
  tick(): EngineSnapshot
  /** 音符序列(按 hitAtMs 升序,start 之前为空数组) */
  getNotes(): NoteView[]
  /** 会话结束回调:自然完成或主动停止各触发且仅触发一次 */
  onFinish(listener: (summary: SessionSummary) => void): Unsubscribe
}

/** 渲染帧输入 */
export interface RenderFrame {
  snapshot: EngineSnapshot
  /** 全部音符序列(engine.getNotes()) */
  notes: NoteView[]
}

/** Canvas 渲染器(无状态绘制,跨帧信息全部由 RenderFrame 携带) */
export interface CanvasRenderer {
  /** 依据容器客户端尺寸与 DPR 重设画布 */
  resize(): void
  /** 渲染一帧 */
  render(frame: RenderFrame): void
  /** 释放资源 */
  dispose(): void
}

/**
 * 节拍音效合成器:基于 Web Audio 合成,无音频资源依赖
 * 提示:unlock 必须在用户手势事件中调用一次,否则移动端无声
 */
export interface BeatAudio {
  /** 解锁音频上下文(幂等) */
  unlock(): Promise<void>
  /** 播放倒计时提示音,n 为剩余整秒数 */
  playCountdown(n: number): void
  /** 播放"开始收缩"提示音 */
  playContract(): void
  /** 播放"开始放松"提示音 */
  playRelease(): void
  /** 播放会话完成音 */
  playFinish(): void
  /** 音效总开关 */
  setEnabled(enabled: boolean): void
  /** 释放资源 */
  dispose(): void
}

/** 用户设置(持久化) */
export interface Settings {
  /** 每日目标次数 */
  dailyGoal: number
  /** 默认节奏模式 */
  defaultRhythm: RhythmMode
  /** 音效开关 */
  soundEnabled: boolean
}

/** 单日训练记录(按本地日期归档) */
export interface DailyRecord {
  /** 本地日期键(YYYY-MM-DD) */
  date: string
  /** 当日累计完成次数 */
  count: number
  /** 当日累计训练净时长(毫秒) */
  durationMs: number
  /** 当日会话数 */
  sessions: number
  /** 当日最近一次训练使用的节奏模式 */
  lastRhythm: RhythmMode
}

/** 统计图表数据点(缺失日补零) */
export interface DailyPoint {
  date: string
  count: number
  /** 是否今天 */
  isToday: boolean
  /** 是否达到每日目标 */
  isGoalMet: boolean
}

/** localStorage 键名注册表(带版本号,结构升级时递增) */
export const STORAGE_KEYS = {
  settings: 'tilema:settings:v1',
  records: 'tilema:records:v1',
} as const

/** useSettings 对外契约(单例) */
export interface SettingsApi {
  /** 设置(只读) */
  settings: ComputedRef<Settings>
  /** 浅合并更新并持久化 */
  updateSettings(patch: Partial<Settings>): void
  /** 恢复默认并持久化 */
  resetSettings(): void
}

/** useRecords 对外契约(单例) */
export interface RecordsApi {
  /** 全部记录(按日期升序,只读) */
  records: ComputedRef<DailyRecord[]>
  /** 今日记录(无则 null) */
  todayRecord: ComputedRef<DailyRecord | null>
  /** 今日累计次数 */
  todayCount: ComputedRef<number>
  /** 连续打卡天数(今天未练不断签,从最近有记录的一天起算) */
  streakDays: ComputedRef<number>
  /** 全部历史累计次数 */
  totalAllTime: ComputedRef<number>
  /** 单日最佳记录(并列取更近日期) */
  bestDay: ComputedRef<DailyRecord | null>
  /**
   * 最近 N 天图表数据点(升序、以今天收尾,缺失日补零)
   * isGoalMet 依据当前 dailyGoal 判定
   */
  recentPoints(days: number): ComputedRef<DailyPoint[]>
  /** 合并一次会话到当日记录(同日累加,幂等由调用方保证会话不重复提交) */
  addSession(summary: SessionSummary): void
  /** 清空全部记录并持久化 */
  clearAllRecords(): void
}
