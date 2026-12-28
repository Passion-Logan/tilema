/**
 * 本地存储读写封装:统一 JSON 序列化与损坏容错
 * 读写失败(隐私模式、配额超限、数据损坏)时静默降级,不阻断主流程
 */

/**
 * 读取并反序列化本地存储,缺失或损坏时返回 fallback
 */
export function loadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) {
      return fallback
    }
    const parsed = JSON.parse(raw) as T
    if (parsed === null || parsed === undefined) {
      return fallback
    }
    return parsed
  } catch {
    return fallback
  }
}

/**
 * 序列化并写入本地存储
 */
export function saveStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 写入失败静默处理,交由上层重试或降级 */
  }
}
