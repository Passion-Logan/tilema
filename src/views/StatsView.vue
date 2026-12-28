<script setup lang="ts">
import { computed } from 'vue'
import BarChart from '@/components/BarChart.vue'
import ProgressRing from '@/components/ProgressRing.vue'
import { useRecords } from '@/composables/useRecords'
import { useSettings } from '@/composables/useSettings'

const { settings } = useSettings()

const { records, todayCount, streakDays, totalAllTime, bestDay, recentPoints } = useRecords()

/*
 * 图表数据源:最近 30 天按日聚合,缺失日由状态层补零
 */
const chartPoints = recentPoints(30)

/**
 * 今日进度值:目标值至少为 1,避免极端数据下出现除零
 */
const todayProgress = computed(() => {
  return todayCount.value / Math.max(settings.value.dailyGoal, 1)
})

/**
 * 累计总场次:对全部每日记录的会话数求和
 */
const totalSessions = computed(() => {
  return records.value.reduce((sum, record) => sum + record.sessions, 0)
})

/**
 * 累计训练净时长:对全部每日记录的训练毫秒数求和
 */
const totalDurationMs = computed(() => {
  return records.value.reduce((sum, record) => sum + record.durationMs, 0)
})

/**
 * 最佳单日完成次数,无任何记录时回落为 0
 */
const bestDayCount = computed(() => {
  return bestDay.value?.count ?? 0
})

/**
 * 今日是否已完成训练,用于连续打卡卡的副文案切换
 */
const practicedToday = computed(() => {
  return todayCount.value > 0
})

/**
 * 将毫秒时长人性化:整小时仅展示小时,剩余分钟拼接在后
 */
function formatLongDuration(ms: number): string {
  const totalMinutes = Math.floor(ms / 60000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) {
    return `${minutes} 分钟`
  }
  if (minutes === 0) {
    return `${hours} 小时`
  }
  return `${hours} 小时 ${minutes} 分钟`
}
</script>

<template>
  <section class="stats-view">
    <h1 class="page-title">训练统计</h1>
    <p v-if="records.length === 0" class="empty-hint">
      还没有训练记录,先去训练页完成第一组吧
    </p>

    <div class="card today-card">
      <h2 class="card-title">今日进度</h2>
      <ProgressRing :value="todayProgress">
        <span class="ring-number">{{ todayCount }}</span>
      </ProgressRing>
      <p class="today-caption">今日 / 目标 {{ settings.dailyGoal }} 次</p>
    </div>

    <div class="card streak-card">
      <h2 class="card-title">连续打卡</h2>
      <p class="streak-number">
        {{ streakDays }}<span class="streak-unit">天</span>
      </p>
      <p class="streak-caption">
        {{ practicedToday ? '今日已完成训练,继续保持' : '今日还未训练,动起来吧' }}
      </p>
    </div>

    <div class="card chart-card">
      <h2 class="card-title">近 30 天趋势</h2>
      <BarChart :points="chartPoints" :goal="settings.dailyGoal" />
    </div>

    <div class="card summary-card">
      <h2 class="card-title">累计汇总</h2>
      <dl class="summary-grid">
        <div class="summary-item">
          <dt>累计总次数</dt>
          <dd>{{ totalAllTime }}</dd>
        </div>
        <div class="summary-item">
          <dt>累计训练时长</dt>
          <dd>{{ formatLongDuration(totalDurationMs) }}</dd>
        </div>
        <div class="summary-item">
          <dt>最佳单日</dt>
          <dd>{{ bestDayCount }} 次</dd>
        </div>
        <div class="summary-item">
          <dt>总场次</dt>
          <dd>{{ totalSessions }}</dd>
        </div>
      </dl>
    </div>
  </section>
</template>

<style scoped>
/*
 * 统计页内容列:居中限宽,纵向堆叠各信息卡
 */
.stats-view {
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

/*
 * 无任何记录时的引导文案,是图表空态之外的页面级兜底
 */
.empty-hint {
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: 14px;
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
  font-size: 15px;
  font-weight: 500;
  color: var(--color-muted-foreground);
}

.today-card {
  align-items: center;
}

.ring-number {
  font-family: var(--font-display);
  font-size: 34px;
  font-weight: 700;
  line-height: 1;
}

.today-caption {
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: 14px;
}

.streak-card {
  align-items: center;
  text-align: center;
}

.streak-number {
  margin: 0;
  font-family: var(--font-display);
  font-size: 48px;
  font-weight: 700;
  line-height: 1;
  color: var(--color-accent);
}

.streak-unit {
  margin-left: var(--space-1);
  font-size: 16px;
  color: var(--color-muted-foreground);
}

.streak-caption {
  margin: 0;
  font-size: 14px;
  color: var(--color-muted-foreground);
}

.summary-grid {
  margin: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-4) var(--space-3);
}

.summary-item dt {
  font-size: 13px;
  color: var(--color-muted-foreground);
  margin-bottom: var(--space-1);
}

.summary-item dd {
  margin: 0;
  font-family: var(--font-display);
  font-size: 24px;
  font-weight: 700;
}
</style>
