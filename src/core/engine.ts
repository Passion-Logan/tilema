/**
 * 节奏引擎:纯时间驱动的训练会话状态机
 * 时钟采用「累计 + 锚点」法,暂停期间读数完全冻结,恢复时重新锚定,不依赖任何定时器
 */
import type {
  EngineOptions,
  EngineSnapshot,
  GamePhase,
  NoteView,
  RhythmEngine,
  RhythmMode,
  SessionSummary,
  Unsubscribe,
} from '@/types'
import { toDateKey } from '@/utils/date'
import { clamp01 } from '@/utils/math'

/**
 * 会话时序常量包:引擎实例生命周期内不可变,由工厂一次性锚定
 */
interface SessionTiming {
  /** 倒计时总时长(毫秒) */
  countdownMs: number
  /** 单次收缩时长(毫秒) */
  contractMs: number
  /** 单次放松时长(毫秒) */
  relaxMs: number
  /** 完整循环时长(毫秒),为收缩与放松之和 */
  cycleMs: number
  /** 节奏模式标识,结算时原样写入摘要 */
  rhythmMode: RhythmMode
}

/**
 * 引擎可变会话状态:全部字段集中于此,由模块级操作函数按引用读写
 */
interface EngineState {
  /** 当前会话阶段 */
  phase: GamePhase
  /** 本轮计划总次数,start 时归一化写入 */
  plannedCount: number
  /** 时钟累计毫秒数 */
  accumulatedMs: number
  /** 时钟锚点时刻,空代表暂停冻结中 */
  anchorTime: number | null
  /** 冻结的音符时间轴,start 时重建 */
  notes: NoteView[]
  /** 终态快照缓存,finished 后幂等返回其副本 */
  terminalSnapshot: EngineSnapshot | null
  /** 会话结束监听器列表,跨会话存活 */
  finishListeners: Array<(summary: SessionSummary) => void>
}

/**
 * 规范化计划次数:非法值与不足 1 的值一律归一为 1,合法值向下取整
 */
function normalizePlannedCount(raw: number): number {
  if (!Number.isFinite(raw) || raw < 1) {
    return 1
  }
  return Math.floor(raw)
}

/**
 * 构造未开始阶段的空快照:全部计数字段为零
 */
function createIdleSnapshot(): EngineSnapshot {
  return {
    phase: 'idle',
    elapsedMs: 0,
    plannedCount: 0,
    completedCount: 0,
    isContracting: false,
    contractProgress: 0,
    relaxProgress: 0,
    countdownRemain: 0,
  }
}

/**
 * 计算倒计时阶段快照:相位与计数字段全部为零,剩余秒数按毫秒差向上取整
 * 约束:仅由 computeActiveSnapshot 在 elapsed 小于倒计时总时长时分派调用
 */
function computeCountdownSnapshot(
  phase: GamePhase,
  elapsed: number,
  plannedCount: number,
  countdownMs: number,
): EngineSnapshot {
  return {
    phase,
    elapsedMs: elapsed,
    plannedCount,
    completedCount: 0,
    isContracting: false,
    contractProgress: 0,
    relaxProgress: 0,
    countdownRemain: Math.ceil((countdownMs - elapsed) / 1000),
  }
}

/**
 * 计算训练阶段快照:净时间内按整循环计数,循环内先收缩后放松
 * 约束:当前音符序号钳制到计划次数减一,相位进度经 clamp01 防浮点边缘溢出
 */
function computeRunningSnapshot(
  phase: GamePhase,
  elapsed: number,
  plannedCount: number,
  timing: SessionTiming,
): EngineSnapshot {
  const net = elapsed - timing.countdownMs
  const cycleIndex = Math.floor(net / timing.cycleMs)
  const currentIndex = Math.min(cycleIndex, plannedCount - 1)
  const offset = net - currentIndex * timing.cycleMs
  const isContracting = offset < timing.contractMs
  const contractProgress = isContracting ? clamp01(offset / timing.contractMs) : 0
  const relaxProgress = isContracting ? 0 : clamp01((offset - timing.contractMs) / timing.relaxMs)
  return {
    phase,
    elapsedMs: elapsed,
    plannedCount,
    completedCount: Math.min(plannedCount, cycleIndex),
    isContracting,
    contractProgress,
    relaxProgress,
    countdownRemain: 0,
  }
}

/**
 * 计算活动阶段快照:倒计时未结束时走倒计时口径,否则走训练口径
 * 约束:paused 阶段同样经由本函数推导,phase 字段如实携带当前阶段
 */
function computeActiveSnapshot(
  state: EngineState,
  timing: SessionTiming,
  elapsed: number,
): EngineSnapshot {
  if (elapsed < timing.countdownMs) {
    return computeCountdownSnapshot(state.phase, elapsed, state.plannedCount, timing.countdownMs)
  }
  return computeRunningSnapshot(state.phase, elapsed, state.plannedCount, timing)
}

/**
 * 生成全部音符的时间轴:第 i 个音符头在倒计时结束后第 i 个循环起点抵达判定线
 * 约束:每个音符对象连同数组外壳一并冻结,对外共享只读安全,免每帧副本分配
 */
function buildNoteTimeline(plannedCount: number, timing: SessionTiming): NoteView[] {
  const list: NoteView[] = []
  for (let i = 0; i < plannedCount; i += 1) {
    list.push(
      Object.freeze({
        index: i,
        hitAtMs: timing.countdownMs + i * timing.cycleMs,
        holdMs: timing.contractMs,
      }),
    )
  }
  Object.freeze(list)
  return list
}

/**
 * 读取会话时钟当前毫秒数
 * 锚点为空代表暂停中,返回冻结的累计值;运行中返回累计值加锚点差值
 */
function readClock(state: EngineState): number {
  if (state.anchorTime === null) {
    return state.accumulatedMs
  }
  return state.accumulatedMs + (performance.now() - state.anchorTime)
}

/**
 * 冻结时钟:把锚点差值并入累计值后清除锚点,返回冻结时刻的读数
 */
function freezeClock(state: EngineState): number {
  const elapsed = readClock(state)
  state.accumulatedMs = elapsed
  state.anchorTime = null
  return elapsed
}

/**
 * 返回终态快照副本:每次调用新建对象,避免下游响应式层共享同一引用
 */
function terminalSnapshotCopy(state: EngineState): EngineSnapshot {
  if (state.terminalSnapshot) {
    return { ...state.terminalSnapshot }
  }
  return createIdleSnapshot()
}

/**
 * 广播会话结束:遍历监听器副本,广播期间的增删不影响本次通知
 */
function notifyFinish(state: EngineState, summary: SessionSummary): void {
  const listeners = state.finishListeners.slice()
  for (const listener of listeners) {
    listener(summary)
  }
}

/**
 * 结算会话:冻结时钟、生成摘要与终态快照并通知全部结束监听器
 * 约束:摘要日期取结算时刻的本地日期;结算后阶段立即进入 finished,不会重复结算
 */
function settleSession(
  state: EngineState,
  timing: SessionTiming,
  count: number,
): SessionSummary {
  const elapsed = freezeClock(state)
  const summary: SessionSummary = {
    count,
    durationMs: Math.max(0, elapsed - timing.countdownMs),
    rhythm: timing.rhythmMode,
    date: toDateKey(new Date()),
  }
  state.terminalSnapshot = {
    phase: 'finished',
    elapsedMs: elapsed,
    plannedCount: state.plannedCount,
    completedCount: count,
    isContracting: false,
    contractProgress: 0,
    relaxProgress: 0,
    countdownRemain: 0,
  }
  state.phase = 'finished'
  notifyFinish(state, summary)
  return summary
}

/**
 * 开始一次会话:重置全部会话状态、生成音符序列并进入倒计时阶段
 * 约束:仅 idle 与 finished 阶段生效,其余阶段静默忽略;计划次数钳制为不小于 1 的整数
 */
function startSession(state: EngineState, timing: SessionTiming, plannedCount: number): void {
  if (state.phase !== 'idle' && state.phase !== 'finished') {
    return
  }
  state.plannedCount = normalizePlannedCount(plannedCount)
  state.accumulatedMs = 0
  state.anchorTime = performance.now()
  state.notes = buildNoteTimeline(state.plannedCount, timing)
  state.terminalSnapshot = null
  state.phase = 'countdown'
}

/**
 * 暂停:冻结内部时钟
 * 约束:仅 countdown 与 running 阶段生效,其余调用静默忽略
 */
function pauseSession(state: EngineState): void {
  if (state.phase !== 'countdown' && state.phase !== 'running') {
    return
  }
  freezeClock(state)
  state.phase = 'paused'
}

/**
 * 恢复:以当前时刻重新锚定时钟,并按冻结读数回到倒计时或训练阶段
 * 约束:仅 paused 阶段生效,其余调用静默忽略
 */
function resumeSession(state: EngineState, timing: SessionTiming): void {
  if (state.phase !== 'paused') {
    return
  }
  state.anchorTime = performance.now()
  state.phase = state.accumulatedMs >= timing.countdownMs ? 'running' : 'countdown'
}

/**
 * 主动终止会话并立即结算
 * 约束:idle 与 finished 阶段返回 null;其余阶段按已完成整循环数结算,进行中循环不计入
 */
function stopSession(state: EngineState, timing: SessionTiming): SessionSummary | null {
  if (state.phase === 'idle' || state.phase === 'finished') {
    return null
  }
  const net = Math.max(0, readClock(state) - timing.countdownMs)
  const completed = Math.min(state.plannedCount, Math.floor(net / timing.cycleMs))
  return settleSession(state, timing, completed)
}

/**
 * 推进并返回最新快照
 * 约束:任意阶段调用均安全;自然完成在当帧内结算;finished 后每次返回与终态一致的新副本
 */
function tickSession(state: EngineState, timing: SessionTiming): EngineSnapshot {
  if (state.phase === 'idle') {
    return createIdleSnapshot()
  }
  if (state.phase === 'finished') {
    return terminalSnapshotCopy(state)
  }
  const elapsed = readClock(state)
  if (state.phase === 'countdown' && elapsed >= timing.countdownMs) {
    state.phase = 'running'
  }
  const net = elapsed - timing.countdownMs
  if (state.phase === 'running' && net >= state.plannedCount * timing.cycleMs) {
    settleSession(state, timing, state.plannedCount)
    return terminalSnapshotCopy(state)
  }
  return computeActiveSnapshot(state, timing, elapsed)
}

/**
 * 注册会话结束监听器并返回取消订阅函数
 * 约束:监听器跨会话存活;自然完成与主动终止各只通知一次
 */
function subscribeFinish(
  state: EngineState,
  listener: (summary: SessionSummary) => void,
): Unsubscribe {
  state.finishListeners.push(listener)
  return () => {
    const pos = state.finishListeners.indexOf(listener)
    if (pos >= 0) {
      state.finishListeners.splice(pos, 1)
    }
  }
}

/**
 * 创建节奏引擎实例:仅装配不可变时序包、可变状态包与模块级操作函数
 * 约束:节奏时长参数按毫秒向下取整且至少为 1 毫秒,杜绝相位推导出现除零
 * 引擎自身不持有定时器,由外部渲染循环逐帧调用 tick 推进
 */
export function createRhythmEngine(options: EngineOptions): RhythmEngine {
  const contractMs = Math.max(1, Math.floor(options.rhythm.contractMs))
  const relaxMs = Math.max(1, Math.floor(options.rhythm.relaxMs))
  const timing: SessionTiming = {
    countdownMs: Math.max(0, Math.floor(options.countdownSeconds)) * 1000,
    contractMs,
    relaxMs,
    cycleMs: contractMs + relaxMs,
    rhythmMode: options.rhythm.mode,
  }
  const state: EngineState = {
    phase: 'idle',
    plannedCount: 0,
    accumulatedMs: 0,
    anchorTime: null,
    notes: buildNoteTimeline(0, timing),
    terminalSnapshot: null,
    finishListeners: [],
  }
  return {
    start: (plannedCount: number) => startSession(state, timing, plannedCount),
    pause: () => pauseSession(state),
    resume: () => resumeSession(state, timing),
    stop: () => stopSession(state, timing),
    tick: () => tickSession(state, timing),
    getNotes: () => state.notes,
    onFinish: (listener: (summary: SessionSummary) => void) => subscribeFinish(state, listener),
  }
}
