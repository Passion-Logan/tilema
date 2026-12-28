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
  SessionSummary,
  Unsubscribe,
} from '@/types'
import { toDateKey } from '@/utils/date'

/**
 * 将数值钳制到 0 到 1 区间,防止浮点边缘溢出
 */
function clamp01(value: number): number {
  if (value < 0) {
    return 0
  }
  if (value > 1) {
    return 1
  }
  return value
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
 * 创建节奏引擎实例
 * 约束:节奏时长参数按毫秒向下取整且至少为 1 毫秒,杜绝相位推导出现除零
 * 引擎自身不持有定时器,由外部渲染循环逐帧调用 tick 推进
 */
export function createRhythmEngine(options: EngineOptions): RhythmEngine {
  const countdownMs = Math.max(0, Math.floor(options.countdownSeconds)) * 1000
  const contractMs = Math.max(1, Math.floor(options.rhythm.contractMs))
  const relaxMs = Math.max(1, Math.floor(options.rhythm.relaxMs))
  const cycleMs = contractMs + relaxMs
  const rhythmMode = options.rhythm.mode

  let phase: GamePhase = 'idle'
  let plannedCount = 0
  let accumulatedMs = 0
  let anchorTime: number | null = null
  let notes: NoteView[] = []
  let terminalSnapshot: EngineSnapshot | null = null
  const finishListeners: Array<(summary: SessionSummary) => void> = []

  /**
   * 读取会话时钟当前毫秒数
   * 锚点为空代表暂停中,返回冻结的累计值;运行中返回累计值加锚点差值
   */
  function readClock(): number {
    if (anchorTime === null) {
      return accumulatedMs
    }
    return accumulatedMs + (performance.now() - anchorTime)
  }

  /**
   * 冻结时钟:把锚点差值并入累计值后清除锚点,返回冻结时刻的读数
   */
  function freezeClock(): number {
    const elapsed = readClock()
    accumulatedMs = elapsed
    anchorTime = null
    return elapsed
  }

  /**
   * 生成全部音符的时间轴:第 i 个音符头在倒计时结束后第 i 个循环起点抵达判定线
   */
  function buildNoteTimeline(): NoteView[] {
    const list: NoteView[] = []
    for (let i = 0; i < plannedCount; i += 1) {
      list.push({ index: i, hitAtMs: countdownMs + i * cycleMs, holdMs: contractMs })
    }
    return list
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
   * 构造活动阶段(countdown/running/paused)快照:相位字段全部由时钟读数推导
   * 倒计时未结束时倒计时字段有效;净时间内按整循环计数,循环内先收缩后放松
   */
  function createActiveSnapshot(elapsed: number): EngineSnapshot {
    if (elapsed < countdownMs) {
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
    const net = elapsed - countdownMs
    const cycleIndex = Math.floor(net / cycleMs)
    const currentIndex = Math.min(cycleIndex, plannedCount - 1)
    const offset = net - currentIndex * cycleMs
    const isContracting = offset < contractMs
    const contractProgress = isContracting ? clamp01(offset / contractMs) : 0
    const relaxProgress = isContracting ? 0 : clamp01((offset - contractMs) / relaxMs)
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
   * 返回终态快照副本:每次调用新建对象,避免下游响应式层共享同一引用
   */
  function terminalSnapshotCopy(): EngineSnapshot {
    if (terminalSnapshot) {
      return { ...terminalSnapshot }
    }
    return createIdleSnapshot()
  }

  /**
   * 广播会话结束:遍历监听器副本,广播期间的增删不影响本次通知
   */
  function notifyFinish(summary: SessionSummary): void {
    const listeners = finishListeners.slice()
    for (const listener of listeners) {
      listener(summary)
    }
  }

  /**
   * 结算会话:冻结时钟、生成摘要与终态快照并通知全部结束监听器
   * 约束:摘要日期取结算时刻的本地日期;结算后阶段立即进入 finished,不会重复结算
   */
  function settle(count: number): SessionSummary {
    const elapsed = freezeClock()
    const summary: SessionSummary = {
      count,
      durationMs: Math.max(0, elapsed - countdownMs),
      rhythm: rhythmMode,
      date: toDateKey(new Date()),
    }
    terminalSnapshot = {
      phase: 'finished',
      elapsedMs: elapsed,
      plannedCount,
      completedCount: count,
      isContracting: false,
      contractProgress: 0,
      relaxProgress: 0,
      countdownRemain: 0,
    }
    phase = 'finished'
    notifyFinish(summary)
    return summary
  }

  /**
   * 开始一次会话:重置全部会话状态、生成音符序列并进入倒计时阶段
   * 约束:仅 idle 与 finished 阶段生效,其余阶段静默忽略;计划次数钳制为不小于 1 的整数
   */
  function start(rawCount: number): void {
    if (phase !== 'idle' && phase !== 'finished') {
      return
    }
    plannedCount = normalizePlannedCount(rawCount)
    accumulatedMs = 0
    anchorTime = performance.now()
    notes = buildNoteTimeline()
    terminalSnapshot = null
    phase = 'countdown'
  }

  /**
   * 暂停:冻结内部时钟
   * 约束:仅 countdown 与 running 阶段生效,其余调用静默忽略
   */
  function pause(): void {
    if (phase !== 'countdown' && phase !== 'running') {
      return
    }
    freezeClock()
    phase = 'paused'
  }

  /**
   * 恢复:以当前时刻重新锚定时钟,并按冻结读数回到倒计时或训练阶段
   * 约束:仅 paused 阶段生效,其余调用静默忽略
   */
  function resume(): void {
    if (phase !== 'paused') {
      return
    }
    anchorTime = performance.now()
    phase = accumulatedMs >= countdownMs ? 'running' : 'countdown'
  }

  /**
   * 主动终止会话并立即结算
   * 约束:idle 与 finished 阶段返回 null;其余阶段按已完成整循环数结算,进行中循环不计入
   */
  function stop(): SessionSummary | null {
    if (phase === 'idle' || phase === 'finished') {
      return null
    }
    const net = Math.max(0, readClock() - countdownMs)
    return settle(Math.min(plannedCount, Math.floor(net / cycleMs)))
  }

  /**
   * 推进并返回最新快照
   * 约束:任意阶段调用均安全;自然完成在当帧内结算;finished 后每次返回与终态一致的新副本
   */
  function tick(): EngineSnapshot {
    if (phase === 'idle') {
      return createIdleSnapshot()
    }
    if (phase === 'finished') {
      return terminalSnapshotCopy()
    }
    const elapsed = readClock()
    if (phase === 'countdown' && elapsed >= countdownMs) {
      phase = 'running'
    }
    if (phase === 'running' && elapsed - countdownMs >= plannedCount * cycleMs) {
      settle(plannedCount)
      return terminalSnapshotCopy()
    }
    return createActiveSnapshot(elapsed)
  }

  /**
   * 获取音符序列副本:按 hitAtMs 升序,start 之前为空数组,副本保护内部时间轴
   */
  function getNotes(): NoteView[] {
    return notes.slice()
  }

  /**
   * 注册会话结束监听器并返回取消订阅函数
   * 约束:监听器跨会话存活;自然完成与主动终止各只通知一次
   */
  function onFinish(listener: (summary: SessionSummary) => void): Unsubscribe {
    finishListeners.push(listener)
    return () => {
      const pos = finishListeners.indexOf(listener)
      if (pos >= 0) {
        finishListeners.splice(pos, 1)
      }
    }
  }

  return { start, pause, resume, stop, tick, getNotes, onFinish }
}
