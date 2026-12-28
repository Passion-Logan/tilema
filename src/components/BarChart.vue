<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DailyPoint } from '@/types'

const props = defineProps<{
  /** 数据点序列(升序,以今天收尾,缺失日补零) */
  points: DailyPoint[]
  /** 每日目标次数,用于参考线与达标判定口径展示 */
  goal: number
}>()

/*
 * 图表坐标系的高度与内边距约定:
 * 宽度随数据密度自适应,因此独立计算,字号基于同一坐标系书写
 */
const CHART_HEIGHT = 220
const PAD_TOP = 18
const PAD_BOTTOM = 34
const PAD_SIDE = 6

/*
 * 当前展示悬浮提示的柱下标,空值代表未激活
 */
const activeIndex = ref<number | null>(null)

/**
 * 判定是否拥有可绘制的训练数据:全部为零时切换为空状态展示
 */
const hasData = computed(() => props.points.some((point) => point.count > 0))

const viewWidth = computed(() => Math.max(props.points.length * 24, 320))

const plotWidth = computed(() => viewWidth.value - PAD_SIDE * 2)

const plotHeight = computed(() => CHART_HEIGHT - PAD_TOP - PAD_BOTTOM)

/**
 * 纵轴上界:取数据峰值与目标值的较大者,保证目标参考线始终落在绘图区内
 */
const maxCount = computed(() => {
  const peak = props.points.reduce((acc, point) => Math.max(acc, point.count), 0)
  return Math.max(peak, props.goal, 1)
})

/**
 * 计算全部柱体的绘制几何:横轴均分槽位、视觉柱居中放置,高度按上界归一
 * 同时产出整列槽位的命中矩形几何,承载交互与无障碍语义,视觉柱仅负责展示
 */
const bars = computed(() => {
  const total = props.points.length
  if (total === 0) {
    return []
  }
  const slot = plotWidth.value / total
  const barWidth = Math.min(slot * 0.62, 20)
  const baseY = PAD_TOP + plotHeight.value
  return props.points.map((point, index) => {
    const height =
      point.count > 0
        ? Math.max((point.count / maxCount.value) * plotHeight.value, 3)
        : 0
    return {
      ...point,
      x: PAD_SIDE + index * slot + (slot - barWidth) / 2,
      y: baseY - height,
      width: barWidth,
      height,
      cx: PAD_SIDE + index * slot + slot / 2,
      slotX: PAD_SIDE + index * slot,
      slotWidth: slot,
    }
  })
})

/**
 * 目标参考线的纵坐标:目标值以上界归一映射到绘图区高度内
 */
const goalLineY = computed(
  () => PAD_TOP + plotHeight.value * (1 - props.goal / maxCount.value),
)

/**
 * 稀疏横轴标签:约每 7 天标注一次,首标签左对齐避免越出坐标系
 */
const axisLabels = computed(() => {
  const result: Array<{ key: number; x: number; anchor: string; label: string }> = []
  bars.value.forEach((bar, index) => {
    if (index % 7 !== 0) {
      return
    }
    result.push({
      key: index,
      x: index === 0 ? PAD_SIDE + 2 : bar.cx,
      anchor: index === 0 ? 'start' : 'middle',
      label: bar.date.slice(5),
    })
  })
  return result
})

/**
 * 当前悬浮提示命中的数据点,未激活时为空
 */
const activePoint = computed(() => {
  if (activeIndex.value === null) {
    return null
  }
  return bars.value[activeIndex.value] ?? null
})

/**
 * 悬浮提示的水平定位:跟随命中柱的中心,以容器百分比表达
 */
const tipStyle = computed(() => {
  if (activeIndex.value === null) {
    return {}
  }
  const ratio = (activeIndex.value + 0.5) / Math.max(props.points.length, 1)
  return { left: `${ratio * 100}%` }
})

/**
 * 激活指定柱的悬浮提示
 */
function showTip(index: number): void {
  activeIndex.value = index
}

/**
 * 关闭悬浮提示
 */
function hideTip(): void {
  activeIndex.value = null
}

/**
 * 生成单根柱的无障碍描述,达标状态以文字传达而非仅依赖颜色
 */
function barAria(point: DailyPoint): string {
  return `${point.date} 完成 ${point.count} 次,${point.isGoalMet ? '已达标' : '未达标'}`
}
</script>

<template>
  <div class="chart-wrap">
    <div v-if="!hasData" class="chart-empty">还没有训练记录</div>
    <div v-else class="chart-canvas">
      <svg
        class="chart-svg"
        :viewBox="`0 0 ${viewWidth} ${CHART_HEIGHT}`"
        role="img"
        aria-label="每日训练次数柱状图,横轴为日期,纵轴为次数"
      >
        <line
          class="goal-line"
          :x1="PAD_SIDE"
          :y1="goalLineY"
          :x2="viewWidth - PAD_SIDE"
          :y2="goalLineY"
          stroke-dasharray="5 5"
        />
        <text :x="PAD_SIDE + 2" :y="goalLineY - 6" class="goal-label">目标</text>
        <line
          class="axis-line"
          :x1="PAD_SIDE"
          :y1="PAD_TOP + plotHeight"
          :x2="viewWidth - PAD_SIDE"
          :y2="PAD_TOP + plotHeight"
        />
        <g v-for="(bar, index) in bars" :key="bar.date" class="bar-group">
          <rect
            class="bar-rect"
            :class="{ 'bar-met': bar.isGoalMet }"
            :x="bar.x"
            :y="bar.y"
            :width="bar.width"
            :height="bar.height"
            :rx="Math.min(4, bar.width / 2)"
          />
          <circle
            v-if="bar.isToday"
            class="today-dot"
            :cx="bar.cx"
            :cy="PAD_TOP + plotHeight + 7"
            r="3"
          />
          <rect
            class="hit-rect"
            :x="bar.slotX"
            :y="PAD_TOP"
            :width="bar.slotWidth"
            :height="plotHeight"
            fill="transparent"
            tabindex="0"
            role="img"
            :aria-label="barAria(bar)"
            @pointerenter="showTip(index)"
            @pointerleave="hideTip()"
            @focus="showTip(index)"
            @blur="hideTip()"
            @click="showTip(index)"
          />
        </g>
        <text
          v-for="item in axisLabels"
          :key="item.key"
          class="axis-text"
          :x="item.x"
          :y="CHART_HEIGHT - 12"
          :text-anchor="item.anchor"
        >
          {{ item.label }}
        </text>
      </svg>
      <div
        v-if="activePoint"
        class="chart-tip"
        :class="{
          'tip-first': activeIndex === 0,
          'tip-last': activeIndex === bars.length - 1,
        }"
        :style="tipStyle"
        role="status"
      >
        <span class="tip-date">{{ activePoint.date }}</span>
        <span class="tip-count">{{ activePoint.count }} 次</span>
        <span class="tip-state" :class="{ met: activePoint.isGoalMet }">
          {{ activePoint.isGoalMet ? '已达标' : '未达标' }}
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chart-wrap {
  width: 100%;
}

/*
 * 无数据时的居中空状态,以虚线框保留图表卡片的占位感
 */
.chart-empty {
  min-height: 160px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-muted-foreground);
  font-size: 14px;
}

.chart-canvas {
  position: relative;
}

/*
 * 画布宽度 100% 拉伸、高度按 viewBox 比例自适应,保证提示定位与柱体几何一致
 */
.chart-svg {
  display: block;
  width: 100%;
  height: auto;
}

/*
 * 视觉柱保持纯展示:悬停与聚焦反馈由命中矩形经分组选择器传导到视觉柱
 */
.bar-rect {
  fill: var(--color-primary);
  transition: opacity var(--duration-fast) ease;
}

.bar-group:hover .bar-rect {
  opacity: 0.75;
}

/*
 * 达标日改用成功绿描边高亮,与未达标的主橙填充形成语义区分
 */
.bar-met {
  fill: color-mix(in srgb, var(--color-accent) 28%, transparent);
  stroke: var(--color-accent);
  stroke-width: 1.5;
}

/*
 * 命中矩形承载全部交互:透明填充覆盖整列槽位,相邻列间隙按槽位边界自然划分;
 * 键盘聚焦以整列描边环示意,描边独立于全局焦点环以覆盖半透明命中区
 */
.hit-rect:focus-visible {
  stroke: var(--color-ring);
  stroke-width: 1.5;
  outline: none;
}

.goal-line {
  stroke: color-mix(in srgb, var(--color-foreground) 40%, transparent);
}

.goal-label {
  fill: var(--color-muted-foreground);
  font-size: 15px;
}

.axis-line {
  stroke: var(--color-border);
}

.axis-text {
  fill: var(--color-muted-foreground);
  font-size: 15px;
}

.today-dot {
  fill: var(--color-primary);
}

/*
 * 悬浮提示:HTML 层叠在画布之上,首尾柱切换对齐方向防止溢出卡片
 */
.chart-tip {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  background: var(--color-surface-raised);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow-card);
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
}

.tip-first {
  transform: none;
}

.tip-last {
  transform: translateX(-100%);
}

.tip-date {
  color: var(--color-muted-foreground);
}

.tip-count {
  color: var(--color-foreground);
  font-weight: 700;
}

.tip-state {
  color: var(--color-muted-foreground);
}

.tip-state.met {
  color: var(--color-accent);
}
</style>
