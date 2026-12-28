<script setup lang="ts">
import NavBar from '@/components/NavBar.vue'
</script>

<template>
  <div class="app-shell">
    <main class="app-main">
      <RouterView v-slot="{ Component }">
        <Transition name="view-swap" mode="out-in">
          <component :is="Component" :key="$route.path" class="view-host" />
        </Transition>
      </RouterView>
    </main>
    <NavBar />
  </div>
</template>

<style scoped>
/*
 * 应用壳采用纵向弹性布局:
 * 内容区独占滚动能力,导航条常驻底部,两者互不挤压
 */
.app-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.app-main {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/*
 * 视图宿主至少撑满滚动区,训练页据此获得满屏舞台
 */
.view-host {
  min-height: 100%;
}

/*
 * 视图切换的轻量淡入位移,时长取自动效令牌
 */
.view-swap-enter-active {
  transition:
    opacity var(--duration-base) ease,
    transform var(--duration-base) ease;
}

.view-swap-leave-active {
  transition: opacity var(--duration-fast) ease;
}

.view-swap-enter-from {
  opacity: 0;
  transform: translateY(var(--space-3));
}

.view-swap-leave-to {
  opacity: 0;
}

/*
 * 用户偏好减少动效时关闭装饰性过渡,仅保留瞬时切换
 */
@media (prefers-reduced-motion: reduce) {
  .view-swap-enter-active,
  .view-swap-leave-active {
    transition: none;
  }

  .view-swap-enter-from {
    opacity: 1;
    transform: none;
  }
}
</style>
