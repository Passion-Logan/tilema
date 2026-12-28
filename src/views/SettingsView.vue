<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { RHYTHM_ORDER, RHYTHM_REGISTRY } from '@/types'
import type { RhythmMode } from '@/types'
import { useRecords } from '@/composables/useRecords'
import { useSettings } from '@/composables/useSettings'
import { useModalFocus } from '@/composables/useModalFocus'
import { rhythmDurationText } from '@/utils/format'

const { settings, updateSettings } = useSettings()
const { clearAllRecords } = useRecords()

const showConfirm = ref(false)
const clearedTip = ref(false)
const confirmCardEl = ref<HTMLDivElement | null>(null)

/*
 * 行内提示的自动消失定时器句柄,组件卸载时同步清理
 */
let clearedTimer = 0

/**
 * 每日目标步进:按步长 10 调整并钳制在 10-1000 区间
 */
function stepGoal(delta: number): void {
  const next = Math.min(1000, Math.max(10, settings.value.dailyGoal + delta))
  if (next !== settings.value.dailyGoal) {
    updateSettings({ dailyGoal: next })
  }
}

/**
 * 更新默认节奏选择并立即持久化
 */
function chooseRhythm(mode: RhythmMode): void {
  if (settings.value.defaultRhythm !== mode) {
    updateSettings({ defaultRhythm: mode })
  }
}

/**
 * 切换训练音效开关
 */
function toggleSound(): void {
  updateSettings({ soundEnabled: !settings.value.soundEnabled })
}

/**
 * 打开清除记录的二次确认模态
 */
function openConfirm(): void {
  showConfirm.value = true
}

/**
 * 取消清除并关闭确认模态
 */
function cancelClear(): void {
  showConfirm.value = false
}

/**
 * 确认清除全部记录并展示行内结果提示
 * 提示 3 秒后自动消失,重复操作时重置计时
 */
function confirmClear(): void {
  clearAllRecords()
  showConfirm.value = false
  clearedTip.value = true
  window.clearTimeout(clearedTimer)
  clearedTimer = window.setTimeout(() => {
    clearedTip.value = false
  }, 3000)
}

/*
 * 确认模态焦点管理:出现时移焦到「取消」按钮,Escape 触发取消,
 * 关闭后焦点归还到激活前元素;「清除全部训练记录」按钮是模态唯一入口,
 * 激活前焦点必然落在其上,归还快照即完成对它的焦点归还
 */
useModalFocus({
  container: confirmCardEl,
  active: showConfirm,
  onClose: cancelClear,
})

onBeforeUnmount(() => {
  window.clearTimeout(clearedTimer)
})
</script>

<template>
  <section class="settings-view">
    <h1 class="page-title">设置</h1>

    <section class="card">
      <h2 class="card-title">每日目标</h2>
      <p class="card-hint">每天计划完成的训练次数,达成后即可延续连续打卡</p>
      <div class="stepper">
        <button
          type="button"
          class="step-btn"
          :disabled="settings.dailyGoal <= 10"
          aria-label="每日目标减少 10 次"
          @click="stepGoal(-10)"
        >
          −
        </button>
        <output class="goal-value" aria-live="polite">{{ settings.dailyGoal }} 次</output>
        <button
          type="button"
          class="step-btn"
          :disabled="settings.dailyGoal >= 1000"
          aria-label="每日目标增加 10 次"
          @click="stepGoal(10)"
        >
          +
        </button>
      </div>
    </section>

    <section class="card">
      <h2 class="card-title">默认节奏</h2>
      <p class="card-hint">进入训练页时默认选中的节奏模式</p>
      <div class="rhythm-list" role="radiogroup" aria-label="默认节奏">
        <button
          v-for="mode in RHYTHM_ORDER"
          :key="mode"
          type="button"
          class="rhythm-card"
          :class="{ active: settings.defaultRhythm === mode }"
          role="radio"
          :aria-checked="settings.defaultRhythm === mode"
          @click="chooseRhythm(mode)"
        >
          <span class="rhythm-label">{{ RHYTHM_REGISTRY[mode].label }}</span>
          <span class="rhythm-desc">{{ RHYTHM_REGISTRY[mode].description }}</span>
          <span class="rhythm-time">{{ rhythmDurationText(mode) }}</span>
        </button>
      </div>
    </section>

    <section class="card">
      <div class="sound-head">
        <div class="sound-copy">
          <h2 class="card-title">训练音效</h2>
          <p class="card-hint">倒计时与节奏提示音,训练时建议开启以稳定节奏</p>
        </div>
        <button
          type="button"
          role="switch"
          class="sound-switch"
          :aria-checked="settings.soundEnabled"
          aria-label="训练音效开关"
          @click="toggleSound"
        >
          <span class="switch-track" aria-hidden="true">
            <span class="switch-thumb"></span>
          </span>
        </button>
      </div>
    </section>

    <section class="danger-card">
      <h2 class="danger-title">数据管理</h2>
      <p class="card-hint">清除后所有训练记录与统计将无法恢复,请谨慎操作</p>
      <button type="button" class="danger-btn" @click="openConfirm">清除全部训练记录</button>
      <p v-if="clearedTip" class="cleared-tip" role="status">已清除</p>
    </section>

    <Transition name="fade">
      <div v-if="showConfirm" class="modal-mask">
        <div
          ref="confirmCardEl"
          class="modal-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
        >
          <h3 id="confirm-title" class="modal-title">确认清除全部记录?</h3>
          <p class="modal-text">该操作不可恢复,将删除全部每日训练记录与统计数据。</p>
          <div class="modal-actions">
            <button type="button" class="ghost-btn" @click="cancelClear">取消</button>
            <button type="button" class="danger-btn" @click="confirmClear">确认清除</button>
          </div>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
/*
 * 设置页内容列:居中限宽,纵向堆叠各设置卡
 */
.settings-view {
  width: 100%;
  max-width: 520px;
  margin: 0 auto;
  padding: var(--space-5) var(--space-4) var(--space-6);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.page-title {
  font-family: var(--font-display);
  font-size: 30px;
  margin: 0;
}

.card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: var(--space-5) var(--space-4);
  box-shadow: var(--shadow-card);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.card-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.card-hint {
  margin: 0;
  font-size: 13px;
  color: var(--color-muted-foreground);
}

.stepper {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
}

.step-btn {
  width: 48px;
  height: 48px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-raised);
  color: var(--color-foreground);
  font-size: 22px;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) ease,
    opacity var(--duration-fast) ease;
}

.step-btn:hover:not(:disabled) {
  border-color: var(--color-primary);
}

.step-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.goal-value {
  min-width: 96px;
  text-align: center;
  font-family: var(--font-display);
  font-size: 26px;
  font-weight: 700;
}

.rhythm-list {
  display: grid;
  gap: var(--space-3);
}

/*
 * 节奏单选卡与训练页保持同一视觉语言,单选语义由 aria 表达
 */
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

/*
 * 音效卡:说明与开关左右分布,开关触控区域覆盖整块轨道
 */
.sound-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.sound-copy {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.sound-switch {
  background: none;
  border: none;
  padding: var(--space-2);
  cursor: pointer;
}

.switch-track {
  display: block;
  position: relative;
  width: 48px;
  height: 28px;
  border-radius: var(--radius-full);
  background: var(--color-border);
  transition: background var(--duration-fast) ease;
}

.switch-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 22px;
  height: 22px;
  border-radius: var(--radius-full);
  background: var(--color-foreground);
  transition:
    transform var(--duration-fast) ease,
    background var(--duration-fast) ease;
}

.sound-switch[aria-checked='true'] .switch-track {
  background: var(--color-primary);
}

.sound-switch[aria-checked='true'] .switch-thumb {
  transform: translateX(20px);
  background: var(--color-on-primary);
}

/*
 * 危险区:红描边与主界面明确隔离,强调操作的不可逆性
 * 文字一律用深底危险前景色保证对比度,红本体仅保留给描边与悬停底色
 */
.danger-card {
  margin-top: var(--space-5);
  background: var(--color-surface);
  border: 2px solid var(--color-destructive);
  border-radius: var(--radius-md);
  padding: var(--space-5) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.danger-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--color-destructive-foreground);
}

.danger-btn {
  min-height: 48px;
  border: 1px solid var(--color-destructive);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-destructive-foreground);
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--duration-fast) ease;
}

.danger-btn:hover {
  background: color-mix(in srgb, var(--color-destructive) 14%, transparent);
}

.cleared-tip {
  margin: 0;
  font-size: 14px;
  color: var(--color-accent);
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
  font-size: 18px;
}

.modal-text {
  margin: 0;
  font-size: 14px;
  color: var(--color-muted-foreground);
}

.modal-actions {
  display: flex;
  gap: var(--space-3);
  margin-top: var(--space-2);
}

.modal-actions .danger-btn {
  flex: 1;
}

.ghost-btn {
  min-height: 48px;
  flex: 1;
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

.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--duration-base) ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/*
 * 确认模态属装饰性过渡,尊重系统减少动效偏好
 */
@media (prefers-reduced-motion: reduce) {
  .fade-enter-active,
  .fade-leave-active {
    transition: none;
  }
}
</style>
