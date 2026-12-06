import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Button, Input, NavBar, Picker, Segmented, TextArea, Toast } from 'antd-mobile'
import { useNavigate } from 'react-router-dom'
import { db } from '../../db/db'
import { listKnowledgePoints, listSubjects } from '../../db/queries'
import { goBackOr } from '../../utils/back'
import MarkdownView from '../../components/MarkdownView'
import TagInput from '../../components/TagInput'

export interface MistakeFormValues {
  contentMd: string
  tags: string[]
  /** null 表示不关联知识点 */
  kpId: string | null
}

interface MistakeFormProps {
  /** NavBar 标题（新建 / 编辑页各自传入） */
  title: string
  initial?: Partial<MistakeFormValues>
  /** 保存动作由页面注入（新建 / 编辑分别调用不同 repo） */
  onSubmit: (values: MistakeFormValues) => Promise<void>
}

/** 关联知识点 Picker 的「不关联」哨兵值（列值需为字符串，保存时映射回 null） */
const NO_KP = ''

/** 新建 / 编辑易错点共用表单（自带 NavBar，保存按钮在右侧，避免软键盘遮挡） */
export default function MistakeForm({ title, initial, onSubmit }: MistakeFormProps) {
  const navigate = useNavigate()
  const subjects = useLiveQuery(() => listSubjects(db), [])
  const kps = useLiveQuery(() => listKnowledgePoints(db), [])

  const [contentMd, setContentMd] = useState(initial?.contentMd ?? '')
  const [tags, setTags] = useState<string[]>(initial?.tags ?? [])
  const [kpId, setKpId] = useState<string | null>(initial?.kpId ?? null)
  const [tab, setTab] = useState<'edit' | 'preview'>('edit')
  const [pickerVisible, setPickerVisible] = useState(false)
  const [saving, setSaving] = useState(false)

  const linkedKpName = kpId ? kps?.find((kp) => kp.id === kpId)?.name : undefined

  // 级联列：第 1 列科目（含「不关联」），第 2 列为该科目下的知识点
  const buildColumns = (values: (string | number | null)[]) => {
    const subjectId = typeof values[0] === 'string' ? values[0] : NO_KP
    const subjectCol = [
      { label: '不关联', value: NO_KP },
      ...(subjects ?? []).map((s) => ({ label: s.name, value: s.id })),
    ]
    const kpsOfSubject =
      subjectId === NO_KP ? [] : (kps ?? []).filter((kp) => kp.subjectId === subjectId)
    const kpCol =
      subjectId === NO_KP
        ? [{ label: '不关联', value: NO_KP }]
        : kpsOfSubject.length > 0
          ? kpsOfSubject.map((kp) => ({ label: kp.name, value: kp.id }))
          : [{ label: '（该科目暂无知识点）', value: NO_KP }]
    return [subjectCol, kpCol]
  }

  // 由 kpId 反推 Picker 选中值：[科目 id, 知识点 id]；不关联或知识点已删则归位「不关联」
  const pickerValue = (() => {
    const linkedKp = kpId ? (kps ?? []).find((kp) => kp.id === kpId) : undefined
    return linkedKp ? [linkedKp.subjectId, linkedKp.id] : [NO_KP, NO_KP]
  })()

  const handleSave = async () => {
    if (!contentMd.trim()) {
      Toast.show('请输入易错点内容')
      return
    }
    // 知识点可能已被删除（删除知识点不清理易错点引用），保存前与 Picker 展示一致地归一化为不关联
    const savedKpId = kpId && (kps ?? []).some((kp) => kp.id === kpId) ? kpId : null
    setSaving(true)
    try {
      await onSubmit({ contentMd, tags, kpId: savedKpId })
      Toast.show({ content: '保存成功', icon: 'success', duration: 750 })
      goBackOr(navigate, '/mistakes')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <NavBar
        onBack={() => goBackOr(navigate, '/mistakes')}
        right={
          <Button size="small" color="primary" loading={saving} onClick={handleSave}>
            保存
          </Button>
        }
      >
        {title}
      </NavBar>

      <div className="space-y-3 p-3">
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
              placeholder="哪里容易出错、错因与正确思路，支持 Markdown 与数学公式"
              autoSize={{ minRows: 8, maxRows: 20 }}
              onChange={setContentMd}
            />
          ) : contentMd.trim() ? (
            <MarkdownView content={contentMd} />
          ) : (
            <div className="py-8 text-center text-sm text-neutral-400">暂无内容</div>
          )}
        </div>

        <div>
          <div className="mb-1 text-sm text-neutral-500">标签</div>
          <TagInput tags={tags} onChange={setTags} />
        </div>

        <div>
          <div className="mb-1 text-sm text-neutral-500">关联知识点（可选）</div>
          {/* antd-mobile 对 readonly input 施加 pointer-events:none，点击触发器必须挂在外层 */}
          <div className="cursor-pointer" onClick={() => setPickerVisible(true)}>
            <Input value={linkedKpName ?? ''} placeholder="不关联" readOnly />
          </div>
        </div>
      </div>

      <Picker
        columns={buildColumns}
        visible={pickerVisible}
        value={pickerValue}
        onClose={() => setPickerVisible(false)}
        onConfirm={(values) => {
          const [subjectVal, kpVal] = values
          if (typeof subjectVal !== 'string' || subjectVal === NO_KP) {
            setKpId(null)
          } else if (typeof kpVal === 'string' && kpVal !== NO_KP) {
            setKpId(kpVal)
          } else {
            setKpId(null)
          }
          setPickerVisible(false)
        }}
      />
    </div>
  )
}
