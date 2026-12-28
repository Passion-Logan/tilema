<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 进度值,有效范围 0-1,越界值会被钳制 */
    value: number
    /** 环形直径(像素) */
    size?: number
    /** 描边宽度(像素) */
    strokeWidth?: number
  }>(),
  { size: 120, strokeWidth: 10 },
)

/*
 * 渐变标识要求组件内唯一:
 * 多实例并存时各自生成随机后缀,避免引用到他人的渐变定义
 */
const gradientId = `ring-gradient-${Math.random().toString(36).slice(2, 8)}`

/**
 * 钳制进度值到 0-1,防止负数与超界值破坏描边几何
 */
const clampedValue = computed(() => Math.min(1, Math.max(0, props.value)))

const center = computed(() => props.size / 2)

const radius = computed(() => (props.size - props.strokeWidth) / 2)

const circumference = computed(() => 2 * Math.PI * radius.value)

/**
 * 进度弧偏移量:值越大偏移越小,弧可见部分越长
 */
const dashOffset = computed(() => circumference.value * (1 - clampedValue.value))

const percent = computed(() => Math.round(clampedValue.value * 100))
</script>

<template>
  <div class="ring-wrap">
    <svg
      :width="size"
      :height="size"
      :viewBox="`0 0 ${size} ${size}`"
      role="progressbar"
      :aria-valuenow="percent"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-label="`进度 ${percent}%`"
    >
      <defs>
        <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style="stop-color: var(--color-secondary)" />
          <stop offset="100%" style="stop-color: var(--color-primary)" />
        </linearGradient>
      </defs>
      <g :transform="`rotate(-90 ${center} ${center})`">
        <circle
          :cx="center"
          :cy="center"
          :r="radius"
          fill="none"
          :stroke-width="strokeWidth"
          :style="{ stroke: 'var(--color-surface-raised)' }"
        />
        <circle
          class="ring-progress"
          :cx="center"
          :cy="center"
          :r="radius"
          fill="none"
          stroke-linecap="round"
          :stroke-width="strokeWidth"
          :stroke-dasharray="circumference"
          :stroke-dashoffset="dashOffset"
          :style="{ stroke: `url(#${gradientId})` }"
        />
      </g>
    </svg>
    <div class="ring-center">
      <slot />
    </div>
  </div>
</template>

<style scoped>
/*
 * 外层负责定形与居中,中心插槽覆盖在圆环圆心区域
 */
.ring-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ring-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

/*
 * 进度弧走 CSS 过渡,数值变化时获得平滑的环形生长观感
 */
.ring-progress {
  transition: stroke-dashoffset var(--duration-base) ease;
}
</style>
