# 复习（review-app）

个人考研/考公复习 PWA：知识点按 FSRS 算法安排复习、易错点归档、LaTeX/Markdown 公式渲染、多端云同步，移动优先，可安装到手机主屏幕并离线使用。

- **今日**：待复习/已复习/总量统计、今日进度条、一键开始复习
- **复习**：FSRS 间隔重复（忘了/困难/良好/简单 四档评分），节奏为一天一复习：同日内评分过的卡不再重现，忘记的卡明天再见。到期时间按学习日边界归一：每天凌晨 4:00 起当天到期的卡全天可复习，深夜复习不会把下次到期推迟到同一钟点。
- **知识库**：科目 → 知识点两级管理，Markdown + KaTeX 内容；知识点详情页可一键重置复习进度——调度状态归零、立即回到队列，历史复习记录与统计保留；科目内可多选知识点批量搁置/恢复、重置进度、删除
- **易错点**：挂在知识点下的错题记录
- **设置**：Supabase 登录与同步状态、添加到主屏幕指引

## 本地开发

```bash
npm install       # 安装依赖
npm run dev       # 启动开发服务器（已开启局域网访问，可用手机调试）
npm run build     # 类型检查 + 生产构建（dist/ 内含 Service Worker 与 manifest）
npm run preview   # 本地预览生产构建
npm run test      # 运行 vitest 单元测试
npm run typecheck # 仅类型检查
```

PWA 图标由 `scripts/generate-icons.ps1` 生成（PowerShell + System.Drawing，无 npm 依赖），改图标设计后执行：
`powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/generate-icons.ps1`

## 数据说明

数据 **本地 IndexedDB 优先**（Dexie）：未配置云端、未登录时全部功能完整可用，增删改查与复习都只写本地。配置并登录后，本地库与云端通过 outbox 队列双向同步；云端行只软删除，永不物理删除。清空浏览器数据 = 清空本地库，未同步过的改动无法找回。

设置页提供 **数据备份**：导出全部数据为 JSON 文件（含软删除行与全部复习记录），或从备份文件合并导入（本地没有的记录新增，同一条记录以较新者为准）。建议定期导出留存——这是云端之外的第二道保险。

## 云端配置（可选，Supabase）

需要多设备同步时按以下步骤接入；不配置可跳过本节。

1. 在 [supabase.com](https://supabase.com) 注册并 **New project** 创建项目。
2. 进入 **SQL Editor**，按编号依次执行 `supabase/migrations/0001_init.sql` 至 `0007_review_logs_received_at.sql`（建表、扩展字段、触发器、索引与 RLS 策略；可重复执行）。已有项目也需要执行尚未应用的迁移。
3. 进入 **Project Settings → API**，复制 Project URL 与 anon public key。
4. 把仓库根目录的 `.env.example` 复制为 `.env`，填入 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_ANON_KEY`。
5. 重启 dev server（`npm run dev`）。

数据安全由 SQL 中的行级安全（RLS）策略保证：每行只能被 `auth.uid()` 等于 `user_id` 的用户读写。anon key 属公开凭据（随前端代码分发），不算泄密。

忘记密码：设置页登录表单下方「忘记密码？」发送重置邮件（依赖 Supabase 邮件服务，注意垃圾箱）。需在 Supabase → **Authentication → URL Configuration** 把 Site URL 设为实际部署域名（本地开发为 `http://localhost:5173`），否则重置链接跳转回错误地址。

注意：`VITE_SUPABASE_*` 是构建期注入的。**构建/启动时没配 `.env`，云同步代码不会打进产物**（纯本地模式，不影响其他功能）；要发带云同步的版本，确保构建机上 `.env` 已填好再 `npm run build`。

## 多端同步

- 在「设置」页用 **邮箱 + 密码** 注册/登录（同一邮箱在手机和电脑登录同一账号即可互通）。
- 自动同步触发时机：应用启动/登录成功后立即一次；本地有写入后 3 秒防抖；收到其他端的 Realtime 变更后 2 秒防抖；页面转可见、网络恢复时立即。设置页也可手动「立即同步」。
- 慢同步期间的新改动会在当前轮结束后补推；失败自动按 15 秒至 5 分钟退避重试。服务器确认行不完整时保留待发数据。
- 复习日志按**服务器接收时间**增量拉取，真实复习时间仍用于统计和训练，离线补传不会因复习时间较早被漏掉。升级后首次同步会重新核对历史日志，耗时可能略长。
- 登录后仅显示、训练和同步当前账号的数据；不同账号的待发记录和游标分别保留。切换账号会取消旧会话同步。未登录的新数据会在下次登录时认领给该账号；保留数据退出后仍可离线复习。
- 冲突策略：**Last-Write-Wins（LWW）**，按 `updatedAt` 取较新的一行——双端同时改同一条，后保存（后上线同步）的一端胜出。删除为软删除，不会被旧数据"复活"。
- 两种登出：**退出登录** 保留本设备数据（换设备登录同一账号即带走全部数据）；**退出并清空本地数据**（危险操作，两段确认）只清除本设备副本，云端数据不受影响。

**已有云端项目升级**：发布新版前，在 SQL Editor 执行 `0007_review_logs_received_at.sql`（先补齐 0001–0006）。它为历史日志回填服务器接收时间，并保证重复推送不改变原日志。未执行时设置页会提示迁移缺失；不要清空本地库，待发队列会保留。

FSRS 参数优化在浏览器本地运行，至少需要 100 条有效复习记录，还需包含同一知识点的跨日复习；只有初次学习或同日复习时会提示继续积累样本。每次跨日复习连同此前历史构成一个训练样本，异常记录不会进入训练，异常权重不会被应用。训练与实际复习均关闭短期学习步骤。优化器需要 HTTPS（开发时可用 localhost）和跨域隔离响应头；手机通过普通 HTTP 局域网地址打开时，可以复习，但无法运行多线程优化器。初始化超过 20 秒会提示超时，可稍后重试或刷新页面；训练异常后请刷新页面再试。设置页可查看当前权重与默认值的逐项对比；优化完成后，也可在应用前于“优化结果”中预览新权重与默认值的逐项对比。点击参数编号可查看参数含义，以及调大或调小的影响。

今日页「本周学习」可录入每日学习总时长：可以直接输入完整分钟数（如 632），或填写小时＋分钟，输入过程不会自动进位。重新打开或切换日期时，已有时长按小时＋分钟预填（如 632 分钟显示为 10 时 32 分）。重新录入同一天会覆盖原值；同步或备份导入产生同日多条历史记录时，仅显示最后修改的一条，不累加。

## 部署（Cloudflare Pages）

1. 把仓库推到 GitHub。
2. Cloudflare Dashboard → **Workers & Pages → Create → Pages → Connect to Git**，选中该仓库。
3. 构建配置：
   - 构建命令：`npm run build`
   - 输出目录：`dist`
4. 环境变量（Settings → Environment variables）添加：
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`

   **必须配在 Pages 的环境变量里**，只放在仓库 `.env` 里不会作用于云端构建。
5. 之后每次 push 自动构建部署；仓库内 `public/_redirects` 已配 SPA 回退（非 `/` 路由刷新 404 时回退到 `index.html`）。

## 部署（ZCode Sites）

在项目根目录安装锁定的依赖、构建，再打包。Windows 上在 Git Bash 中执行打包脚本。

```bash
npm ci
npm run build
bash deploy/prepare-stage.sh
```

脚本会重建 `.zcode-site/stage/`，其中包含 `start.sh`、`static-server.mjs` 和 `dist/`。ZCode 运行时在 `0.0.0.0:3000` 前台启动静态服务器，首页直接返回 `200`。HTML 路由由服务器回退到 `index.html`，FSRS 权重优化所需的 COOP/COEP 响应头也由服务器提供。

确认可公开发布后，在项目根目录上传 stage。

```bash
# 首次发布，创建新站点
zcode-site deploy .zcode-site/stage --new --name "考公复盘" --prefix exam-review
# 更新已关联的站点
zcode-site deploy .zcode-site/stage
```

纯本地构建时，确认本地环境文件和 shell 都没有设置 `VITE_SUPABASE_URL` 或 `VITE_SUPABASE_ANON_KEY`。启用云同步时，将 `.env.example` 复制为本地 `.env`，填入新 Supabase 项目的 URL 和公开 anon key（或 publishable key），再重新构建和打包。Vite 会把这两个公开值编入浏览器产物，stage 中仅放入构建产物和上述启动文件。`service_role` 和 secret key 禁止用于前端。新项目的迁移和认证回调配置见上文「云端配置」。

构建产物应包含 `sw.js`、`manifest.webmanifest`、FSRS 的 Worker 和 WASM，以及 KaTeX 字体。应用入口通过 `virtual:pwa-register` 注册 Service Worker，默认构建会把注册逻辑编入应用脚本。

## 安装到手机（PWA）

用手机浏览器打开站点后：

- **iPhone（Safari）**：点底部工具栏的分享按钮 → 「添加到主屏幕」。
- **Android（Chrome）**：右上角菜单 → 「安装应用」或「添加到主屏幕」。

安装后全屏独立运行，Service Worker 预缓存全部静态资源，离线可正常复习；联网登录后会自动补同步。

## 双端适配

同一套代码自适应两种形态，断点为 **1024px**：

- **桌面端（≥1024px）**：自动切换为左侧边导航（应用名 + 五个入口），内容收窄为居中栏（最大 48rem）；底部弹层（日期/选择器等）同步收窄居中，悬浮按钮与详情页底部操作栏锚定内容列，不再贴屏幕边缘。今日页统计卡变为一行四张，热力图与本周面板并排，热力图展示近 20 周。
- **移动端（<1024px）**：形态与历史版本一致——底部 TabBar 导航、全宽内容、近 12 周热力图。

PWA 在桌面浏览器（Chrome/Edge 的「安装应用」）安装后同样生效，获得独立窗口与离线能力。

## 技术栈

- **框架**：React 18 + TypeScript + Vite 7 + react-router 7
- **UI**：antd-mobile 5 + Tailwind CSS 4
- **本地存储**：Dexie 4（IndexedDB）+ dexie-react-hooks
- **复习算法**：ts-fsrs 5（FSRS 间隔重复）
- **内容渲染**：react-markdown 9 + remark-math + rehype-katex + KaTeX
- **云同步**：Supabase（Postgres + Auth + Realtime），LWW 冲突策略
- **PWA**：vite-plugin-pwa（Workbox generateSW，自动更新）
- **测试**：Vitest 3 + fake-indexeddb
