/**
 * 数学工具:跨模块共享的数值纯函数,收敛各处重复实现
 */

/**
 * 将数值钳制到 0 到 1 区间,防止浮点边缘溢出
 * 约束:小于 0 归 0,大于 1 归 1;NaN 不满足任何比较,按原值透传
 */
export function clamp01(value: number): number {
  if (value < 0) {
    return 0
  }
  if (value > 1) {
    return 1
  }
  return value
}
