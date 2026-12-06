import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Button,
  Checkbox,
  Dialog,
  Input,
  List,
  NavBar,
  Popup,
  SearchBar,
  SwipeAction,
  Tag,
  Toast,
} from 'antd-mobile'
import { DownOutline, RightOutline, SearchOutline, UnorderedListOutline } from 'antd-mobile-icons'
import { useNavigate, useParams } from 'react-router-dom'
import { db } from '../../db/db'
import { getCategories, getSubject, listKnowledgePoints } from '../../db/queries'
import {
  createCategory,
  renameCategory,
  resetKnowledgePointProgress,
  setKnowledgePointSuspended,
  softDeleteCategory,
  softDeleteKnowledgePoint,
} from '../../db/repos'
import type { Category, KnowledgePoint } from '../../db/types'
import { isSameLocalDay } from '../../utils/datetime'
import { goBackOr } from '../../utils/back'
import { formatDate } from './format'
import EmptyState from '../../components/EmptyState'
import { useIsWideScreen } from '../../utils/useIsWideScreen'

/** 未分组知识点的虚拟组 key（categoryId 为 null 或指向已删子类） */
const UNCATEGORIZED_KEY = '__uncategorized'

interface KPGroup {
  key: string
  name: string
  items: KnowledgePoint[]
}

export default function SubjectDetailPage() {
  const { subjectId = '' } = useParams()
  const navigate = useNavigate()
  const isWide = useIsWideScreen()
  const [keyword, setKeyword] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [manageVisible, setManageVisible] = useState(false)
  const [newName, setNewName] = useState('')
  const [renaming, setRenaming] = useState<Category | null>(null)
  const [renameName, setRenameName] = useState('')
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const subject = useLiveQuery(() => getSubject(db, subjectId), [subjectId])
  const categories = useLiveQuery(() => getCategories(db, subjectId), [subjectId])
  const kps = useLiveQuery(() => listKnowledgePoints(db, subjectId), [subjectId])

  const categoryList = categories ?? []
  const nameOf = (categoryId: string | null) =>
    categoryId ? (categoryList.find((c) => c.id === categoryId)?.name ?? '') : ''

  const kw = keyword.trim().toLowerCase()
  const filtered = (kps ?? []).filter(
    (kp) =>
      !kw ||
      kp.name.toLowerCase().includes(kw) ||
      kp.contentMd.toLowerCase().includes(kw),
  )

  // 按子类分组（过滤后计数）；无任何子类时不分组，维持平铺列表
  const hasCategories = categoryList.length > 0
  const groups: KPGroup[] = []
  if (hasCategories) {
    const byCategory = new Map<string, KnowledgePoint[]>(categoryList.map((c) => [c.id, []]))
    const uncategorized: KnowledgePoint[] = []
    for (const kp of filtered) {
      const bucket = kp.categoryId ? byCategory.get(kp.categoryId) : undefined
      if (bucket) bucket.push(kp)
      else uncategorized.push(kp)
    }
    for (const c of categoryList) {
      groups.push({ key: c.id, name: c.name, items: byCategory.get(c.id)! })
    }
    groups.push({ key: UNCATEGORIZED_KEY, name: '未分类', items: uncategorized })
  }

  const toggleGroup = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // ---------- 多选模式 ----------

  // selected 可含被搜索过滤掉或已不存在的 id（计数如实显示）；批量操作只作用于仍存在的行
  const selectedKps = (kps ?? []).filter((kp) => selected.has(kp.id))
  const allSelected = filtered.length > 0 && filtered.every((kp) => selected.has(kp.id))
  const allSelectedSuspended = selectedKps.length > 0 && selectedKps.every((kp) => kp.suspended)

  const exitSelectMode = () => {
    setSelectMode(false)
    setSelected(new Set())
  }

  const toggleSelected = (kpId: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(kpId)) next.delete(kpId)
      else next.add(kpId)
      return next
    })
  }

  // 全选/全不选作用于当前 filtered（受搜索过滤影响，与折叠无关）
  const toggleSelectAll = () => {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const kp of filtered) {
        if (allSelected) next.delete(kp.id)
        else next.add(kp.id)
      }
      return next
    })
  }

  // ---------- 子类管理 ----------

  const handleCreateCategory = async () => {
    const name = newName.trim()
    if (!name) {
      Toast.show('名称不能为空')
      return
    }
    const maxSort = Math.max(-1, ...categoryList.map((c) => c.sortOrder))
    await createCategory(db, { subjectId, name, sortOrder: maxSort + 1 })
    setNewName('')
    Toast.show({ content: '创建成功', icon: 'success', duration: 750 })
  }

  const openRename = (category: Category) => {
    setRenaming(category)
    setRenameName(category.name)
  }

  const confirmRename = async () => {
    if (!renaming) return
    const name = renameName.trim()
    if (!name) {
      Toast.show('名称不能为空')
      return
    }
    await renameCategory(db, renaming.id, name)
    setRenaming(null)
    Toast.show({ content: '已重命名', icon: 'success', duration: 750 })
  }

  const confirmDelete = async (category: Category) => {
    const count = (kps ?? []).filter((kp) => kp.categoryId === category.id).length
    const confirmed = await Dialog.confirm({
      content:
        count > 0
          ? `该子类下 ${count} 个知识点将归入未分类（不会被删除）。确定删除「${category.name}」吗？`
          : `确定删除「${category.name}」吗？`,
    })
    if (!confirmed) return
    await softDeleteCategory(db, category.id)
    Toast.show({ content: '已删除', icon: 'success', duration: 750 })
  }

  // ---------- 批量操作 ----------

  const handleBatchSuspend = async () => {
    if (selectedKps.length === 0) return
    const next = !allSelectedSuspended
    for (const kp of selectedKps) await setKnowledgePointSuspended(db, kp.id, next)
    Toast.show({
      content: next
        ? `已搁置 ${selectedKps.length} 个知识点`
        : `已恢复 ${selectedKps.length} 个知识点`,
      icon: 'success',
      duration: 750,
    })
  }

  const handleBatchReset = async () => {
    if (selectedKps.length === 0) return
    const confirmed = await Dialog.confirm({
      content: `所选 ${selectedKps.length} 个知识点的复习进度将归零并立即重新开始，历史记录与统计不受影响。确定吗？`,
    })
    if (!confirmed) return
    for (const kp of selectedKps) await resetKnowledgePointProgress(db, kp.id)
    Toast.show({
      content: `已重置 ${selectedKps.length} 个知识点复习进度`,
      icon: 'success',
      duration: 750,
    })
  }

  const handleBatchDelete = async () => {
    if (selectedKps.length === 0) return
    const confirmed = await Dialog.confirm({
      content: `将删除所选 ${selectedKps.length} 个知识点，且不可恢复。确定吗？`,
    })
    if (!confirmed) return
    for (const kp of selectedKps) await softDeleteKnowledgePoint(db, kp.id)
    Toast.show({ content: `已删除 ${selectedKps.length} 个知识点`, icon: 'success', duration: 750 })
    exitSelectMode()
  }

  const renderKpItem = (kp: KnowledgePoint, i: number) => {
    const categoryName = nameOf(kp.categoryId)
    return (
      <List.Item
        key={kp.id}
        className={kp.suspended ? 'anim-rise opacity-60' : 'anim-rise'}
        style={{ animationDelay: `${i < 8 ? i * 40 : 0}ms` }}
        clickable
        arrowIcon={!selectMode}
        onClick={() =>
          selectMode ? toggleSelected(kp.id) : navigate(`/library/kp/${kp.id}`)
        }
        description={
          <div className="mt-1 flex items-center gap-1">
            {categoryName && <span className="text-xs text-neutral-400">{categoryName}</span>}
            <DueInfo kp={kp} />
          </div>
        }
      >
        <div className="flex min-w-0 items-center gap-2">
          {selectMode && <Checkbox checked={selected.has(kp.id)} />}
          <span className="min-w-0 flex-1 truncate">{kp.name}</span>
          {kp.suspended && (
            <span className="shrink-0">
              <Tag color="default" fill="outline">
                已搁置
              </Tag>
            </span>
          )}
          {kp.tags.length > 0 && (
            <span className="flex shrink-0 gap-1">
              {kp.tags.slice(0, 3).map((tag) => (
                <Tag key={tag} color="default" fill="outline">
                  {tag}
                </Tag>
              ))}
            </span>
          )}
        </div>
      </List.Item>
    )
  }

  return (
    <div>
      <NavBar
        onBack={() => goBackOr(navigate, '/library')}
        right={
          selectMode ? (
            <span className="text-sm text-neutral-600" onClick={exitSelectMode}>
              取消
            </span>
          ) : (
            /* .adm-nav-bar-right 是块级盒、仅靠 text-align:right 右对齐行内内容；
               须用 inline-flex（行内级）才能被推右，块级 flex/ml-auto 均无效 */
            <span className="inline-flex items-center gap-3 text-sm text-neutral-600">
              <span onClick={() => setSelectMode(true)}>多选</span>
              <span onClick={() => setManageVisible(true)}>子类</span>
            </span>
          )
        }
      >
        {subject?.name ?? '科目'}
      </NavBar>

      <div className="p-3">
        <SearchBar
          placeholder="搜索名称或内容"
          value={keyword}
          onChange={setKeyword}
        />
      </div>

      {kps !== undefined && kps.length === 0 && (
        <EmptyState
          icon={<UnorderedListOutline />}
          title="暂无知识点"
          hint="点右下角 + 新建"
        />
      )}
      {kps !== undefined && kps.length > 0 && filtered.length === 0 && (
        <EmptyState icon={<SearchOutline />} title={`没有匹配「${keyword}」的知识点`} />
      )}

      {hasCategories
        ? groups.map((group) => (
            <div key={group.key}>
              <button
                type="button"
                className="tap-scale flex w-full items-center justify-between bg-neutral-100 px-4 py-2 text-sm text-neutral-600"
                onClick={() => toggleGroup(group.key)}
              >
                <span>
                  {group.name}
                  <span className="ml-1 text-xs text-neutral-400">{group.items.length} 条</span>
                </span>
                {collapsed.has(group.key) ? (
                  <RightOutline className="text-xs text-neutral-400" />
                ) : (
                  <DownOutline className="text-xs text-neutral-400" />
                )}
              </button>
              {!collapsed.has(group.key) && (
                <List>{group.items.map((kp, i) => renderKpItem(kp, i))}</List>
              )}
            </div>
          ))
        : <List>{filtered.map((kp, i) => renderKpItem(kp, i))}</List>}

      {selectMode ? (
        /* 多选模式底部操作栏（替代新建 FAB）：左侧已选统计，右侧四个等宽操作钮 */
        <div className="app-bottom-bar flex items-center gap-3 border-t border-neutral-100 bg-white p-3">
          <div className="shrink-0 text-xs leading-5 text-neutral-500">
            <div>已选 {selected.size}</div>
            <div>共 {filtered.length} 条</div>
          </div>
          {/* 窄屏四钮等宽排布：whitespace-nowrap 防「全不选」三字折行 */}
          <Button
            size="small"
            fill="outline"
            className="flex-1 whitespace-nowrap px-1"
            onClick={toggleSelectAll}
          >
            {allSelected ? '全不选' : '全选'}
          </Button>
          <Button
            size="small"
            fill="outline"
            className="flex-1 whitespace-nowrap px-1"
            disabled={selected.size === 0}
            onClick={handleBatchSuspend}
          >
            {allSelectedSuspended ? '恢复' : '搁置'}
          </Button>
          <Button
            size="small"
            fill="outline"
            className="flex-1 whitespace-nowrap px-1"
            disabled={selected.size === 0}
            onClick={handleBatchReset}
          >
            重置
          </Button>
          <Button
            size="small"
            fill="outline"
            color="danger"
            className="flex-1 whitespace-nowrap px-1"
            disabled={selected.size === 0}
            onClick={handleBatchDelete}
          >
            删除
          </Button>
        </div>
      ) : (
        /* 新建知识点浮动按钮（位于 TabBar 上方）：参考站方形墨块，直角无阴影 */
        <button
          type="button"
          className="app-fab tap-scale flex h-12 w-12 items-center justify-center bg-[color:var(--rh-solid)] text-2xl text-[color:var(--rh-solid-ink)]"
          onClick={() => navigate(`/library/kp/new?subject=${subjectId}`)}
          aria-label="新建知识点"
        >
          +
        </button>
      )}

      {/* 子类管理弹层：列表行滑动重命名/删除 + 底部新建输入行 */}
      <Popup
        visible={manageVisible}
        onMaskClick={() => setManageVisible(false)}
        bodyStyle={{
          borderTopLeftRadius: '0px',
          borderTopRightRadius: '0px',
          maxHeight: '70vh',
          overflow: 'auto',
        }}
      >
        <div className="border-b border-neutral-100 px-4 py-3 text-base font-medium">
          子类管理
        </div>
        {categoryList.length === 0 && (
          <div className="px-4 py-6 text-center text-sm text-neutral-400">
            暂无子类，在下方输入名称新建
          </div>
        )}
        <List>
          {categoryList.map((category) => {
            const count = (kps ?? []).filter((kp) => kp.categoryId === category.id).length
            const item = (
              <List.Item
                extra={
                  isWide ? (
                    /* PC 端无滑动操作：行尾直接给文字小按钮 */
                    <span className="flex shrink-0 items-center gap-3 text-xs">
                      <button
                        type="button"
                        className="bg-transparent text-neutral-600 hover:text-[color:var(--rh-accent)]"
                        onClick={() => openRename(category)}
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        className="bg-transparent text-[color:var(--rh-brick)] hover:opacity-75"
                        onClick={() => confirmDelete(category)}
                      >
                        删除
                      </button>
                      {/* 计数列固定最小宽度并右对齐：位数不同（1 条 vs 62 条）时左侧按钮列仍对齐 */}
                      <span className="min-w-14 text-right tabular-nums text-sm text-neutral-400">
                        {count} 条
                      </span>
                    </span>
                  ) : (
                    <span className="text-sm text-neutral-400">{count} 条</span>
                  )
                }
              >
                {category.name}
              </List.Item>
            )
            // 移动端保留滑动操作；PC 端直接渲染行
            return isWide ? (
              <div key={category.id}>{item}</div>
            ) : (
              <SwipeAction
                key={category.id}
                rightActions={[
                  {
                    key: 'rename',
                    text: '重命名',
                    onClick: () => openRename(category),
                  },
                  {
                    key: 'delete',
                    text: '删除',
                    color: 'danger',
                    onClick: () => confirmDelete(category),
                  },
                ]}
              >
                {item}
              </SwipeAction>
            )
          })}
        </List>
        <div className="flex gap-2 border-t border-neutral-100 p-3">
          <div className="min-w-0 flex-1">
            <Input
              placeholder="新子类名称"
              value={newName}
              clearable
              onChange={setNewName}
              onEnterPress={handleCreateCategory}
            />
          </div>
          <Button
            className="shrink-0 whitespace-nowrap"
            color="primary"
            fill="outline"
            onClick={handleCreateCategory}
          >
            + 新建子类
          </Button>
        </div>
      </Popup>

      <Dialog
        visible={renaming !== null}
        title="重命名子类"
        content={
          <Input
            value={renameName}
            placeholder="子类名称"
            clearable
            onChange={setRenameName}
            onEnterPress={confirmRename}
          />
        }
        actions={[
          { key: 'cancel', text: '取消', onClick: () => setRenaming(null) },
          { key: 'confirm', text: '确定', bold: true, onClick: confirmRename },
        ]}
        onClose={() => setRenaming(null)}
      />
    </div>
  )
}

function DueInfo({ kp }: { kp: KnowledgePoint }) {
  const due = formatDate(kp.due)
  if (isSameLocalDay(kp.due)) {
    return (
      <>
        <Tag color="danger" fill="outline">
          今日到期
        </Tag>
        <span className="text-xs text-neutral-400">{due}</span>
      </>
    )
  }
  return <span className="text-xs text-neutral-400">{due}</span>
}
