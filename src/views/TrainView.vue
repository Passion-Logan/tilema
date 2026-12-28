<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type {
  BeatAudio,
  CanvasRenderer,
  EngineSnapshot,
  GamePhase,
  RenderFrame,
  RhythmEngine,
  RhythmMode,
  SessionSummary,
} from '@/types'
import { RHYTHM_ORDER, RHYTHM_REGISTRY } from '@/types'
import { useSettings } from '@/composables/useSettings'
import { useRecords } from '@/composables/useRecords'
import { useModalFocus } from '@/composables/useModalFocus'
import { createRhythmEngine } from '@/core/engine'
import { createBeatAudio } from '@/core/audio'
import { createCanvasRenderer } from '@/core/renderer'
import { rhythmDurationText } from '@/utils/format'

/*
 * 训练次数可选项与开始倒计时的固定约定
 */
const COUNT_OPTIONS = [10, 20, 50, 100]
const COUNTDOWN_SECONDS = 3

const { settings } = useSettings()
const { todayCount, streakDays, addSession } = useRecords()

/*
 * 配置态的选择仅存于本页本地:
 * 一次训练的临时选择不应污染用户持久化的默认偏好
 */
const isTraining = ref(false)
const selectedRhythm = ref<RhythmMode>(settings.value.defaultRhythm)
const selectedCount = ref(50)
const summary = ref<SessionSummary | null>(null)

/*
 * HUD 快照:每帧由引擎快照覆盖,驱动计数、指令与呼吸球
 */
const hud = reactive({
  phase: 'idle' as GamePhase,
  completedCount: 0,
  plannedCount: 0,
  isContracting: false,
  contractProgress: 0,
  countdownRemain: COUNTDOWN_SECONDS,
})

const canvasHost = ref<HTMLDivElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const summaryCardEl = ref<HTMLDivElement | null>(null)
const pauseMaskEl = ref<HTMLDivElement | null>(null)

/*
 * 引擎、渲染器与音频句柄脱离响应式系统,避免每帧深代理开销
 * 边沿检测变量保存上一帧口径,用于触发一次性音效
 */
let engine: RhythmEngine | null = null
let renderer: CanvasRenderer | null = null
let audio: BeatAudio | null = null
let resizeObserver: ResizeObserver | null = null
let offFinish: (() => void) | null = null
let rafId = 0
let disposed = false
let sessionSeq = 0
let lastAccountedSeq = 0
let prevCountdown = -1
let prevContracting = false
let prevPhase: GamePhase = 'idle'

/*
 * 最近一帧的渲染输入缓存:渲染循环停止后 ResizeObserver 依据它重绘定格画面
 * 生命周期与组件一致,每次 loopStep 覆盖,新会话启动时清空以免旧画面残入新局
 */
let lastRenderFrame: RenderFrame | null = null

const isPaused = computed(() => hud.phase === 'paused')

/**
 * 当前节奏指令大字:倒计时展示「准备」,收缩展示「提」,放松展示「松」
 * 非训练相位统一回落为「松」,避免出现误导性指令
 */
const commandText = computed(() => {
  if (hud.phase === 'countdown') {
    return '准备'
  }
  if (hud.phase !== 'running') {
    return '松'
  }
  return hud.isContracting ? '提' : '松'
})

/**
 * 呼吸球内联样式:收缩相位随进度放大并增强主色光晕,放松相位自然回落
 * 光晕浓度由主色经 color-mix 派生,避免组件内出现裸色值
 */
const orbStyle = computed(() => {
  const scale = 1 + 0.35 * hud.contractProgress
  const glow = hud.isContracting ? hud.contractProgress : 0
  if (glow <= 0) {
    return { transform: `scale(${scale})`, boxShadow: 'none' }
  }
  const blur = 20 + glow * 40
  const mixPercent = Math.round(20 + glow * 45)
  return {
    transform: `scale(${scale})`,
    boxShadow: `0 0 ${blur}px color-mix(in srgb, var(--color-primary) ${mixPercent}%, transparent)`,
  }
})

/**
 * 将会话净时长格式化为「X分Y秒」短文案,不足一分钟时仅展示秒
 */
function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) {
    return `${seconds}秒`
  }
  return `${minutes}分${seconds}秒`
}

/**
 * 依据当前选中节奏重建引擎并挂载结算监听
 * 每次开始前调用一次,保证引擎配置与用户最新选择一致
 */
function buildEngine(): void {
  offFinish?.()
  engine = createRhythmEngine({
    rhythm: RHYTHM_REGISTRY[selectedRhythm.value],
    countdownSeconds: COUNTDOWN_SECONDS,
  })
  offFinish = engine.onFinish(handleSessionFinish)
}

/**
 * 重置音效边沿检测状态,防止跨会话误触发提示音
 */
function resetEdgeState(): void {
  prevCountdown = -1
  prevContracting = false
  prevPhase = 'idle'
}

/**
 * 重置 HUD 到待机口径,计划次数同步为本次选择的目标
 */
function resetHud(): void {
  hud.phase = 'idle'
  hud.completedCount = 0
  hud.plannedCount = selectedCount.value
  hud.isContracting = false
  hud.contractProgress = 0
  hud.countdownRemain = COUNTDOWN_SECONDS
}

/**
 * 启动渲染循环,同一时刻仅允许一个循环在跑
 */
function startLoop(): void {
  if (rafId === 0) {
    rafId = requestAnimationFrame(loopStep)
  }
}

/**
 * 单帧循环体:推进引擎、缓存并绘制画面、同步 HUD 并处理音效边沿
 * 相位进入 finished 后停止拉帧,最后一帧留缓存供尺寸变化时重绘定格画面
 */
function loopStep(): void {
  rafId = 0
  if (!engine || !renderer) {
    return
  }
  const snapshot = engine.tick()
  const frame: RenderFrame = { snapshot, notes: engine.getNotes() }
  lastRenderFrame = frame
  renderer.render(frame)
  applyHud(snapshot)
  applyAudioEdges(snapshot)
  if (snapshot.phase !== 'finished') {
    rafId = requestAnimationFrame(loopStep)
  }
}

/**
 * 将引擎快照同步到响应式 HUD,驱动计数、指令与呼吸球更新
 */
function applyHud(snapshot: EngineSnapshot): void {
  hud.phase = snapshot.phase
  hud.completedCount = snapshot.completedCount
  hud.plannedCount = snapshot.plannedCount
  hud.isContracting = snapshot.isContracting
  hud.contractProgress = snapshot.contractProgress
  hud.countdownRemain = snapshot.countdownRemain
}

/**
 * 基于快照做边沿检测驱动提示音:
 * 倒计时整秒变化、收缩相位起止与会话完成各播放一次
 */
function applyAudioEdges(snapshot: EngineSnapshot): void {
  if (snapshot.phase !== prevPhase) {
    if (snapshot.phase === 'finished') {
      audio?.playFinish()
    }
    prevPhase = snapshot.phase
  }
  if (snapshot.phase === 'countdown' && snapshot.countdownRemain !== prevCountdown) {
    prevCountdown = snapshot.countdownRemain
    audio?.playCountdown(snapshot.countdownRemain)
  }
  if (snapshot.isContracting !== prevContracting) {
    prevContracting = snapshot.isContracting
    if (snapshot.isContracting) {
      audio?.playContract()
    } else if (snapshot.phase === 'running') {
      audio?.playRelease()
    }
  }
}

/**
 * 开始训练:在用户手势回调内解锁音频、应用音效开关,随后启动引擎进入训练态
 * 音频解锁失败不阻塞训练,视觉节奏依旧可用;同时清空上一局的帧缓存,
 * 保证渲染循环重启前不会用旧会话的定格画面回填尺寸变化
 */
function handleStart(): void {
  if (audio) {
    void audio.unlock().catch(() => {})
    audio.setEnabled(settings.value.soundEnabled)
  }
  buildEngine()
  sessionSeq += 1
  summary.value = null
  lastRenderFrame = null
  resetEdgeState()
  resetHud()
  engine?.start(selectedCount.value)
  isTraining.value = true
  startLoop()
}

/**
 * 会话结算:记账一次并弹出结算卡
 * 以会话序号保证同一次会话只记账一次;组件已卸载时仅记账、不再触碰界面
 * 零次会话(倒计时阶段即结束)不写入当日记录,避免空会话污染连续打卡与场次统计
 */
function handleSessionFinish(result: SessionSummary): void {
  if (lastAccountedSeq === sessionSeq) {
    return
  }
  lastAccountedSeq = sessionSeq
  if (result.count > 0) {
    addSession(result)
  }
  if (disposed) {
    return
  }
  summary.value = result
}

/**
 * 关闭结算卡:仅置空摘要以触发离场过渡,退场收尾统一由 after-leave 回调负责
 * 约束:不得在此提前隐藏训练层,否则祖先 display:none 会让淡出过程不可见
 */
function closeSummary(): void {
  summary.value = null
}

/**
 * 结算卡离场过渡结束后的收尾:退回配置态并重置 HUD
 * 再来一组与完成两个按钮均经 closeSummary 走此收尾
 */
function handleSummaryLeft(): void {
  isTraining.value = false
  resetHud()
}

/**
 * 暂停按钮:训练中暂停,已暂停则恢复
 */
function togglePause(): void {
  if (!engine) {
    return
  }
  if (hud.phase === 'paused') {
    engine.resume()
  } else {
    engine.pause()
  }
}

/**
 * 暂停遮罩的 Escape 关闭口径:仅恢复训练,不承担结束等其他语义
 * 约束:加相位守卫,遮罩激活期间引擎意外离开 paused 时按 Esc 不产生副作用
 */
function resumeFromMask(): void {
  if (hud.phase === 'paused') {
    engine?.resume()
  }
}

/**
 * 训练中主动结束:引擎停止并触发结算,结算卡由回调统一弹出
 */
function endSession(): void {
  if (hud.phase === 'idle' || hud.phase === 'finished') {
    return
  }
  engine?.stop()
}

/**
 * 页面切到后台时自动暂停训练,避免用户错过节奏指令
 */
function handleVisibilityChange(): void {
  if (!document.hidden || !engine) {
    return
  }
  if (hud.phase === 'running' || hud.phase === 'countdown') {
    engine.pause()
  }
}

/*
 * 结算卡焦点管理:出现时移焦到首个按钮,Escape 触发 closeSummary,
 * Tab 圈定在卡内按钮,关闭后归还激活前焦点
 */
useModalFocus({
  container: summaryCardEl,
  active: () => summary.value !== null,
  onClose: closeSummary,
})

/*
 * 暂停遮罩焦点管理:出现时移焦到「继续」按钮,Escape 恢复训练,
 * Tab 圈定在「继续」「结束」两按钮,遮罩消失后焦点自然留在训练舞台
 */
useModalFocus({
  container: pauseMaskEl,
  active: isPaused,
  onClose: resumeFromMask,
})

onMounted(() => {
  audio = createBeatAudio()
  if (canvasEl.value) {
    renderer = createCanvasRenderer(canvasEl.value)
  }
  buildEngine()
  if (canvasHost.value) {
    resizeObserver = new ResizeObserver(() => {
      renderer?.resize()
      /*
       * 尺寸重设会清空画布内容,存在帧缓存时立即重绘一帧:
       * 覆盖训练结束后渲染循环已停止的场景,保证定格画面在旋转屏幕或拖拽窗口后仍可见
       */
      if (lastRenderFrame) {
        renderer?.render(lastRenderFrame)
      }
    })
    resizeObserver.observe(canvasHost.value)
  }
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
  disposed = true
  if (rafId !== 0) {
    cancelAnimationFrame(rafId)
  }
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  resizeObserver?.disconnect()
  /*
   * 进行中的会话先停止:引擎会触发结算完成记账,
   * 此时组件即将卸载,回调内仅记账、不再更新界面
   */
  if (engine && hud.phase !== 'idle' && hud.phase !== 'finished') {
    engine.stop()
  }
  offFinish?.()
  audio?.dispose()
  renderer?.dispose()
})
</script>

<template>
  <section class="train-view">
    <div v-show="!isTraining" class="config-panel">
      <header class="config-header">
        <h1 class="page-title">开始训练</h1>
        <p class="page-subtitle">跟随屏幕与音效节奏收缩与放松,全程无需双手操作</p>
      </header>

      <section class="config-section">
        <h2 class="section-title">节奏模式</h2>
        <div class="rhythm-list">
          <button
            v-for="mode in RHYTHM_ORDER"
            :key="mode"
            type="button"
            class="rhythm-card"
            :class="{ active: selectedRhythm === mode }"
            :aria-pressed="selectedRhythm === mode"
            @click="selectedRhythm = mode"
          >
            <span class="rhythm-label">{{ RHYTHM_REGISTRY[mode].label }}</span>
            <span class="rhythm-desc">{{ RHYTHM_REGISTRY[mode].description }}</span>
            <span class="rhythm-time">{{ rhythmDurationText(mode) }}</span>
          </button>
        </div>
      </section>

      <section class="config-section">
        <h2 class="section-title">训练次数</h2>
        <div class="count-chips">
          <button
            v-for="count in COUNT_OPTIONS"
            :key="count"
            type="button"
            class="count-chip"
            :class="{ active: selectedCount === count }"
            :aria-pressed="selectedCount === count"
            @click="selectedCount = count"
          >
            {{ count }} 次
          </button>
        </div>
      </section>

      <button type="button" class="primary-btn" @click="handleStart">开始训练</button>
    </div>

    <div v-show="isTraining" class="train-stage">
      <header class="train-hud">
        <div class="hud-counter">
          <span class="hud-current">{{ hud.completedCount }}</span>
          <span class="hud-planned">/ {{ hud.plannedCount }}</span>
        </div>
        <button
          type="button"
          class="pause-btn"
          :aria-label="isPaused ? '继续训练' : '暂停训练'"
          @click="togglePause"
        >
          <svg v-if="!isPaused" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="7" y="5" width="4" height="14" rx="1" />
            <rect x="13" y="5" width="4" height="14" rx="1" />
          </svg>
          <svg v-else viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M8 5v14l11-7z" />
          </svg>
        </button>
      </header>

      <div ref="canvasHost" class="stage-body">
        <canvas ref="canvasEl" class="stage-canvas"></canvas>
        <div class="breath-center">
          <div class="breath-orb" :style="orbStyle" aria-hidden="true"></div>
          <p class="command-text" aria-live="polite">{{ commandText }}</p>
          <p v-if="hud.phase === 'countdown'" class="countdown-number" aria-hidden="true">
            {{ hud.countdownRemain }}
          </p>
        </div>
      </div>

      <div
        v-if="isPaused"
        ref="pauseMaskEl"
        class="pause-mask"
        role="dialog"
        aria-modal="true"
        aria-label="训练已暂停"
      >
        <div class="pause-card">
          <p class="pause-title">已暂停</p>
          <button type="button" class="primary-btn" @click="togglePause">继续</button>
          <button type="button" class="ghost-btn" @click="endSession">结束</button>
        </div>
      </div>

      <Transition name="fade" @after-leave="handleSummaryLeft">
        <div v-if="summary" class="modal-mask">
          <div
            ref="summaryCardEl"
            class="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="summary-title"
          >
            <h2 id="summary-title" class="modal-title">训练完成</h2>
            <p class="summary-count">
              本次 {{ summary.count }} 次
              <span class="summary-duration">训练时长 {{ formatDuration(summary.durationMs) }}</span>
            </p>
            <p class="summary-row">今日累计 {{ todayCount }} 次 / 目标 {{ settings.dailyGoal }} 次</p>
            <p class="summary-row">已连续打卡 {{ streakDays }} 天</p>
            <div class="modal-actions">
              <button type="button" class="primary-btn" @click="closeSummary">再来一组</button>
              <button type="button" class="ghost-btn" @click="closeSummary">完成</button>
            </div>
          </div>
        </div>
      </Transition>
    </div>
  </section>
</template>

<style scoped>
/*
 * 页面容器:内容列居中且至少撑满视口,训练态借此获得满屏舞台
 */
.train-view {
  width: 100%;
  max-width: 520px;
  margin: 0 auto;
  min-height: 100%;
  display: flex;
  flex-direction: column;
}

/*
 * 配置态与训练态以 v-show 互斥展示:
 * 训练层常驻 DOM,画布与渲染器得以跨阶段稳定存活
 */
.config-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding: var(--space-5) var(--space-4) var(--space-6);
}

.page-title {
  font-family: var(--font-display);
  font-size: 30px;
  margin: 0;
}

.page-subtitle {
  margin: var(--space-2) 0 0;
  color: var(--color-muted-foreground);
  font-size: 14px;
}

.config-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.section-title {
  font-size: 15px;
  font-weight: 500;
  color: var(--color-muted-foreground);
  margin: 0;
}

.rhythm-list {
  display: grid;
  gap: var(--space-3);
}

.rhythm-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
  padding: var(--space-4);
  border: 2px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-foreground);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) ease,
    background var(--duration-fast) ease;
}

.rhythm-card:hover {
  border-color: var(--color-muted-foreground);
}

.rhythm-card.active {
  border-color: var(--color-primary);
  background: var(--color-surface-raised);
}

.rhythm-label {
  font-size: 17px;
  font-weight: 700;
}

.rhythm-desc {
  font-size: 13px;
  color: var(--color-muted-foreground);
}

.rhythm-time {
  font-size: 13px;
  color: var(--color-secondary);
}

.count-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.count-chip {
  min-height: 44px;
  padding: 0 var(--space-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-foreground);
  font-size: 15px;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) ease,
    background var(--duration-fast) ease,
    color var(--duration-fast) ease;
}

.count-chip:hover {
  border-color: var(--color-muted-foreground);
}

.count-chip.active {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-weight: 700;
}

.primary-btn {
  min-height: 52px;
  width: 100%;
  border: none;
  border-radius: var(--radius-md);
  background: var(--gradient-primary);
  color: var(--color-on-primary);
  font-size: 18px;
  font-weight: 700;
  cursor: pointer;
  transition:
    transform var(--duration-fast) ease,
    filter var(--duration-fast) ease;
}

.primary-btn:hover {
  filter: brightness(1.08);
}

.primary-btn:active {
  transform: scale(0.98);
}

.ghost-btn {
  min-height: 48px;
  padding: 0 var(--space-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-foreground);
  font-size: 15px;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) ease,
    background var(--duration-fast) ease;
}

.ghost-btn:hover {
  border-color: var(--color-muted-foreground);
  background: color-mix(in srgb, var(--color-foreground) 6%, transparent);
}

/*
 * 训练态铺满剩余高度:HUD 固定顶部,画布舞台弹性撑开
 */
.train-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: var(--space-4);
}

.train-hud {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: var(--space-3);
}

.hud-counter {
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  font-family: var(--font-display);
  line-height: 1;
}

.hud-current {
  font-size: 48px;
  font-weight: 700;
  color: var(--color-primary);
}

.hud-planned {
  font-size: 18px;
  color: var(--color-muted-foreground);
}

.pause-btn {
  width: 48px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface-raised);
  color: var(--color-foreground);
  cursor: pointer;
  transition: background var(--duration-fast) ease;
}

.pause-btn:hover {
  background: color-mix(in srgb, var(--color-surface-raised) 70%, var(--color-foreground) 8%);
}

.pause-btn svg {
  width: 22px;
  height: 22px;
}

.stage-body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.stage-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}

/*
 * 呼吸球中心层不拦截指针事件,保证其下画布交互不受干扰
 */
.breath-center {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  pointer-events: none;
}

/*
 * 呼吸球是核心游戏反馈:尺寸与形变每帧由内联样式驱动,不参与 CSS 过渡
 */
.breath-orb {
  width: 140px;
  height: 140px;
  border-radius: var(--radius-full);
  background: radial-gradient(circle at 35% 30%, var(--color-secondary), var(--color-primary));
  will-change: transform;
}

.command-text {
  margin: var(--space-5) 0 0;
  font-family: var(--font-display);
  font-size: 44px;
  font-weight: 700;
  line-height: 1;
}

.countdown-number {
  margin: var(--space-2) 0 0;
  font-family: var(--font-display);
  font-size: 20px;
  color: var(--color-muted-foreground);
}

.pause-mask {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--color-background) 72%, transparent);
}

.pause-card {
  width: min(320px, 100%);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-5);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
}

.pause-title {
  margin: 0 0 var(--space-2);
  text-align: center;
  font-size: 20px;
  font-weight: 700;
}

.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
  background: color-mix(in srgb, var(--color-background) 78%, transparent);
}

.modal-card {
  width: min(360px, 100%);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-6) var(--space-5);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
}

.modal-title {
  margin: 0;
  font-size: 20px;
}

.summary-count {
  margin: 0;
  font-family: var(--font-display);
  font-size: 40px;
  font-weight: 700;
  line-height: 1.15;
  color: var(--color-primary);
}

.summary-duration {
  display: block;
  margin-top: var(--space-1);
  font-family: var(--font-body);
  font-size: 14px;
  color: var(--color-muted-foreground);
}

.summary-row {
  margin: 0;
  font-size: 14px;
  color: var(--color-muted-foreground);
}

.modal-actions {
  display: flex;
  gap: var(--space-3);
  margin-top: var(--space-2);
}

.modal-actions .primary-btn {
  flex: 1;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--duration-base) ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/*
 * 结算模态属装饰性过渡,尊重系统减少动效偏好
 */
@media (prefers-reduced-motion: reduce) {
  .fade-enter-active,
  .fade-leave-active {
    transition: none;
  }
}
</style>
