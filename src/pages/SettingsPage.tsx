import { useRef, useState, useSyncExternalStore } from 'react'
import {
  Button,
  Collapse,
  DatePicker,
  Dialog,
  Input,
  List,
  NavBar,
  Toast,
} from 'antd-mobile'
import { useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { useAuth } from '../auth/useAuth'
import { getSupabase, isSupabaseConfigured } from '../supabase/client'
import { getSyncState, subscribeSyncState, syncNow, type SyncState } from '../sync/scheduler'
import { db } from '../db/db'
import { downloadBackup, exportBackup, importBackup } from '../db/backup'
import { clearLocalData } from '../db/clear'
import { getUserSettings, saveUserSettings } from '../db/repos'
import { getTrainingLogs } from '../db/queries'
import { getCurrentUserId } from '../db/current-user'
import { canOptimize, optimizeWeights } from '../fsrs/optimizer'
import { toLocalDateKey } from '../utils/datetime'
import { getThemeMode, setThemeMode, subscribeTheme, type ThemeMode } from '../utils/theme'
import FsrsHelp from '../components/FsrsHelp'
import FsrsWeightComparison from '../components/FsrsWeightComparison'
import { DEFAULT_FSRS_WEIGHTS } from '../fsrs/weights'
import {
  getFontSize,
  setFontSize,
  subscribeFontSize,
  type FontSize,
} from '../utils/font-size'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

const FONT_SIZE_OPTIONS: { value: FontSize; label: string }[] = [
  { value: 'small', label: '小' },
  { value: 'standard', label: '标准' },
  { value: 'large', label: '大' },
  { value: 'xlarge', label: '特大' },
]

const SYNC_STATUS_TEXT: Record<SyncState['status'], string> = {
  idle: '空闲',
  syncing: '同步中',
  error: '出错',
  unauthenticated: '未登录',
}

/** ISO 时刻格式化为本地「M月D日」 */
function formatMonthDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

/** 本地日历日 'YYYY-MM-DD' → 本地 Date（DatePicker 的 value 用） */
function parseLocalDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** 出厂默认权重项数（engine 未传权重时实际使用的值） */
const DEFAULT_WEIGHT_COUNT = DEFAULT_FSRS_WEIGHTS.length

function useSyncState(): SyncState {
  return useSyncExternalStore(subscribeSyncState, getSyncState)
}

export default function SettingsPage() {
  const { ready, user } = useAuth()
  const syncState = useSyncState()
  const themeMode = useSyncExternalStore(subscribeTheme, getThemeMode)
  const fontSize = useSyncExternalStore(subscribeFontSize, getFontSize)
  const [searchParams, setSearchParams] = useSearchParams()
  const isRecovery = searchParams.get('recovery') === '1'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  // 数据备份
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [backupBusy, setBackupBusy] = useState(false)

  // FSRS 参数优化
  const settings = useLiveQuery(() => getUserSettings(db))
  const logCount = useLiveQuery(async () => (await getTrainingLogs(db)).length, [], 0)
  const [optimizing, setOptimizing] = useState(false)
  const optimizedWeights = settings?.fsrsWeights ?? null
  const weightsUpdatedAt = settings?.weightsUpdatedAt ?? null
  const optimizeCheck = canOptimize(logCount)

  // 考试日期
  const [examPickerVisible, setExamPickerVisible] = useState(false)

  // 忘记密码弹窗
  const [forgotVisible, setForgotVisible] = useState(false)
  const [forgotEmail, setForgotEmail] = useState('')

  // 修改密码弹窗
  const [changePwdVisible, setChangePwdVisible] = useState(false)
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')

  // 邮件重置落地后的「设置新密码」内联表单
  const [recoveryPwd, setRecoveryPwd] = useState('')
  const [recoveryConfirm, setRecoveryConfirm] = useState('')

  const showError = (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    Toast.show({ content: message })
  }

  const validate = (): string | null => {
    if (!email.trim()) return '请输入邮箱'
    if (!EMAIL_RE.test(email.trim())) return '邮箱格式不正确'
    if (password.length < 6) return '密码至少 6 位'
    return null
  }

  const handleSignIn = async () => {
    const invalid = validate()
    if (invalid) {
      Toast.show(invalid)
      return
    }
    try {
      setBusy(true)
      const { error } = await getSupabase().auth.signInWithPassword({
        email: email.trim(),
        password,
      })
      if (error) {
        Toast.show(error.message)
        return
      }
      Toast.show({ content: '登录成功', icon: 'success', duration: 750 })
      setEmail('')
      setPassword('')
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }

  const handleSignUp = async () => {
    const invalid = validate()
    if (invalid) {
      Toast.show(invalid)
      return
    }
    try {
      setBusy(true)
      const { data, error } = await getSupabase().auth.signUp({
        email: email.trim(),
        password,
      })
      if (error) {
        Toast.show(error.message)
        return
      }
      if (!data.session) {
        // 项目开启了邮箱验证：注册成功但未建立会话，等用户验证后再登录
        Toast.show('注册成功，请到邮箱完成验证后再登录')
        return
      }
      // 已自动登录，登录态由 initAuthBridge 的 onAuthStateChange 接管
      Toast.show({ content: '注册成功', icon: 'success', duration: 750 })
      setEmail('')
      setPassword('')
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }

  const handleForgotPassword = async () => {
    if (!EMAIL_RE.test(forgotEmail.trim())) {
      Toast.show('请输入正确的邮箱')
      return
    }
    try {
      setBusy(true)
      const { error } = await getSupabase().auth.resetPasswordForEmail(forgotEmail.trim(), {
        redirectTo: window.location.origin,
      })
      if (error) {
        Toast.show(error.message)
        return
      }
      setForgotVisible(false)
      setForgotEmail('')
      Toast.show({ content: '重置邮件已发送，请查收（注意垃圾箱）', icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }

  const validateNewPassword = (a: string, b: string): string | null => {
    if (a.length < 6) return '密码至少 6 位'
    if (a !== b) return '两次输入的密码不一致'
    return null
  }

  const handleChangePassword = async () => {
    const invalid = validateNewPassword(newPwd, confirmPwd)
    if (invalid) {
      Toast.show(invalid)
      return
    }
    try {
      setBusy(true)
      const { error } = await getSupabase().auth.updateUser({ password: newPwd })
      if (error) {
        Toast.show(error.message)
        return
      }
      setChangePwdVisible(false)
      setNewPwd('')
      setConfirmPwd('')
      Toast.show({ content: '密码已修改', icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }

  const handleRecoverySubmit = async () => {
    const invalid = validateNewPassword(recoveryPwd, recoveryConfirm)
    if (invalid) {
      Toast.show(invalid)
      return
    }
    try {
      setBusy(true)
      const { error } = await getSupabase().auth.updateUser({ password: recoveryPwd })
      if (error) {
        Toast.show(error.message)
        return
      }
      setRecoveryPwd('')
      setRecoveryConfirm('')
      setSearchParams({}, { replace: true })
      Toast.show({ content: '新密码已设置，请使用新密码登录', icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }

  const handleSignOut = async () => {
    const confirmed = await Dialog.confirm({
      content: '确定退出登录吗？本地数据将保留在此设备。',
    })
    if (!confirmed) return
    try {
      await getSupabase().auth.signOut()
      Toast.show({ content: '已退出登录', icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    }
  }

  const handleSignOutAndClear = async () => {
    const first = await Dialog.confirm({
      content:
        '将退出登录并清空本设备上的全部数据（科目、知识点、易错点、复习记录）。云端数据不受影响，本操作不可恢复。确定继续？',
    })
    if (!first) return
    const second = await Dialog.confirm({
      content: '再次确认：本设备数据将被永久清除，无法找回。',
    })
    if (!second) return
    try {
      setBusy(true)
      await getSupabase().auth.signOut()
      const counts = await clearLocalData(db)
      Toast.show({ content: `已退出并清空本地数据（${counts.knowledge_points} 条知识点等）`, icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }

  // ---------- 数据备份 ----------

  const handleExport = async () => {
    try {
      setBackupBusy(true)
      const file = await exportBackup(db)
      downloadBackup(file)
      Toast.show({ content: '备份文件已开始下载', icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    } finally {
      setBackupBusy(false)
    }
  }

  const handleImportFile = async (file: File) => {
    try {
      setBackupBusy(true)
      const parsed: unknown = JSON.parse(await file.text())
      const confirmed = await Dialog.confirm({
        content: '导入将合并数据：本地没有的记录会新增，同一条记录以较新者为准。确定继续？',
      })
      if (!confirmed) return
      const { added, updated } = await importBackup(db, parsed)
      Toast.show({ content: `导入完成：新增 ${added}，更新 ${updated}`, icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    } finally {
      setBackupBusy(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  // ---------- FSRS 参数优化 ----------

  const handleOptimize = async () => {
    if (optimizing || !optimizeCheck.ok) return
    setOptimizing(true)
    try {
      const uid = getCurrentUserId()
      const logs = await getTrainingLogs(db)
      if (!canOptimize(logs.length).ok) throw new Error(canOptimize(logs.length).hint)
      const weights = await optimizeWeights(logs)
      const applied = await Dialog.confirm({
        title: '优化结果',
        content: (
          <div className="space-y-3">
            <p className="text-left text-xs text-neutral-500">训练记录 {logs.length} 条 · 尚未应用</p>
            <FsrsWeightComparison weights={weights} valueLabel="新权重" />
          </div>
        ),
        style: { '--min-width': 'min(92vw, 440px)', '--max-width': '440px' },
        confirmText: '应用',
        cancelText: '放弃',
      })
      if (applied) {
        if (getCurrentUserId() !== uid) throw new Error('登录账号已变化，请重新训练后应用')
        await saveUserSettings(db, { fsrsWeights: weights })
        Toast.show({ content: '已应用优化参数，将同步到所有设备', icon: 'success', duration: 750 })
      }
    } catch (err) {
      showError(err)
    } finally {
      setOptimizing(false)
    }
  }

  const handleResetWeights = async () => {
    try {
      await saveUserSettings(db, { fsrsWeights: null })
      Toast.show({ content: '已恢复出厂参数，将同步到所有设备', icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    }
  }

  // ---------- 考试日期 ----------

  const handleExamDateConfirm = async (value: Date) => {
    try {
      await saveUserSettings(db, { examDate: toLocalDateKey(value) })
      Toast.show({ content: '已保存', icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    }
  }

  const handleClearExamDate = async () => {
    try {
      await saveUserSettings(db, { examDate: null })
      Toast.show({ content: '已清除', icon: 'success', duration: 750 })
    } catch (err) {
      showError(err)
    }
  }

  return (
    <div>
      <NavBar back={null}>设置</NavBar>

      {/* 邮件重置密码落地：设置新密码 */}
      {isRecovery && (
        <div className="p-4 pb-0">
          <div className="border border-neutral-100 bg-white p-4">
            <h2 className="text-base font-semibold text-neutral-900">设置新密码</h2>
            <p className="mt-1 text-xs text-neutral-500">重置链接已验证，请为账号设置新密码。</p>
            <div className="mt-3 space-y-2">
              <Input
                type="password"
                placeholder="新密码（至少 6 位）"
                value={recoveryPwd}
                onChange={setRecoveryPwd}
              />
              <Input
                type="password"
                placeholder="确认新密码"
                value={recoveryConfirm}
                onChange={setRecoveryConfirm}
              />
              <Button block color="primary" loading={busy} onClick={handleRecoverySubmit}>
                保存新密码
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 考试日期：今日页倒计时数据源，纯本地设置，不依赖云端配置 */}
      <List
        header={
          <>
            考试
            <div className="text-xs font-normal text-neutral-400">
              今日页将显示倒计时；冲刺期建议把重点科目的目标保持率调高
            </div>
          </>
        }
      >
        <List.Item
          onClick={() => setExamPickerVisible(true)}
          extra={
            <div className="flex items-center gap-2">
              <span className="text-xs text-neutral-500">{settings?.examDate ?? '未设置'}</span>
              {settings?.examDate && (
                <Button
                  size="mini"
                  color="default"
                  fill="none"
                  onClick={(e) => {
                    e.stopPropagation()
                    void handleClearExamDate()
                  }}
                >
                  清除
                </Button>
              )}
            </div>
          }
        >
          考试日期
        </List.Item>
      </List>
      <DatePicker
        title="选择考试日期"
        visible={examPickerVisible}
        onClose={() => setExamPickerVisible(false)}
        precision="day"
        min={new Date(2024, 0, 1)}
        max={new Date(2035, 11, 31)}
        value={settings?.examDate ? parseLocalDateKey(settings.examDate) : undefined}
        onConfirm={(value) => void handleExamDateConfirm(value)}
      />

      {/* 外观主题：三态切换，实时生效并持久化（同步区上方，不依赖云端配置） */}
      <List header="外观">
        <List.Item
          extra={
            <div className="flex gap-1.5">
              {THEME_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  size="mini"
                  color="primary"
                  fill={themeMode === option.value ? 'solid' : 'outline'}
                  onClick={() => setThemeMode(option.value)}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          }
        >
          主题
        </List.Item>
        <List.Item
          description={
            <span className="text-xs text-neutral-400">
              调整全站界面文字大小，立即生效
            </span>
          }
          extra={
            <div className="flex gap-1.5">
              {FONT_SIZE_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  size="mini"
                  color="primary"
                  fill={fontSize === option.value ? 'solid' : 'outline'}
                  onClick={() => setFontSize(option.value)}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          }
        >
          字体大小
        </List.Item>
      </List>

      {!isSupabaseConfigured() ? (
        <div className="p-4">
          <div className="border border-neutral-100 bg-white p-4">
            <h2 className="text-base font-semibold text-neutral-900">云端同步未配置</h2>
            <p className="mt-1 text-sm text-neutral-500">
              配置 Supabase 后可在多设备间同步数据。简单步骤：
            </p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-neutral-600">
              <li>在 supabase.com 注册并新建项目（New project）</li>
              <li>在 SQL Editor 中执行 supabase/migrations/0001_init.sql</li>
              <li>在 Settings → API 复制 URL 与 anon key，填入 .env</li>
              <li>重启应用</li>
            </ol>
            <p className="mt-3 text-sm text-neutral-500">
              未配置云端也不影响使用，本地数据始终可用。
            </p>
          </div>
        </div>
      ) : (
        <>
          <List
            header={
              <div className="flex items-center justify-between">
                <span>账号</span>
                {/* 未登录时在标题旁提供找回入口：纯文字小字 */}
                {ready && !user && (
                  <button
                    type="button"
                    className="bg-transparent text-xs text-neutral-400"
                    onClick={() => setForgotVisible(true)}
                  >
                    忘记密码？
                  </button>
                )}
              </div>
            }
          >
            {!ready ? null : user ? (
              <>
                <List.Item
                  extra={
                    <Button size="small" color="danger" fill="outline" loading={busy} onClick={handleSignOut}>
                      退出登录
                    </Button>
                  }
                  description={<span className="text-xs text-neutral-400">uid: {user.id.slice(0, 8)}</span>}
                >
                  {user.email}
                </List.Item>
                <List.Item
                  extra={
                    <Button
                      size="small"
                      color="primary"
                      fill="outline"
                      loading={busy}
                      onClick={() => setChangePwdVisible(true)}
                    >
                      修改密码
                    </Button>
                  }
                >
                  密码
                </List.Item>
                <List.Item
                  extra={
                    <Button size="small" color="danger" fill="none" loading={busy} onClick={handleSignOutAndClear}>
                      退出并清空本地数据
                    </Button>
                  }
                >
                  <span className="text-xs text-neutral-500">危险操作</span>
                </List.Item>
              </>
            ) : (
              <>
                <List.Item>
                  <Input
                    type="email"
                    placeholder="邮箱"
                    value={email}
                    clearable
                    onChange={setEmail}
                  />
                </List.Item>
                <List.Item>
                  <Input
                    type="password"
                    placeholder="密码（至少 6 位）"
                    value={password}
                    onChange={setPassword}
                  />
                </List.Item>
                <List.Item>
                  <div className="flex gap-3">
                    <Button block color="primary" loading={busy} onClick={handleSignIn}>
                      登录
                    </Button>
                    <Button block color="primary" fill="outline" loading={busy} onClick={handleSignUp}>
                      注册
                    </Button>
                  </div>
                </List.Item>
              </>
            )}
          </List>

          <List header="同步">
            {!ready || !user ? (
              <List.Item>登录后自动同步</List.Item>
            ) : (
              <>
                <List.Item extra={SYNC_STATUS_TEXT[syncState.status]}>同步状态</List.Item>
                {syncState.lastSyncAt && (
                  <List.Item extra={new Date(syncState.lastSyncAt).toLocaleString()}>
                    上次同步
                  </List.Item>
                )}
                {syncState.lastResult && (
                  <List.Item
                    extra={`上行 ${syncState.lastResult.pushedRows} 行 / 下行 ${syncState.lastResult.pulledRows} 行`}
                  >
                    同步行数
                  </List.Item>
                )}
                <List.Item
                  extra={
                    <Button
                      size="small"
                      color="primary"
                      fill="outline"
                      loading={syncState.status === 'syncing'}
                      onClick={() => void syncNow()}
                    >
                      立即同步
                    </Button>
                  }
                >
                  手动同步
                </List.Item>
                {syncState.status === 'error' && syncState.error && (
                  <List.Item>
                    <span className="text-[color:var(--rh-brick)]">{syncState.error}</span>
                  </List.Item>
                )}
              </>
            )}
          </List>
        </>
      )}

      {/* FSRS 参数优化：纯本地训练，不依赖云端配置 */}
      <List header="FSRS 参数优化">
        <List.Item
          description={
            <span className="text-xs text-neutral-400">
              基于你的复习记录在本地训练 FSRS 权重，仅上传权重结果，训练过程不需要网络
            </span>
          }
          extra={
            <span className="text-xs text-neutral-500">
              {optimizedWeights
                ? `已优化 · ${weightsUpdatedAt ? formatMonthDay(weightsUpdatedAt) : ''} · ${optimizedWeights.length} 项`
                : `出厂默认参数 · ${DEFAULT_WEIGHT_COUNT} 项`}
            </span>
          }
        >
          <span className="flex items-center gap-1.5">
            当前参数
            <span
              className="tap-scale flex h-4 w-4 cursor-pointer items-center justify-center border border-neutral-300 text-[10px] leading-none text-neutral-400 hover:border-neutral-400 hover:text-neutral-600"
              onClick={() =>
                Dialog.alert({
                  title: 'FSRS 参数优化是什么？',
                  content: <FsrsHelp />,
                  confirmText: '知道了',
                })
              }
            >
              ?
            </span>
          </span>
        </List.Item>
        <List.Item
          onClick={() => void Dialog.alert({
            title: '权重对比',
            content: <FsrsWeightComparison weights={optimizedWeights} />,
            confirmText: '关闭',
            style: { '--min-width': 'min(92vw, 440px)', '--max-width': '440px' },
          })}
          description="逐项查看当前权重与出厂默认值的差异"
        >
          查看权重对比
        </List.Item>
        <List.Item>
          <div className="w-full space-y-2">
            <Button
              block
              color="primary"
              fill="outline"
              loading={optimizing}
              disabled={!optimizeCheck.ok}
              onClick={() => void handleOptimize()}
            >
              {optimizing ? '训练中…' : '开始优化'}
            </Button>
            <p className="text-xs text-neutral-400">{optimizeCheck.hint}</p>
            {optimizedWeights && (
              <Button block size="small" color="default" fill="none" onClick={() => void handleResetWeights()}>
                恢复出厂参数
              </Button>
            )}
          </div>
        </List.Item>
      </List>

      {/* 数据备份：不依赖云端配置，本地始终可用 */}
      <List header="数据备份">
        <List.Item
          extra={
            <Button size="small" color="primary" fill="outline" loading={backupBusy} onClick={handleExport}>
              导出
            </Button>
          }
        >
          导出全部数据为 JSON
        </List.Item>
        <List.Item
          extra={
            <Button
              size="small"
              color="primary"
              fill="outline"
              loading={backupBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              导入
            </Button>
          }
        >
          从备份文件导入（合并）
        </List.Item>
      </List>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void handleImportFile(file)
        }}
      />

      {/* 忘记密码弹窗 */}
      <Dialog
        visible={forgotVisible}
        title="忘记密码"
        content={
          <div className="pt-2">
            <Input
              type="email"
              placeholder="注册邮箱"
              value={forgotEmail}
              clearable
              onChange={setForgotEmail}
            />
            <p className="mt-2 text-xs text-neutral-400">
              将向该邮箱发送密码重置链接，注意查收垃圾箱。
            </p>
          </div>
        }
        actions={[
          { key: 'cancel', text: '取消', onClick: () => setForgotVisible(false) },
          { key: 'send', text: '发送重置邮件', bold: true, disabled: busy, onClick: () => void handleForgotPassword() },
        ]}
        onClose={() => setForgotVisible(false)}
      />

      {/* 修改密码弹窗 */}
      <Dialog
        visible={changePwdVisible}
        title="修改密码"
        content={
          <div className="space-y-2 pt-2">
            <Input type="password" placeholder="新密码（至少 6 位）" value={newPwd} onChange={setNewPwd} />
            <Input type="password" placeholder="确认新密码" value={confirmPwd} onChange={setConfirmPwd} />
          </div>
        }
        actions={[
          { key: 'cancel', text: '取消', onClick: () => setChangePwdVisible(false) },
          { key: 'save', text: '保存', bold: true, disabled: busy, onClick: () => void handleChangePassword() },
        ]}
        onClose={() => setChangePwdVisible(false)}
      />

      {/* 添加到主屏幕：安装为 PWA 后可全屏使用并离线访问 */}
      <div className="p-4 pt-0">
        <Collapse defaultActiveKey={[]}>
          <Collapse.Panel key="pwa-install" title="添加到主屏幕">
            <div className="space-y-2 text-sm text-neutral-600">
              <p>
                <span className="font-medium text-neutral-900">iPhone（Safari）：</span>
                点底部工具栏的分享按钮，选择「添加到主屏幕」。
              </p>
              <p>
                <span className="font-medium text-neutral-900">Android（Chrome）：</span>
                点右上角菜单，选择「安装应用」或「添加到主屏幕」。
              </p>
              <p className="text-xs text-neutral-400">
                安装后可像原生应用一样全屏打开，并支持离线访问。
              </p>
            </div>
          </Collapse.Panel>
        </Collapse>
      </div>

      {/* 页脚状态行：参考站 .system-footer 语言（状态灯 + 小字阶署名） */}
      <div className="flex items-center justify-between px-4 pb-6">
        <span className="rh-kicker flex items-center gap-2">
          <span className="rh-status-light" />
          LOCAL DATA · 本地数据可用
        </span>
        <span className="rh-kicker">REVIEW LAB</span>
      </div>
    </div>
  )
}
