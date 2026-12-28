/**
 * 模态对话框焦点管理组合式模块
 * 供视图层的对话框复用:激活移焦、Tab 圈定、Escape 关闭与失活焦点归还
 */
import { nextTick, onScopeDispose, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

/*
 * 焦点圈定的可聚焦元素口径:原生交互控件,排除禁用态与负 tabindex 的兜底容器
 */
const FOCUSABLE_SELECTOR = [
  'a[href]:not([disabled])',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/** useModalFocus 入参约定 */
export interface UseModalFocusOptions {
  /** 对话框容器元素:激活时焦点移入其中,Tab 在其间循环 */
  container: MaybeRefOrGetter<HTMLElement | null>
  /** 激活状态:真值代表对话框可见并接管键盘 */
  active: MaybeRefOrGetter<boolean>
  /** Escape 触发的关闭回调,关闭语义由调用方决定 */
  onClose: () => void
}

/**
 * 圈定 Tab 键:焦点位于首尾控件或已越出容器时回绕到对端,容器内正常移动放行
 * 约束:容器内无任何可聚焦控件时把焦点收拢到容器自身,保证 Tab 不逃逸
 */
function trapTabWithin(root: HTMLElement, event: KeyboardEvent): void {
  const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
  const current = document.activeElement
  if (focusables.length === 0) {
    event.preventDefault()
    root.focus()
    return
  }
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const outsideRoot = !root.contains(current)
  if (event.shiftKey && (current === first || outsideRoot)) {
    event.preventDefault()
    last.focus()
    return
  }
  if (!event.shiftKey && (current === last || outsideRoot)) {
    event.preventDefault()
    first.focus()
  }
}

/**
 * 激活时把焦点移入对话框:优先聚焦首个可聚焦控件,缺失控件时以 tabindex=-1 聚焦容器自身兜底
 */
function moveFocusInto(root: HTMLElement): void {
  const firstFocusable = root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
  if (firstFocusable) {
    firstFocusable.focus()
    return
  }
  root.tabIndex = -1
  root.focus()
}

/**
 * 失活时把焦点归还到激活前的元素
 * 约束:归还目标须仍挂在文档中,且当前焦点滞留在对话框内或已丢失到 body;
 * 用户已在对话框外获得新焦点时不得强行拉回
 */
function restoreFocusTo(target: HTMLElement | null, root: HTMLElement | null): void {
  const current = document.activeElement
  const stranded = root !== null && root.contains(current)
  if (target && target.isConnected && (stranded || current === document.body)) {
    target.focus()
  }
}

/**
 * 模态对话框焦点管理
 * 意图:对话框激活时把焦点移入其中,激活期间 Tab 在容器内圈定循环、Escape 转交关闭回调,
 * 失活时把焦点归还到激活前的元素
 *
 * 约束:
 * - 必须在组件 setup 作用域内调用,内部 watch 与 document 监听随作用域销毁自动清理
 * - 移焦在 nextTick 后执行,保证 v-if 渲染的容器已完成挂载
 * - 激活前以 document.activeElement 记录归还快照,归还前校验目标仍存在
 */
export function useModalFocus(options: UseModalFocusOptions): void {
  const { container, active, onClose } = options
  let restoreTarget: HTMLElement | null = null
  let listening = false

  /**
   * 键盘拦截:Escape 走关闭回调,Tab 走焦点圈定,其余按键放行
   * 采用捕获阶段监听,保证圈定动作先于文档内其他处理器执行
   */
  const handleKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    const root = toValue(container)
    if (event.key === 'Tab' && root) {
      trapTabWithin(root, event)
    }
  }

  /**
   * 解绑 document 键盘监听,重复调用安全
   */
  const unbindKeydown = (): void => {
    if (listening) {
      document.removeEventListener('keydown', handleKeydown, true)
      listening = false
    }
  }

  watch(
    () => toValue(active),
    (isActive) => {
      if (isActive) {
        const current = document.activeElement
        restoreTarget = current instanceof HTMLElement ? current : null
        document.addEventListener('keydown', handleKeydown, true)
        listening = true
        void nextTick().then(() => {
          const root = toValue(container)
          if (root) {
            moveFocusInto(root)
          }
        })
        return
      }
      unbindKeydown()
      restoreFocusTo(restoreTarget, toValue(container))
      restoreTarget = null
    },
    { immediate: true, flush: 'post' },
  )

  onScopeDispose(unbindKeydown)
}
