/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      manifest: {
        name: '复习',
        short_name: '复习',
        lang: 'zh-CN',
        start_url: '/',
        display: 'standalone',
        theme_color: '#e8e5e1',
        background_color: '#e8e5e1',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': '/src',
    },
  },
  worker: {
    // fsrs-browser 内嵌的 wasm-bindgen-rayon worker 以 ES 模块方式引用 wasm 资产，
    // 默认的 iife worker 格式不支持代码分割，构建会直接报错
    format: 'es',
  },
  server: {
    host: true,
    // fsrs-browser 的 WASM 以共享内存（SharedArrayBuffer）实例化，
    // 必须处于跨域隔离环境才能加载，多线程训练同样依赖它
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  optimizeDeps: {
    // fsrs-browser 用 wasm-pack 打包，依赖预打包会破坏其 wasm 的 import.meta.url 引用
    // （vitejs/vite#8427，与 fsrs-browser 上游 sandbox 配置一致）
    exclude: ['fsrs-browser'],
  },
  test: {
    alias: {
      // fsrs-browser 只有 module 字段没有 main，vitest 的 SSR 解析定位不到入口，
      // 用 root 绝对路径指到真实 glue 文件使其可解析（仅测试环境生效，测试内用 vi.mock 打桩）
      'fsrs-browser': '/node_modules/fsrs-browser/fsrs_browser.js',
    },
  },
  build: {
    rollupOptions: {
      output: {
        // 按依赖族拆 vendor chunk，避免单个 >500kB 的大文件
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          // 取最后一段 node_modules 路径，兼容嵌套依赖
          const rest = id.split('node_modules/').pop() as string
          if (/^(react|react-dom|scheduler|react-router|react-router-dom|use-sync-external-store)\//.test(rest)) {
            return 'vendor-react'
          }
          if (/^(antd-mobile|antd-mobile-icons|@ant-design|@floating-ui|@use-gesture)\//.test(rest)) {
            return 'vendor-antd-mobile'
          }
          if (
            /^(katex|react-markdown|remark|remark-|rehype-|unified|unist-|mdast-|micromark|hast|hast-|vfile|bail|devlop|trough|zwitch|trim-lines|is-plain-obj|ccount|longest-streak|character-entities|decode-named-character-reference|property-information|space-separated-tokens|comma-separated-tokens|web-namespaces|html-url-attributes|markdown-table|escape-string-regexp)\//.test(
              rest,
            )
          ) {
            return 'vendor-markdown'
          }
          if (rest.startsWith('@supabase/')) {
            return 'vendor-supabase'
          }
          return undefined
        },
      },
    },
  },
})
