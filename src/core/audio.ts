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
 * 创建节拍音效合成器
 * 约束:AudioContext 惰性创建,首次 unlock 或发声时初始化;关闭开关后全部发声为空操作
 */
export function createBeatAudio(): BeatAudio {
  let ctx: AudioContext | null = null
  let master: GainNode | null = null
  let enabled = true

  /**
   * 惰性创建音频上下文与总线,已存在时直接复用
   * 返回 null 表示环境不支持 Web Audio,调用方据此静默跳过
   */
  function ensureContext(): AudioContext | null {
    if (ctx) {
      return ctx
    }
    if (typeof window.AudioContext !== 'function') {
      return null
    }
    ctx = new window.AudioContext()
    master = ctx.createGain()
    master.gain.value = MASTER_GAIN
    master.connect(ctx.destination)
    return ctx
  }

  /**
   * 发声前置检查:未启用或上下文不可用时返回 null,发声方法据此静默跳过
   */
  function readyContext(): { c: AudioContext; dest: GainNode } | null {
    if (!enabled) {
      return null
    }
    const c = ensureContext()
    const dest = master
    if (!c || !dest) {
      return null
    }
    return { c, dest }
  }

  /**
   * 合成并排播单次发声:指数起音加指数释音包络,带滑音时频率线性滑动,结束自动停摆
   * 约束:durationMs 必须不小于起音与释音之和,否则包络时间点交叠会产生破音
   */
  function scheduleTone(c: AudioContext, dest: GainNode, spec: ToneSpec): void {
    const startSec = c.currentTime + spec.delayMs / 1000
    const endSec = startSec + spec.durationMs / 1000
    const osc = c.createOscillator()
    const env = c.createGain()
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
    env.connect(dest)
    osc.start(startSec)
    osc.stop(endSec + 0.02)
  }

  /**
   * 播放倒计时滴答音:短促三角波,剩余秒数越小音高越高,末秒最亮
   */
  function playCountdown(n: number): void {
    const ready = readyContext()
    if (!ready) {
      return
    }
    const safeN = Number.isFinite(n) && n >= 1 ? n : 1
    const hz = Math.max(TICK_MIN_HZ, TICK_BASE_HZ - (safeN - 1) * TICK_STEP_HZ)
    scheduleTone(ready.c, ready.dest, {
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
   * 播放开始收缩提示音:440 赫兹上扬滑音,听感为「提起」
   */
  function playContract(): void {
    const ready = readyContext()
    if (!ready) {
      return
    }
    scheduleTone(ready.c, ready.dest, {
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
   * 播放开始放松提示音:660 赫兹下行滑音,听感为「落回」
   */
  function playRelease(): void {
    const ready = readyContext()
    if (!ready) {
      return
    }
    scheduleTone(ready.c, ready.dest, {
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
   * 播放会话完成音:C5、E5、G5 上行琶音,间隔 120 毫秒轻快收尾
   */
  function playFinish(): void {
    const ready = readyContext()
    if (!ready) {
      return
    }
    FINISH_CHORD_HZ.forEach((hz, i) => {
      scheduleTone(ready.c, ready.dest, {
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
   * 解锁音频上下文:须在用户手势事件内调用一次,移动端才能出声
   * 幂等,重复调用无副作用;环境不支持 Web Audio 时静默成功
   */
  async function unlock(): Promise<void> {
    const c = ensureContext()
    if (!c) {
      return
    }
    if (c.state !== 'running') {
      await c.resume()
    }
  }

  /**
   * 音效总开关:关闭后全部发声为空操作,重新开启即恢复
   */
  function setEnabled(value: boolean): void {
    enabled = value
  }

  /**
   * 释放资源:关闭音频上下文并清空引用,后续发声会按需重建
   */
  function dispose(): void {
    if (ctx) {
      void ctx.close()
    }
    ctx = null
    master = null
  }

  return { unlock, playCountdown, playContract, playRelease, playFinish, setEnabled, dispose }
}
