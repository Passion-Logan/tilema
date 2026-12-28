/**
 * 路由配置:声明页面清单与访问路径,统一导出路由实例供入口挂载
 */
import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'

/** 路由表:根路径重定向到训练页,三个功能页均按需懒加载 */
const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/train' },
  {
    path: '/train',
    name: 'train',
    component: () => import('@/views/TrainView.vue'),
    meta: { title: '训练' },
  },
  {
    path: '/stats',
    name: 'stats',
    component: () => import('@/views/StatsView.vue'),
    meta: { title: '统计' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/views/SettingsView.vue'),
    meta: { title: '设置' },
  },
]

/**
 * 应用路由实例
 * 采用 hash 历史模式,静态托管时无需服务端配置重定向即可直开任意页面
 * 页面清单:训练(/train)、统计(/stats)、设置(/settings),根路径默认进入训练页
 */
export const router = createRouter({
  history: createWebHashHistory(),
  routes,
})
