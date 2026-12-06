import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Button, Dialog, Input, NavBar, Picker, Segmented, Tag, TextArea, Toast } from 'antd-mobile'
import { useNavigate } from 'react-router-dom'
import { db } from '../../db/db'
import { getCategories, listSubjects } from '../../db/queries'
import { createCategory } from '../../db/repos'
import { goBackOr } from '../../utils/back'
import { autoNameFromContent, countBlanks, hasCloze, stripCloze } from '../../utils/cloze'
import MarkdownView from '../../components/MarkdownView'
import TagInput from '../../components/TagInput'
import ClozeEditor from '../../components/ClozeEditor'

export interface KnowledgePointFormValues {
  name: string
  subjectId: string
  /** null 表示未分类 */
  categoryId: string | null
  tags: string[]
  contentMd: string
}

interface KnowledgePointFormProps {
  /** NavBar 标题（新建 / 编辑页各自传入） */
  title: string
  initial?: Partial<KnowledgePointFormValues>
  /** 保存动作由页面注入（新建 / 编辑分别调用不同 repo） */
  onSubmit: (values: KnowledgePointFormValues) => Promise<void>
}

/** 新建 / 编辑知识点共用表单（自带 NavBar，保存按钮在右侧，避免软键盘遮挡） */
export default function KnowledgePointForm({ title, initial, onSubmit }: KnowledgePointFormProps) {
  const navigate = useNavigate()
  const subjects = useLiveQuery(() => listSubjects(db), [])

  // 录入模式：普通（标题 + 内容）| 挖空（整段文字划词挖空，无必填标题）；
  // 编辑已有知识点时按内容是否含 ==标记== 自动选中
  const [mode, setMode] = useState<'normal' | 'cloze'>(() =>
    initial?.contentMd && hasCloze(initial.contentMd) ? 'cloze' : 'normal',
  )
  const [name, setName] = useState(initial?.name ?? '')
  const [subjectId, setSubjectId] = useState(initial?.subjectId ?? '')
  const [categoryId, setCategoryId] = useState<string | null>(initial?.categoryId ?? null)
  const [tags, setTags] = useState<string[]>(initial?.tags ?? [])
  const [contentMd, setContentMd] = useState(initial?.contentMd ?? '')
  const [tab, setTab] = useState<'edit' | 'preview'>('edit')
  // 挖空模式内部子态：editing（大文本框）| selecting（划词勾选）
  const [clozeStage, setClozeStage] = useState<'editing' | 'selecting'>('editing')
  const [pickerVisible, setPickerVisible] = useState(false)
  const [categoryDialogVisible, setCategoryDialogVisible] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [saving, setSaving] = useState(false)

  // 随科目联动的子类列表：未选科目时空列表
  const categories = useLiveQuery(
    () => (subjectId ? getCategories(db, subjectId) : Promise.resolve([])),
    [subjectId],
  )

  const subjectName = subjects?.find((s) => s.id === subjectId)?.name

  // 无上层历史时的兜底路由：已选科目则回该科目详情（新建常从科目详情带 ?subject 进入），否则回知识库
  const backFallback = subjectId ? `/library/subject/${subjectId}` : '/library'

  // 科目切换后子类列表重查；已选子类不属于新科目（或已被删）时清空。列表未加载完不动，避免误清预填值
  useEffect(() => {
    if (categories !== undefined && categoryId !== null && !categories.some((c) => c.id === categoryId)) {
      setCategoryId(null)
    }
  }, [categories, categoryId])

  const handleSave = async () => {
    if (!subjectId || !subjects?.some((s) => s.id === subjectId)) {
      Toast.show('请选择所属科目')
      return
    }
    let savedName = name.trim()
    if (mode === 'cloze') {
      if (!stripCloze(contentMd).trim()) {
        Toast.show('请输入内容')
        return
      }
      // 挖空模式标题可选：留空自动取内容首行摘要
      if (!savedName) savedName = autoNameFromContent(contentMd)
      if (countBlanks(contentMd) === 0) {
        Toast.show('还没有挖空：保存后可随时回来补充')
      }
    } else {
      if (!savedName) {
        Toast.show('请输入知识点名称')
        return
      }
    }
    setSaving(true)
    try {
      await onSubmit({ name: savedName, subjectId, categoryId, tags, contentMd })
      Toast.show({ content: '保存成功', icon: 'success', duration: 750 })
      goBackOr(navigate, backFallback)
    } finally {
      setSaving(false)
    }
  }

  // 表单内新建子类：同名直接选中既有，否则追加到该科目末尾并选中
  const handleCreateCategory = async () => {
    const name = newCategoryName.trim()
    if (!name) {
      Toast.show('请输入子类名称')
      return
    }
    if (!subjectId || !subjects?.some((s) => s.id === subjectId)) {
      Toast.show('请先选择所属科目')
      return
    }
    const list = categories ?? []
    const existing = list.find((c) => c.name === name)
    if (existing) {
      setCategoryId(existing.id)
    } else {
      const sortOrder = list.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1
      const created = await createCategory(db, { subjectId, name, sortOrder })
      setCategoryId(created.id)
    }
    setNewCategoryName('')
    setCategoryDialogVisible(false)
  }

  // 无科目时引导先去新建科目
  const noSubject = subjects !== undefined && subjects.length === 0

  return (
    <div>
      <NavBar
        onBack={() => goBackOr(navigate, backFallback)}
        right={
          <Button size="small" color="primary" loading={saving} onClick={handleSave}>
            保存
          </Button>
        }
      >
        {title}
      </NavBar>

      {noSubject ? (
        <div className="px-8 pt-20 text-center text-sm text-neutral-400">
          <p>还没有科目，请先返回知识库新建科目</p>
          <Button
            className="mt-4"
            color="primary"
            fill="outline"
            onClick={() => navigate('/library')}
          >
            去新建科目
          </Button>
        </div>
      ) : (
        <div className="space-y-3 p-3">
          {/* 录入模式切换：普通 = 标题 + 内容翻面；挖空 = 整段文字划词挖空（无必填标题） */}
          <Segmented
            block
            value={mode}
            onChange={(v) => setMode(v as 'normal' | 'cloze')}
            options={[
              { label: '普通知识点', value: 'normal' },
              { label: '挖空知识点', value: 'cloze' },
            ]}
          />

          {mode === 'cloze' && (
            <div>
              <div className="mb-1 text-sm text-neutral-500">标题（可选）</div>
              <Input
                value={name}
                placeholder="留空自动截取内容首行"
                clearable
                onChange={setName}
              />
            </div>
          )}

          {mode === 'normal' && (
            <div>
              <div className="mb-1 text-sm text-neutral-500">名称</div>
              <Input
                value={name}
                placeholder="知识点名称（必填）"
                clearable
                onChange={setName}
              />
            </div>
          )}

          <div>
            <div className="mb-1 text-sm text-neutral-500">所属科目</div>
            {/* antd-mobile 对 readonly input 施加 pointer-events:none，点击触发器必须挂在外层 */}
            <div className="cursor-pointer" onClick={() => setPickerVisible(true)}>
              <Input value={subjectName ?? ''} placeholder="请选择科目" readOnly />
            </div>
          </div>

          <div>
            <div className="mb-1 text-sm text-neutral-500">子类（可选）</div>
            {/* 单选 chip：点「未分类」即清空，同名新建直接选中既有 */}
            {subjectId ? (
              <div className="flex flex-wrap gap-2">
                <Tag color="primary" fill={categoryId === null ? 'solid' : 'outline'} onClick={() => setCategoryId(null)}>
                  未分类
                </Tag>
                {(categories ?? []).map((c) => (
                  <Tag
                    key={c.id}
                    color="primary"
                    fill={categoryId === c.id ? 'solid' : 'outline'}
                    onClick={() => setCategoryId(c.id)}
                  >
                    {c.name}
                  </Tag>
                ))}
                <Tag color="primary" fill="outline" onClick={() => setCategoryDialogVisible(true)}>
                  + 新建
                </Tag>
              </div>
            ) : (
              <div className="py-1 text-sm text-neutral-400">请先选择所属科目</div>
            )}
          </div>

          <div>
            <div className="mb-1 text-sm text-neutral-500">标签</div>
            <TagInput tags={tags} onChange={setTags} />
          </div>

          {mode === 'normal' ? (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm text-neutral-500">内容</span>
                <Segmented
                  value={tab}
                  onChange={(v) => setTab(v as 'edit' | 'preview')}
                  options={[
                    { label: '编辑', value: 'edit' },
                    { label: '预览', value: 'preview' },
                  ]}
                />
              </div>
              {tab === 'edit' ? (
                <TextArea
                  value={contentMd}
                  placeholder="支持 Markdown 与数学公式：行内 $...$，块级 $$...$$"
                  autoSize={{ minRows: 8, maxRows: 20 }}
                  onChange={setContentMd}
                />
              ) : contentMd.trim() ? (
                <MarkdownView content={contentMd} />
              ) : (
                <div className="py-8 text-center text-sm text-neutral-400">暂无内容</div>
              )}
            </div>
          ) : (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm text-neutral-500">内容</span>
                <Segmented
                  value={clozeStage}
                  onChange={(v) => setClozeStage(v as 'editing' | 'selecting')}
                  options={[
                    { label: '输入', value: 'editing' },
                    { label: '勾选', value: 'selecting' },
                  ]}
                />
              </div>
              {clozeStage === 'editing' ? (
                <TextArea
                  value={contentMd}
                  placeholder="粘贴或输入整段文字（挖空模式不支持 Markdown 与公式）"
                  autoSize={{ minRows: 8, maxRows: 20 }}
                  onChange={setContentMd}
                />
              ) : stripCloze(contentMd).trim() ? (
                <ClozeEditor value={contentMd} onChange={setContentMd} />
              ) : (
                <div className="py-8 text-center text-sm text-neutral-400">
                  请先在「输入」中录入整段文字
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <Picker
        columns={[(subjects ?? []).map((s) => ({ label: s.name, value: s.id }))]}
        visible={pickerVisible}
        value={subjectId ? [subjectId] : []}
        onClose={() => setPickerVisible(false)}
        onConfirm={(values) => {
          if (values[0]) setSubjectId(values[0] as string)
          setPickerVisible(false)
        }}
      />

      <Dialog
        visible={categoryDialogVisible}
        title="新建子类"
        content={
          <Input
            value={newCategoryName}
            placeholder="子类名称"
            clearable
            onChange={setNewCategoryName}
            onEnterPress={handleCreateCategory}
          />
        }
        actions={[
          { key: 'cancel', text: '取消', onClick: () => setCategoryDialogVisible(false) },
          { key: 'confirm', text: '确定', bold: true, onClick: handleCreateCategory },
        ]}
        onClose={() => setCategoryDialogVisible(false)}
      />
    </div>
  )
}
