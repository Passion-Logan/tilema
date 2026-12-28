/**
 * 展示层共享的文案格式化工具
 * 仅承载纯函数,不持有任何状态与副作用
 */
import type { RhythmMode } from '@/types'
import { RHYTHM_REGISTRY } from '@/types'

/**
 * 将节奏时长毫秒值格式化为简洁秒文案:整秒直接展示,非整秒保留一位小数
 * 约束:仅服务于节奏时长展示口径,不承担一般时长的格式化职责
 */
export function formatSecondsText(ms: number): string {
  const seconds = ms / 1000
  return Number.isInteger(seconds) ? `${seconds}` : seconds.toFixed(1)
}

/**
 * 拼装节奏模式的时长说明文案
 * 约束:时长配置一律取自节奏注册表这一唯一权威来源,禁止视图层各自硬编码
 */
export function rhythmDurationText(mode: RhythmMode): string {
  const config = RHYTHM_REGISTRY[mode]
  const contract = formatSecondsText(config.contractMs)
  const relax = formatSecondsText(config.relaxMs)
  return `收缩${contract}秒 · 放松${relax}秒`
}
