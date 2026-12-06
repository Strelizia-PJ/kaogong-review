# 复习应用（review-app）

个人考研/考公复习 PWA：FSRS 间隔重复 + 易错点错题本 + Supabase 多端同步。移动优先，≥1024px 切换桌面形态（侧边导航）。UI 全中文，RhineLabUI 档案终端风（暖灰白纸面 + 近黑墨字 + 细线直角 + 暖棕点缀）。

## 命令

```bash
npm run dev        # 开发服务器（host: true，手机局域网可访问）
npm run build      # tsc -b && vite build（类型检查含在内）
npm run test       # vitest run
npm run typecheck  # tsc -b
```

无 lint 配置。测试跑在 node 环境 + fake-indexeddb：每个测试文件顶部 `import 'fake-indexeddb/auto'`，冻结时间用 `vi.useFakeTimers({ toFake: ['Date'] })`（不要冻结其他 API，会卡死 IndexedDB 异步）。

## 分层边界（改动前必读）

- **src/db/** — Dexie 本地基。`repos.ts` 是唯一写入口（约定：bump updatedAt + 写表 + 同事务写 outbox 整行快照）；`queries.ts` 只读；记录字段 camelCase，时间一律 ISO 字符串（card/log 内的 Date 除外）。
- **src/sync/** — `engine.ts` 纯逻辑（**禁止 import supabase**，backend 注入）；`backend.ts` Supabase 实现；`scheduler.ts` 触发与防抖。`SYNC_TABLES` 是同步表清单的唯一事实源。
- **src/fsrs/** — `engine.ts` 调度封装（`enable_short_term: false` = 一天一复习，勿改回）；`optimizer.ts` WASM 优化器（动态 import，勿静态引入）。
- **src/auth/** — 登录态桥接：userId 注入（未登录恒 'local'，登录后 adoptLocalData 认领）。
- **src/pages|components/** — UI 只准调 repos/queries，不直接操作 Dexie 写路径。

**新增一张同步表的完整清单**（漏一步同步就断）：types.ts → db.ts schema（bump version + 幂等 upgrade）→ repos/queries → backend.ts SYNC_TABLES → supabase/client.ts SNAKE_FIELDS → auth/adopt.ts 认领清单 → backup.ts → supabase/migrations/NNNN.sql。

## 双侧 schema 迁移

本地 Dexie（当前 version 6，upgrade 幂等、升级事务内可写 outbox）与云端 Supabase（`supabase/migrations/NNNN_*.sql`，幂等，用户在 SQL Editor 手动执行）必须成对变更。云端行永不物理删除（软删 + 无 DELETE 策略），review_logs 只追加（无 updated_at 列；SELECT/INSERT + UPDATE 三条策略，UPDATE 仅为 upsert 撞行的幂等重推兜底；0007 触发器保留旧日志内容及 received_at）。日志同步按服务器 received_at，统计和训练仍按 reviewed_at。user_settings 行 id 恒等于 userId（一用户一行，多端同账号同主键）；认领和备份导入均要改写主键及 outbox。推送前引擎会把载荷里陈旧的 'local' userId 洗成当前 uid，其他账号条目保留在队列。

## 同步语义

LWW 按 updatedAt 毫秒值比较（服务器 `+00:00` 与本地 `Z` 格式不可裸字符串比较）；服务器触发器统一覆写 updated_at；拉取保护：本地有未推 outbox 条目的行跳过远端覆盖；`src/sync/revive.ts` 负责 card/log 内 Date 对象复活（JSON 往返后是字符串，ts-fsrs 需要真 Date）。

游标按用户与表隔离；同步先等待认领事务完成，服务器确认行完整才清 outbox。会话变化立即取消旧请求；并发触发须在当前轮后补跑，失败退避。登录后查询和训练只用当前用户的数据；保留数据登出后可离线访问本设备数据。

## 调度语义

- due 归一化到**学习日边界**：到期日本地 04:00（`learningDayDue`，Anki 惯例）——深夜复习不推迟次日同钟点，凌晨 0-4 点复习归属前一学习日。
- 队列 = `due <= now` 且排除搁置（知识点级/科目级 suspended）；统计 dueToday = `due < 本地明天 00:00`（口径与队列不同，是有意的）。
- ts-fsrs 参数名是 `request_retention`（非 desired_retention），权重为 `w`；分科目只调 retention，权重全局存 user_settings。

## RhineLabUI 风格规则（复刻 LBEILC/RhineLabUI）

- 色板：`index.css` 用 `:root` 直接覆盖 Tailwind 变量（暖纸底 neutral-50 #e8e5e1 / 面板 white #edeae4 / 墨字 neutral-900 #080a08 / 发丝线 neutral-100 #d8d2c6），新增 UI 颜色必须走变量体系。签名变量 `--rh-*`：`--rh-line` 发丝线、`--rh-accent` 暖棕 #9b7247（hover/强调）、`--rh-amber` 琥珀、`--rh-brick` 砖红、`--rh-solid` 实心钮 #252820。antd primary 亮 #080a08 / 暗 #e0e3dc（反转墨），暗色 = 石墨纸 #11181b / 正文 #e0e3dc / 线 #536166 / 琥珀 #c5a16b。
- 形状：全站零圆角（`--adm-radius-*` 归零 + `.adm-button-shape-rounded` 归零）、无卡片阴影（仅 Dialog 有参考站暖影）。组件级覆盖集中在 index.css「RhineLabUI 组件重塑」段；签名工具类 `rh-kicker`/`rh-key`/`rh-status-light`/`rh-badge`/`rh-count-badge`/`rh-brand-*`/`rate-*`（评分四档：忘了砖红/困难琥珀/良好橄榄绿/简单石板蓝灰）。
- 字体：`--adm-font-family` = MiSans → 苹方 → 雅黑 → system-ui（无字体 npm 依赖，装了 MiSans 的设备才生效）；KaTeX 不受影响。
- 时长类图表共用同一把尺：热力图与学习时长柱状均以 6 小时（360 分钟）为满档/满格，阈值常量 `MINUTE_THRESHOLDS`、柱状 `FULL_TRACK_MINUTES`。成功 Toast 统一 `duration: 750`。

## 已知坑

- **antd-mobile NavBar 默认渲染返回箭头**（渲染条件 `back !== null`）——五个 tab 根页必须显式 `back={null}`，下钻页用 `goBackOr`（src/utils/back.ts）兜底。
- antd-mobile readonly `Input` 自带 `pointer-events: none`——点击触发（如 Picker）必须挂外层包裹元素。
- 项目**有意跳过 Tailwind preflight**（保护 antd-mobile 样式）：但其缺失项已在 index.css 的 `@layer base` 补齐——全局 `box-sizing: border-box`、原生 button/input 的 `font/color: inherit`、原生 button 默认边框/底色/内边距归零。新增同类全局 reset 必须放该层（base 可被 utilities 工具类覆盖，unlayered 会反过来压过工具类）。
- fsrs-browser WASM 需要跨域隔离：`vite.config.ts` 的 server.headers（COOP/COEP）与 `public/_headers`（生产）缺一不可，否则优化器初始化抛错。
- `.env` 的 VITE_SUPABASE_* 是构建期注入：没配 .env 构建时云同步代码会被整树摇掉（纯本地模式是特性不是 bug）；Cloudflare Pages 环境变量必须配在 Pages 侧。
- 主分支纪律：**所有工作只在 main**，用户有自己的私有分支（如 feat/*），不得切出、合并或改动。

## 文档

README.md 面向用户（部署/配置/使用说明，改功能时同步更新）；supabase/migrations/ 是云端 schema 的唯一事实源。
