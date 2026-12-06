import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Dialog, Input, List, NavBar, Slider, SwipeAction, Tag, Toast } from 'antd-mobile'
import { AppstoreOutline } from 'antd-mobile-icons'
import { useNavigate } from 'react-router-dom'
import { db } from '../db/db'
import {
  createSubject,
  setSubjectSuspended,
  softDeleteKnowledgePoint,
  softDeleteSubject,
  updateSubject,
} from '../db/repos'
import { listKnowledgePoints, listSubjects } from '../db/queries'
import type { Subject } from '../db/types'
import EmptyState from '../components/EmptyState'
import RetentionHelp from '../components/RetentionHelp'
import { useIsWideScreen } from '../utils/useIsWideScreen'

type SubjectDialogState = {
  mode: 'create' | 'edit'
  /** edit 时为目标科目 id */
  subjectId?: string
  name: string
  /** edit 时的目标保持率 */
  retention: number
}

/** 按目标保持率分档的提示文案 */
function retentionHint(v: number): string {
  if (v >= 0.95) return '极限：复习非常频繁，仅建议短期冲刺'
  if (v >= 0.93) return '冲刺：复习更频繁，记得更牢'
  if (v >= 0.88) return '标准：平衡记忆与负担'
  return '轻松：复习更宽松，更省力'
}

export default function LibraryPage() {
  const navigate = useNavigate()
  const isWide = useIsWideScreen()
  const subjects = useLiveQuery(() => listSubjects(db), [])
  const allKps = useLiveQuery(() => listKnowledgePoints(db), [])
  const [dialog, setDialog] = useState<SubjectDialogState | null>(null)

  const countOf = (subjectId: string) =>
    allKps?.filter((kp) => kp.subjectId === subjectId).length ?? 0

  const openCreate = () => setDialog({ mode: 'create', name: '', retention: 0.9 })

  const openEdit = (subject: Subject) =>
    setDialog({
      mode: 'edit',
      subjectId: subject.id,
      name: subject.name,
      retention: subject.desiredRetention,
    })

  const confirmName = async () => {
    if (!dialog) return
    const name = dialog.name.trim()
    if (!name) {
      Toast.show('名称不能为空')
      return
    }
    if (dialog.mode === 'create') {
      const maxSort = Math.max(-1, ...(subjects ?? []).map((s) => s.sortOrder))
      await createSubject(db, name, maxSort + 1)
      Toast.show({ content: '创建成功', icon: 'success', duration: 750 })
    } else if (dialog.subjectId) {
      await updateSubject(db, dialog.subjectId, {
        name,
        desiredRetention: dialog.retention,
      })
      Toast.show({ content: '已保存', icon: 'success', duration: 750 })
    }
    setDialog(null)
  }

  const toggleSubjectSuspended = async (subject: Subject) => {
    if (subject.suspended) {
      await setSubjectSuspended(db, subject.id, false)
      Toast.show({ content: '已恢复', icon: 'success', duration: 750 })
      return
    }
    const confirmed = await Dialog.confirm({
      content: '该科目下全部知识点将暂停复习，可随时恢复；暂停出题，不影响数据。',
    })
    if (!confirmed) return
    await setSubjectSuspended(db, subject.id, true)
    Toast.show({ content: '已整科搁置', icon: 'success', duration: 750 })
  }

  const confirmDelete = async (subject: Subject) => {
    const count = countOf(subject.id)
    const confirmed = await Dialog.confirm({
      content:
        count > 0
          ? `将同时删除该科目下 ${count} 个知识点，且不可恢复。确定删除「${subject.name}」吗？`
          : `确定删除「${subject.name}」吗？`,
    })
    if (!confirmed) return
    // 级联软删除：先删全部知识点，再删科目本身
    const kps = await listKnowledgePoints(db, subject.id)
    for (const kp of kps) {
      await softDeleteKnowledgePoint(db, kp.id)
    }
    await softDeleteSubject(db, subject.id)
    Toast.show({ content: '已删除', icon: 'success', duration: 750 })
  }

  return (
    <div>
      <NavBar
        back={null}
        right={
          <span className="text-2xl leading-none" onClick={openCreate}>
            +
          </span>
        }
      >
        知识库
      </NavBar>

      {subjects !== undefined && subjects.length === 0 && (
        <EmptyState icon={<AppstoreOutline />} title="暂无科目" hint="点右上角 + 新建" />
      )}

      <List>
        {(subjects ?? []).map((subject, i) => {
          const item = (
            <List.Item
              className={subject.suspended ? 'anim-rise opacity-60' : 'anim-rise'}
              style={{ animationDelay: `${i < 8 ? i * 40 : 0}ms` }}
              clickable
              onClick={() => navigate(`/library/subject/${subject.id}`)}
              description={
                <span className="whitespace-nowrap text-xs text-neutral-400">
                  目标保持率 {subject.desiredRetention.toFixed(2)}
                </span>
              }
              extra={
                isWide ? (
                  /* PC 端无滑动操作：行尾直接给文字小按钮（阻止冒泡避免触发行跳转） */
                  <span className="flex shrink-0 items-center gap-3 text-xs" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="bg-transparent text-neutral-600 hover:text-[color:var(--rh-accent)]"
                      onClick={() => openEdit(subject)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="bg-transparent text-neutral-600 hover:text-[color:var(--rh-accent)]"
                      onClick={() => toggleSubjectSuspended(subject)}
                    >
                      {subject.suspended ? '整科恢复' : '整科搁置'}
                    </button>
                    <button
                      type="button"
                      className="bg-transparent text-[color:var(--rh-brick)] hover:opacity-75"
                      onClick={() => confirmDelete(subject)}
                    >
                      删除
                    </button>
                    {/* 计数列固定最小宽度并右对齐：位数不同（1 条 vs 62 条）时左侧按钮列仍对齐 */}
                    <span className="min-w-14 text-right tabular-nums text-sm text-neutral-400">
                      {countOf(subject.id)} 条
                    </span>
                  </span>
                ) : (
                  <span className="text-sm text-neutral-400">{countOf(subject.id)} 条</span>
                )
              }
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{subject.name}</span>
                {subject.suspended && (
                  <span className="shrink-0">
                    <Tag color="default" fill="outline">
                      已搁置
                    </Tag>
                  </span>
                )}
              </div>
            </List.Item>
          )
          // 移动端保留滑动操作；PC 端无滑动，直接渲染行
          return isWide ? (
            <div key={subject.id}>{item}</div>
          ) : (
            <SwipeAction
              key={subject.id}
              rightActions={[
                {
                  key: 'edit',
                  text: '编辑',
                  onClick: () => openEdit(subject),
                },
                {
                  key: 'suspend',
                  text: subject.suspended ? '整科恢复' : '整科搁置',
                  onClick: () => toggleSubjectSuspended(subject),
                },
                {
                  key: 'delete',
                  text: '删除',
                  color: 'danger',
                  onClick: () => confirmDelete(subject),
                },
              ]}
            >
              {item}
            </SwipeAction>
          )
        })}
      </List>

      <Dialog
        visible={dialog !== null}
        title={dialog?.mode === 'create' ? '新建科目' : '编辑科目'}
        content={
          <>
            <Input
              value={dialog?.name ?? ''}
              placeholder="科目名称"
              clearable
              onChange={(v) => setDialog((prev) => (prev ? { ...prev, name: v } : prev))}
              onEnterPress={confirmName}
            />
            {dialog?.mode === 'edit' && (
              <div className="mt-4">
                <div className="mb-2 flex items-center justify-between text-sm text-neutral-700">
                  <span className="flex items-center gap-1.5">
                    目标保持率
                    <span
                      className="tap-scale flex h-4 w-4 cursor-pointer items-center justify-center border border-neutral-300 text-[10px] leading-none text-neutral-400 hover:border-neutral-400 hover:text-neutral-600"
                      onClick={() =>
                        Dialog.alert({
                          title: '目标保持率是什么？',
                          content: <RetentionHelp />,
                          confirmText: '知道了',
                        })
                      }
                    >
                      ?
                    </span>
                  </span>
                  <span className="font-medium">{dialog.retention.toFixed(2)}</span>
                </div>
                <Slider
                  min={0.8}
                  max={0.98}
                  step={0.01}
                  value={dialog.retention}
                  onChange={(v) => {
                    if (typeof v !== 'number') return
                    // 归一化浮点步进误差，保证档位文案判断稳定
                    const retention = Math.round(v * 100) / 100
                    setDialog((prev) => (prev ? { ...prev, retention } : prev))
                  }}
                />
                <div className="mt-2 text-xs text-neutral-400">
                  {retentionHint(dialog.retention)}
                </div>
              </div>
            )}
          </>
        }
        actions={[
          { key: 'cancel', text: '取消', onClick: () => setDialog(null) },
          { key: 'confirm', text: '确定', bold: true, onClick: confirmName },
        ]}
        onClose={() => setDialog(null)}
      />
    </div>
  )
}
