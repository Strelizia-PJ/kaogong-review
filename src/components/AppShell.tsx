import {
  CheckCircleOutline,
  ClockCircleOutline,
  ContentOutline,
  FileWrongOutline,
  SetOutline,
} from 'antd-mobile-icons'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { TabBar } from 'antd-mobile'

const tabs = [
  { key: '/', title: '今日', en: 'TODAY', icon: <CheckCircleOutline /> },
  { key: '/review', title: '复习', en: 'REVIEW', icon: <ClockCircleOutline /> },
  { key: '/library', title: '知识库', en: 'ARCHIVE', icon: <ContentOutline /> },
  { key: '/mistakes', title: '易错点', en: 'MISTAKES', icon: <FileWrongOutline /> },
  { key: '/settings', title: '设置', en: 'SETTINGS', icon: <SetOutline /> },
]

/** 最长前缀匹配：'/' 仅精确匹配，其余 tab 命中 pathname 前缀且取最长者 */
function resolveActiveKey(pathname: string): string {
  let best = ''
  for (const tab of tabs) {
    if (tab.key === '/') {
      if (pathname === '/') best = '/'
    } else if (pathname === tab.key || pathname.startsWith(`${tab.key}/`)) {
      if (tab.key.length > best.length) best = tab.key
    }
  }
  return best
}

export default function AppShell() {
  const location = useLocation()
  const navigate = useNavigate()

  const activeKey = resolveActiveKey(location.pathname)

  return (
    <div className="flex h-dvh">
      {/* 桌面端（≥1024px）侧边导航；移动端隐藏，导航仍走底部 TabBar。
          视觉沿用 RhineLabUI：纸面透底 + 发丝线右缘，品牌三行排版 + wb-nav 左刻度导航 */}
      <aside className="hidden lg:flex lg:w-52 lg:shrink-0 lg:flex-col lg:border-r lg:border-neutral-200">
        <div className="px-5 pb-7 pt-7">
          <p className="rh-brand-1">REVIEW LAB</p>
          <p className="rh-brand-2">SPACED REPETITION</p>
          <p className="rh-brand-3">复习分析终端</p>
        </div>
        <nav className="flex flex-col gap-1 px-5">
          {tabs.map((tab) => {
            const active = tab.key === activeKey
            return (
              <button
                key={tab.key}
                type="button"
                className={`app-side-nav-item ${active ? 'app-side-nav-item-active' : ''}`}
                onClick={() => navigate(tab.key)}
              >
                <small className="mb-1 block text-[9px] leading-none tracking-[1px] opacity-70">
                  {tab.en}
                </small>
                {tab.title}
              </button>
            )
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <main className="min-h-0 flex-1 overflow-y-auto">
          {/* 内容列：宽度收在 max-w-3xl 并水平居中。高度定死为 main 的 100%，
              页内以 h-full 为布局基准的页面（如 ReviewPage）因此仍然成立；
              页内超高内容从 wrapper 溢出（visible），滚动由 main 统一承担 */}
          <div className="mx-auto h-full w-full max-w-3xl">
            <Outlet />
          </div>
        </main>
        <div className="lg:hidden">
          <TabBar
            activeKey={activeKey}
            safeArea
            onChange={(key) => navigate(key)}
          >
            {tabs.map((tab) => (
              <TabBar.Item key={tab.key} icon={tab.icon} title={tab.title} />
            ))}
          </TabBar>
        </div>
      </div>
    </div>
  )
}
