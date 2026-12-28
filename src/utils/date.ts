/**
 * 日期工具:训练记录按本地日期归档,所有口径基于本地时区
 */

/**
 * 将日期转为本地日期键,格式 YYYY-MM-DD
 */
export function toDateKey(d: Date): string {
  const year = d.getFullYear()
  const month = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 在给定日期上加减整天数,返回新对象且不修改入参
 */
export function addDays(d: Date, delta: number): Date {
  const result = new Date(d)
  result.setDate(result.getDate() + delta)
  return result
}

/**
 * 生成以今天收尾的日期键序列(升序,长度为 days)
 */
export function recentDateKeys(days: number): string[] {
  const today = new Date()
  const keys: string[] = []
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    keys.push(toDateKey(addDays(today, -offset)))
  }
  return keys
}
