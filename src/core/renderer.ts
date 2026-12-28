/**
 * Canvas 渲染器:单列轨道节奏画面
 * 纯函数式绘制,不持有跨帧可变状态,每帧画面完全由 RenderFrame 数据推导
 */
import type { CanvasRenderer, EngineSnapshot, NoteView, RenderFrame } from '@/types'

/** 主橙(与 tokens.css 的 --color-primary 同源):音符与判定线主色 */
const COLOR_PRIMARY = '#F97316'
/** 次橙(与 tokens.css 的 --color-secondary 同源):音符头渐变起点 */
const COLOR_SECONDARY = '#FB923C'
/** 背景深板岩色(与 tokens.css 的 --color-background 同源):全屏底色 */
const COLOR_BACKGROUND = '#1F2937'
/** 面板色(与 tokens.css 的 --color-surface 同源):轨道底色 */
const COLOR_PANEL = '#313742'
/** 成功绿(与 tokens.css 的 --color-accent 同源):完成徽标 */
const COLOR_SUCCESS = '#22C55E'
/** 前景色(与 tokens.css 的 --color-foreground 同源):倒计时数字 */
const COLOR_FOREGROUND = '#F8FAFC'
/** 边线色(与 tokens.css 的 --color-border 同源):轨道两侧描边 */
const COLOR_BORDER = '#374151'

/** 背景纵深渐变的顶部亮色 */
const BG_TOP_LIGHT = 'rgba(255, 255, 255, 0.05)'
/** 背景纵深渐变的中段透明色 */
const BG_MID_CLEAR = 'rgba(255, 255, 255, 0)'
/** 背景纵深渐变的底部暗色 */
const BG_BOTTOM_DARK = 'rgba(0, 0, 0, 0.38)'
/** 轨道聚光带在判定线附近的峰值色 */
const LANE_GLOW_PEAK = 'rgba(249, 115, 22, 0.07)'
/** 轨道聚光带在判定线下方的余晖色 */
const LANE_GLOW_FADE = 'rgba(249, 115, 22, 0.02)'
/** 长条尾端色:完全透明的主橙 */
const BAR_TAIL = 'rgba(249, 115, 22, 0)'
/** 长条中段色:半透明次橙 */
const BAR_MID = 'rgba(251, 146, 60, 0.42)'
/** 长条头端色:高不透明度主橙 */
const BAR_HEAD = 'rgba(249, 115, 22, 0.72)'

/** 音符下落前瞻窗口(毫秒):音符从轨道顶端滑到判定线的总时长 */
const LOOKAHEAD_MS = 2200
/** 判定线的相对高度(0 到 1) */
const JUDGE_RATIO = 0.82
/** 轨道宽度(逻辑像素) */
const LANE_WIDTH = 120
/** 音符与轨道边缘的内缩(逻辑像素) */
const LANE_INSET = 12
/** 音符头高度(逻辑像素) */
const NOTE_HEAD_H = 44
/** 音符头圆角半径(逻辑像素) */
const NOTE_HEAD_RADIUS = 12
/** 音符头外发光强度(逻辑像素) */
const NOTE_HEAD_GLOW = 16
/** 音符头越过判定线后的渐隐尾巴(毫秒) */
const FADE_TAIL_MS = 400
/** 判定线向轨道两侧的延伸(逻辑像素) */
const JUDGE_EXTEND = 16
/** 判定线基础线宽(逻辑像素) */
const JUDGE_WIDTH_BASE = 3
/** 收缩脉冲追加的线宽(逻辑像素) */
const JUDGE_WIDTH_PULSE = 3
/** 判定线基础光晕(逻辑像素) */
const JUDGE_BLUR_BASE = 10
/** 收缩脉冲追加的光晕(逻辑像素) */
const JUDGE_BLUR_PULSE = 16
/** 判定线基础不透明度 */
const JUDGE_ALPHA_BASE = 0.9
/** 收缩脉冲追加的不透明度 */
const JUDGE_ALPHA_PULSE = 0.1
/** 倒计时数字字号(逻辑像素) */
const COUNTDOWN_FONT_SIZE = 120
/** 倒计时数字与完成徽标的中心相对高度 */
const OVERLAY_CENTER_RATIO = 0.42
/** 倒计时数字每秒内的最大收缩比例 */
const COUNTDOWN_PULSE = 0.12
/** 完成徽标字号(逻辑像素) */
const FINISH_FONT_SIZE = 30
/** 显示字体栈(与 tokens.css 的 --font-display 同源) */
const FONT_DISPLAY = 'Barlow Condensed, PingFang SC, Microsoft YaHei, sans-serif'

/**
 * 将数值钳制到 0 到 1 区间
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
 * 计算轨道左缘 x 坐标:取整对齐物理像素,保证两侧描边稳定不抖
 */
function laneX(w: number): number {
  return Math.round((w - LANE_WIDTH) / 2)
}

/**
 * 将会话时间戳映射为纵向坐标:剩余整 2200 毫秒时贴轨道顶端,抵达判定线时刻恰落在线上
 * 约束:仅做下界钳制,音符头越过判定线后继续下落,退场交由渐隐处理
 */
function timelineY(h: number, elapsedMs: number, atMs: number): number {
  const remain = atMs - elapsedMs
  const progress = 1 - remain / LOOKAHEAD_MS
  if (progress <= 0) {
    return 0
  }
  return progress * h * JUDGE_RATIO
}

/**
 * 将主橙向白色按比例插值:用于收缩相位的判定线加亮
 */
function mixJudgeColor(ratio: number): string {
  const r = Math.round(249 + (255 - 249) * ratio)
  const g = Math.round(115 + (255 - 115) * ratio)
  const b = Math.round(22 + (255 - 22) * ratio)
  return `rgb(${r}, ${g}, ${b})`
}

/**
 * 构造圆角矩形路径:只建路径不落笔,由调用方决定填充或描边
 */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rectW: number,
  rectH: number,
  r: number,
): void {
  const radius = Math.min(r, rectW / 2, rectH / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + rectW - radius, y)
  ctx.arcTo(x + rectW, y, x + rectW, y + radius, radius)
  ctx.lineTo(x + rectW, y + rectH - radius)
  ctx.arcTo(x + rectW, y + rectH, x + rectW - radius, y + rectH, radius)
  ctx.lineTo(x + radius, y + rectH)
  ctx.arcTo(x, y + rectH, x, y + rectH - radius, radius)
  ctx.lineTo(x, y + radius)
  ctx.arcTo(x, y, x + radius, y, radius)
  ctx.closePath()
}

/**
 * 绘制背景:深板岩底色叠加纵向明暗渐变,顶部微亮底部压暗,营造纵深
 */
function drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = COLOR_BACKGROUND
  ctx.fillRect(0, 0, w, h)
  const grad = ctx.createLinearGradient(0, 0, 0, h)
  grad.addColorStop(0, BG_TOP_LIGHT)
  grad.addColorStop(0.45, BG_MID_CLEAR)
  grad.addColorStop(1, BG_BOTTOM_DARK)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)
}

/**
 * 绘制单列轨道:面板底色、内部聚光光带与两侧细描边,描边做半像素偏移保持锐利
 */
function drawLane(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const x = laneX(w)
  ctx.fillStyle = COLOR_PANEL
  ctx.fillRect(x, 0, LANE_WIDTH, h)
  const glow = ctx.createLinearGradient(0, 0, 0, h)
  glow.addColorStop(0, BAR_TAIL)
  glow.addColorStop(JUDGE_RATIO - 0.03, LANE_GLOW_PEAK)
  glow.addColorStop(JUDGE_RATIO + 0.03, LANE_GLOW_FADE)
  glow.addColorStop(1, BAR_TAIL)
  ctx.fillStyle = glow
  ctx.fillRect(x, 0, LANE_WIDTH, h)
  ctx.strokeStyle = COLOR_BORDER
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x + 0.5, 0)
  ctx.lineTo(x + 0.5, h)
  ctx.moveTo(x + LANE_WIDTH - 0.5, 0)
  ctx.lineTo(x + LANE_WIDTH - 0.5, h)
  ctx.stroke()
}

/**
 * 绘制判定线:横向发光线,收缩相位随进度加亮加粗,其余时刻保持常亮
 * 亮度、粗细与光晕全部由当帧快照推导,不持有任何跨帧状态
 */
function drawJudgeLine(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  snapshot: EngineSnapshot,
): void {
  const y = Math.round(h * JUDGE_RATIO) + 0.5
  const x = laneX(w)
  const p = snapshot.isContracting ? clamp01(snapshot.contractProgress) : 0
  ctx.strokeStyle = mixJudgeColor(p)
  ctx.lineWidth = JUDGE_WIDTH_BASE + JUDGE_WIDTH_PULSE * p
  ctx.globalAlpha = JUDGE_ALPHA_BASE + JUDGE_ALPHA_PULSE * p
  ctx.shadowColor = COLOR_PRIMARY
  ctx.shadowBlur = JUDGE_BLUR_BASE + JUDGE_BLUR_PULSE * p
  ctx.beginPath()
  ctx.moveTo(x - JUDGE_EXTEND, y)
  ctx.lineTo(x + LANE_WIDTH + JUDGE_EXTEND, y)
  ctx.stroke()
  ctx.shadowBlur = 0
  ctx.globalAlpha = 1
}

/**
 * 绘制长条主体:纵向渐变自尾端透明过渡到头端亮橙,整体乘以退场不透明度
 */
function drawHoldBar(
  ctx: CanvasRenderingContext2D,
  w: number,
  headY: number,
  tailY: number,
  alpha: number,
): void {
  const x = laneX(w) + LANE_INSET
  const barW = LANE_WIDTH - LANE_INSET * 2
  const grad = ctx.createLinearGradient(0, tailY, 0, headY)
  grad.addColorStop(0, BAR_TAIL)
  grad.addColorStop(0.7, BAR_MID)
  grad.addColorStop(1, BAR_HEAD)
  ctx.globalAlpha = alpha
  ctx.fillStyle = grad
  ctx.fillRect(x, tailY, barW, headY - tailY)
  ctx.globalAlpha = 1
}

/**
 * 绘制音符头:以头端坐标为中心的圆角亮块,纵向主色渐变并带外发光
 */
function drawNoteHead(
  ctx: CanvasRenderingContext2D,
  w: number,
  headY: number,
  alpha: number,
): void {
  const x = laneX(w) + LANE_INSET
  const headW = LANE_WIDTH - LANE_INSET * 2
  const topY = headY - NOTE_HEAD_H / 2
  const grad = ctx.createLinearGradient(0, topY, 0, topY + NOTE_HEAD_H)
  grad.addColorStop(0, COLOR_SECONDARY)
  grad.addColorStop(1, COLOR_PRIMARY)
  ctx.globalAlpha = alpha
  ctx.fillStyle = grad
  ctx.shadowColor = COLOR_PRIMARY
  ctx.shadowBlur = NOTE_HEAD_GLOW
  roundRectPath(ctx, x, topY, headW, NOTE_HEAD_H, NOTE_HEAD_RADIUS)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.globalAlpha = 1
}

/**
 * 绘制单个长条音符:长条主体自尾端渐亮至头端,音符头为带光晕的圆角亮块
 * 退场规则:音符头越过判定线后整体线性渐隐,超出保持时长加渐隐尾巴后不再绘制
 */
function drawNote(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  elapsedMs: number,
  note: NoteView,
): void {
  const passedMs = elapsedMs - note.hitAtMs
  const fadeSpan = note.holdMs + FADE_TAIL_MS
  if (passedMs > fadeSpan) {
    return
  }
  const alpha = passedMs <= 0 ? 1 : clamp01(1 - passedMs / fadeSpan)
  const headY = timelineY(h, elapsedMs, note.hitAtMs)
  const tailY = timelineY(h, elapsedMs, note.hitAtMs + note.holdMs)
  drawHoldBar(ctx, w, headY, tailY, alpha)
  drawNoteHead(ctx, w, headY, alpha)
}

/**
 * 绘制可见音符:跳过尚未进入前瞻窗口的音符,其余交由单音符绘制处理退场
 */
function drawNotes(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  elapsedMs: number,
  notes: NoteView[],
): void {
  for (const note of notes) {
    if (note.hitAtMs - elapsedMs > LOOKAHEAD_MS) {
      continue
    }
    drawNote(ctx, w, h, elapsedMs, note)
  }
}

/**
 * 绘制倒计时数字:超大字号居中,按秒内相位做收缩脉冲,效果完全由时钟读数推导
 */
function drawCountdownNumber(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  snapshot: EngineSnapshot,
): void {
  const secPhase = (snapshot.elapsedMs % 1000) / 1000
  const scale = 1 - COUNTDOWN_PULSE * secPhase
  ctx.save()
  ctx.translate(w / 2, h * OVERLAY_CENTER_RATIO)
  ctx.scale(scale, scale)
  ctx.font = `${COUNTDOWN_FONT_SIZE}px ${FONT_DISPLAY}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = COLOR_FOREGROUND
  ctx.shadowColor = COLOR_PRIMARY
  ctx.shadowBlur = 30
  ctx.fillText(String(snapshot.countdownRemain), 0, 0)
  ctx.restore()
}

/**
 * 绘制完成徽标:成功绿小字居中,光晕克制,保持画面干净
 */
function drawFinishedBadge(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save()
  ctx.font = `600 ${FINISH_FONT_SIZE}px ${FONT_DISPLAY}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = COLOR_SUCCESS
  ctx.shadowColor = COLOR_SUCCESS
  ctx.shadowBlur = 18
  ctx.fillText('完成', w / 2, h * OVERLAY_CENTER_RATIO)
  ctx.restore()
}

/**
 * 绘制阶段叠加物:倒计时字段有效时展示倒计时数字,finished 阶段展示完成徽标
 */
function drawPhaseOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  snapshot: EngineSnapshot,
): void {
  if (snapshot.countdownRemain > 0) {
    drawCountdownNumber(ctx, w, h, snapshot)
    return
  }
  if (snapshot.phase === 'finished') {
    drawFinishedBadge(ctx, w, h)
  }
}

/**
 * 创建 Canvas 渲染器
 * 约束:渲染为纯函数式,全部画面信息由每帧 RenderFrame 携带;resize 由视图层以 ResizeObserver 驱动
 */
export function createCanvasRenderer(canvas: HTMLCanvasElement): CanvasRenderer {
  let view: HTMLCanvasElement | null = canvas
  let ctx2d: CanvasRenderingContext2D | null = canvas.getContext('2d')

  /**
   * 依据容器客户端尺寸与设备像素比重设画布物理尺寸
   * 约束:容器 0 尺寸(未布局或隐藏)时安全跳过并保留旧物理尺寸
   */
  function resize(): void {
    if (!view) {
      return
    }
    const cssW = view.clientWidth
    const cssH = view.clientHeight
    if (cssW <= 0 || cssH <= 0) {
      return
    }
    const dpr = window.devicePixelRatio || 1
    view.width = Math.round(cssW * dpr)
    view.height = Math.round(cssH * dpr)
  }

  /**
   * 渲染一帧:开头全清画布,按背景、轨道、判定线、音符、叠加物顺序绘制
   * 约束:idle 与 finished 阶段不绘制音符,保持静态待机画面
   */
  function render(frame: RenderFrame): void {
    if (!view || !ctx2d) {
      return
    }
    const cssW = view.clientWidth
    const cssH = view.clientHeight
    if (cssW <= 0 || cssH <= 0 || view.width <= 0 || view.height <= 0) {
      return
    }
    const ctx = ctx2d
    ctx.setTransform(view.width / cssW, 0, 0, view.height / cssH, 0, 0)
    ctx.clearRect(0, 0, cssW, cssH)
    drawBackground(ctx, cssW, cssH)
    drawLane(ctx, cssW, cssH)
    drawJudgeLine(ctx, cssW, cssH, frame.snapshot)
    if (frame.snapshot.phase !== 'idle' && frame.snapshot.phase !== 'finished') {
      drawNotes(ctx, cssW, cssH, frame.snapshot.elapsedMs, frame.notes)
    }
    drawPhaseOverlay(ctx, cssW, cssH, frame.snapshot)
  }

  /**
   * 释放资源:清空画布与上下文引用,契约方法保留,后续调用安全返回
   */
  function dispose(): void {
    view = null
    ctx2d = null
  }

  return { resize, render, dispose }
}
