import { useLiveQuery } from 'dexie-react-hooks'
import { Button, Dialog, NavBar, Tag, Toast } from 'antd-mobile'
import { useNavigate, useParams } from 'react-router-dom'
import { db } from '../../db/db'
import { softDeleteMistakePoint } from '../../db/repos'
import { getKnowledgePoint, getMistakePoint } from '../../db/queries'
import MarkdownView from '../../components/MarkdownView'
import { goBackOr } from '../../utils/back'

export default function MistakeDetailPage() {
  const { mistakeId = '' } = useParams()
  const navigate = useNavigate()

  // 第三个参数作为加载中的占位，undefined 才表示确认不存在（已删除）
  const mistake = useLiveQuery(async () => {
    return getMistakePoint(db, mistakeId)
  }, [mistakeId], 'loading' as const)

  const kpId = mistake && mistake !== 'loading' ? mistake.kpId : undefined
  const linkedKp = useLiveQuery(async () => {
    if (!kpId) return undefined
    return getKnowledgePoint(db, kpId)
  }, [kpId])

  const confirmDelete = async () => {
    const confirmed = await Dialog.confirm({
      content: '删除后不可恢复，确定删除该易错点吗？',
    })
    if (!confirmed) return
    await softDeleteMistakePoint(db, mistakeId)
    Toast.show({ content: '已删除', icon: 'success', duration: 750 })
    goBackOr(navigate, '/mistakes')
  }

  return (
    <div className="pb-20">
      <NavBar onBack={() => goBackOr(navigate, '/mistakes')}>易错点详情</NavBar>

      {mistake === 'loading' && (
        <div className="pt-16 text-center text-sm text-neutral-400">加载中…</div>
      )}
      {mistake === undefined && (
        <div className="pt-16 text-center text-sm text-neutral-400">
          易错点不存在或已删除
        </div>
      )}

      {mistake && mistake !== 'loading' && (
        <div className="p-4">
          <div className="flex items-center gap-2">
            <span className="rh-count-badge h-7 min-w-7 px-2 text-sm">{mistake.errorCount}</span>
            <span className="text-xs text-neutral-400">错误次数</span>
          </div>

          {linkedKp && (
            <div className="mt-3 text-xs text-neutral-500">
              关联知识点：
              <span
                className="font-medium"
                style={{ color: 'var(--adm-color-primary)' }}
                onClick={() => navigate(`/library/kp/${linkedKp.id}`)}
              >
                {linkedKp.name}
              </span>
            </div>
          )}

          {mistake.tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {mistake.tags.map((tag) => (
                <Tag key={tag} color="primary" fill="outline">
                  {tag}
                </Tag>
              ))}
            </div>
          )}

          <div className="mt-4">
            {mistake.contentMd.trim() ? (
              <MarkdownView content={mistake.contentMd} />
            ) : (
              <div className="py-8 text-center text-sm text-neutral-400">暂无内容</div>
            )}
          </div>
        </div>
      )}

      {mistake && mistake !== 'loading' && (
        <div className="app-bottom-bar flex gap-3 border-t border-neutral-100 bg-white p-3">
          <Button
            block
            color="primary"
            fill="outline"
            onClick={() => navigate(`/mistakes/${mistakeId}/edit`)}
          >
            编辑
          </Button>
          <Button block color="danger" fill="outline" onClick={confirmDelete}>
            删除
          </Button>
        </div>
      )}
    </div>
  )
}
