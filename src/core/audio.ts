/**
 * 节拍音效合成器:基于 Web Audio 振荡器合成全部提示音,无音频资源依赖
 * 所有音色经起音与释音包络处理避免爆音,总线增益统一压低防止刺耳
 */
import type { BeatAudio } from '@/types'

/** 音频总线增益:整体响度基线 */
const MASTER_GAIN = 0.2

/** 起音时长(毫秒):所有音色统一使用,防止咔哒爆音 */
const ATTACK_MS = 10

/** 倒计时滴答的基准频率(赫兹):剩余 1 秒时的音高 */
const TICK_BASE_HZ = 720

/** 滴答频率随剩余秒数递增的步进(赫兹) */
const TICK_STEP_HZ = 60

/** 滴答频率下限(赫兹):长倒计时下探到此为止 */
const TICK_MIN_HZ = 480

/** 完成琶音频率序列(赫兹):C5、E5、G5 上行 */
const FINISH_CHORD_HZ = [523, 659, 784]

/** 完成琶音相邻音符的间隔与单音时长(毫秒) */
const FINISH_NOTE_STEP_MS = 120

/**
 * 单次发声描述:一次振荡器发声所需的全部参数
 */
interface ToneSpec {
  /** 波形类型 */
  wave: OscillatorType
  /** 起始频率(赫兹) */
  fromHz: number
  /** 结束频率(赫兹),与起始相同即为平直音 */
  toHz: number
  /** 总时长(毫秒),不得小于起音与释音之和 */
  durationMs: number
  /** 释音时长(毫秒) */
  releaseMs: number
  /** 相对音频时钟当前时刻的触发延迟(毫秒) */
  delayMs: number
  /** 包络峰值增益(相对总线) */
  peakGain: number
}

/**
 * 发声目标:已就绪的音频上下文与其总线
 */
interface AudioTarget {
  /** 音频上下文 */
  context: AudioContext
  /** 总线增益节点 */
  bus: GainNode
}

/**
 * 合成器内部状态:上下文与总线惰性创建,总开关关闭时发声全程短路
 */
interface AudioInternals {
  /** 音频上下文,空代表尚未创建或已释放 */
  ctx: AudioContext | null
  /** 音频总线,与上下文同生共死 */
  master: GainNode | null
  /** 音效总开关,关闭后发声不再创建上下文 */
  enabled: boolean
}

/**
 * 惰性创建音频上下文与总线,已存在时直接复用
 * 返回 null 表示环境不支持 Web Audio,调用方据此静默跳过
 */
function ensureContext(state: AudioInternals): AudioContext | null {
  if (state.ctx) {
    return state.ctx
  }
  if (typeof window.AudioContext !== 'function') {
    return null
  }
  state.ctx = new window.AudioContext()
  state.master = state.ctx.createGain()
  state.master.gain.value = MASTER_GAIN
  state.master.connect(state.ctx.destination)
  return state.ctx
}

/**
 * 发声前置检查:未启用或上下文不可用时返回 null,发声方法据此静默跳过
 */
function readyContext(state: AudioInternals): AudioTarget | null {
  if (!state.enabled) {
    return null
  }
  const context = ensureContext(state)
  const bus = state.master
  if (!context || !bus) {
    return null
  }
  return { context, bus }
}

/**
 * 合成并排播单次发声:指数起音加指数释音包络,带滑音时频率线性滑动,结束自动停摆
 * 约束:durationMs 必须不小于起音与释音之和,否则包络时间点交叠会产生破音
 */
function scheduleTone(target: AudioTarget, spec: ToneSpec): void {
  const startSec = target.context.currentTime + spec.delayMs / 1000
  const endSec = startSec + spec.durationMs / 1000
  const osc = target.context.createOscillator()
  const env = target.context.createGain()
  osc.type = spec.wave
  osc.frequency.setValueAtTime(spec.fromHz, startSec)
  if (spec.toHz !== spec.fromHz) {
    osc.frequency.linearRampToValueAtTime(spec.toHz, endSec)
  }
  env.gain.setValueAtTime(0.0001, startSec)
  env.gain.exponentialRampToValueAtTime(spec.peakGain, startSec + ATTACK_MS / 1000)
  env.gain.setValueAtTime(spec.peakGain, endSec - spec.releaseMs / 1000)
  env.gain.exponentialRampToValueAtTime(0.0001, endSec)
  osc.connect(env)
  env.connect(target.bus)
  osc.start(startSec)
  osc.stop(endSec + 0.02)
}

/**
 * 播放倒计时滴答音色:短促三角波,剩余秒数越小音高越高,末秒最亮
 * 约束:剩余秒数非法时按 1 秒口径兜底,频率下限钳制到 TICK_MIN_HZ
 */
function playCountdownTone(target: AudioTarget, n: number): void {
  const safeN = Number.isFinite(n) && n >= 1 ? n : 1
  const hz = Math.max(TICK_MIN_HZ, TICK_BASE_HZ - (safeN - 1) * TICK_STEP_HZ)
  scheduleTone(target, {
    wave: 'triangle',
    fromHz: hz,
    toHz: hz,
    durationMs: 90,
    releaseMs: 80,
    delayMs: 0,
    peakGain: 0.5,
  })
}

/**
 * 播放开始收缩音色:440 赫兹上扬滑音,听感为「提起」
 */
function playContractTone(target: AudioTarget): void {
  scheduleTone(target, {
    wave: 'sine',
    fromHz: 440,
    toHz: 660,
    durationMs: 180,
    releaseMs: 120,
    delayMs: 0,
    peakGain: 0.6,
  })
}

/**
 * 播放开始放松音色:660 赫兹下行滑音,听感为「落回」
 */
function playReleaseTone(target: AudioTarget): void {
  scheduleTone(target, {
    wave: 'sine',
    fromHz: 660,
    toHz: 330,
    durationMs: 180,
    releaseMs: 120,
    delayMs: 0,
    peakGain: 0.6,
  })
}

/**
 * 播放会话完成音色:C5、E5、G5 上行琶音,间隔 120 毫秒轻快收尾
 */
function playFinishTone(target: AudioTarget): void {
  FINISH_CHORD_HZ.forEach((hz, i) => {
    scheduleTone(target, {
      wave: 'sine',
      fromHz: hz,
      toHz: hz,
      durationMs: FINISH_NOTE_STEP_MS,
      releaseMs: 100,
      delayMs: i * FINISH_NOTE_STEP_MS,
      peakGain: 0.55,
    })
  })
}

/**
 * 通用发声装配:目标不可用时静默跳过,否则把就绪目标交给具体音色函数
 */
function playWhenReady(state: AudioInternals, play: (target: AudioTarget) => void): void {
  const ready = readyContext(state)
  if (ready) {
    play(ready)
  }
}

/**
 * 解锁音频上下文:须在用户手势事件内调用一次,移动端才能出声
 * 幂等,重复调用无副作用;环境不支持 Web Audio 时静默成功
 */
async function unlockContext(state: AudioInternals): Promise<void> {
  const context = ensureContext(state)
  if (!context) {
    return
  }
  if (context.state !== 'running') {
    await context.resume()
  }
}

/**
 * 释放资源:关闭音频上下文并清空引用,后续发声会按需重建
 */
function disposeContext(state: AudioInternals): void {
  if (state.ctx) {
    void state.ctx.close()
  }
  state.ctx = null
  state.master = null
}

/**
 * 创建节拍音效合成器
 * 约束:AudioContext 惰性创建,首次 unlock 或发声时初始化;关闭开关后全部发声为空操作
 */
export function createBeatAudio(): BeatAudio {
  const state: AudioInternals = { ctx: null, master: null, enabled: true }
  return {
    unlock: () => unlockContext(state),
    playCountdown: (n: number) => playWhenReady(state, (target) => playCountdownTone(target, n)),
    playContract: () => playWhenReady(state, (target) => playContractTone(target)),
    playRelease: () => playWhenReady(state, (target) => playReleaseTone(target)),
    playFinish: () => playWhenReady(state, (target) => playFinishTone(target)),
    setEnabled: (enabled: boolean) => {
      state.enabled = enabled
    },
    dispose: () => disposeContext(state),
  }
}
