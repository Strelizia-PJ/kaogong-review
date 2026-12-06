import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import UpdatePrompt from './components/UpdatePrompt'
import { db } from './db/db'
import { initAuthBridge } from './auth/useAuth'
import { initSyncScheduler } from './sync/scheduler'
import { initTheme } from './utils/theme'
import { applyFontSize } from './utils/font-size'
import './index.css'

// 主题：应用已保存的深浅色（三态，默认跟随系统），并监听系统切换
initTheme()

// 界面字体大小：应用已保存的档位（四档，默认标准）
applyFontSize()

// 订阅 Supabase 登录态：注入 userId；历史 local 数据由同步调度器在推送前认领
initAuthBridge(db)

// 多端同步调度：登录状态下在 启动/outbox 写入(3s 防抖)/Realtime(2s 防抖)/转可见/网络恢复 时同步；
// 未配置 Supabase 时为空操作
initSyncScheduler(db)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UpdatePrompt />
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
