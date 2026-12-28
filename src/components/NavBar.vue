<template>
  <nav class="nav-bar" aria-label="主导航">
    <RouterLink class="nav-item" to="/train" aria-label="训练">
      <svg
        class="nav-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
      </svg>
      <span class="nav-label">训练</span>
    </RouterLink>
    <RouterLink class="nav-item" to="/stats" aria-label="统计">
      <svg
        class="nav-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <rect x="4.5" y="11" width="3.5" height="9" rx="0.75" />
        <rect x="10.25" y="5" width="3.5" height="15" rx="0.75" />
        <rect x="16" y="8" width="3.5" height="12" rx="0.75" />
      </svg>
      <span class="nav-label">统计</span>
    </RouterLink>
    <RouterLink class="nav-item" to="/settings" aria-label="设置">
      <svg
        class="nav-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="7.5" />
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M19.07 4.93l-1.41 1.41M6.34 17.66l-1.41 1.41" />
      </svg>
      <span class="nav-label">设置</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
/*
 * 底部导航条:常驻屏幕底缘,与内容滚动区相互独立
 */
.nav-bar {
  display: flex;
  background: var(--color-surface);
  border-top: 1px solid var(--color-border);
}

.nav-item {
  flex: 1;
  min-height: 56px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  position: relative;
  color: var(--color-muted-foreground);
  text-decoration: none;
  font-size: 13px;
  transition: color var(--duration-fast) ease;
}

.nav-item:hover {
  color: var(--color-foreground);
}

.nav-icon {
  width: 24px;
  height: 24px;
}

/*
 * 激活页签:图标与文字用次级橙,对底面对比度约 5.3:1,满足 13px 文本要求
 * 顶部 3px 指示条保留主色,图形装饰不受文本对比度约束
 */
.nav-item.router-link-active {
  color: var(--color-secondary);
  font-weight: 700;
}

.nav-item.router-link-active::before {
  content: '';
  position: absolute;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 36px;
  height: 3px;
  border-radius: var(--radius-full);
  background: var(--color-primary);
}

.nav-label {
  line-height: 1;
}
</style>
