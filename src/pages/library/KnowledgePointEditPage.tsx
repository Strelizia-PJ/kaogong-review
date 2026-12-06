import { useLiveQuery } from 'dexie-react-hooks'
import { NavBar } from 'antd-mobile'
import { useNavigate, useParams } from 'react-router-dom'
import { db } from '../../db/db'
import { getKnowledgePoint } from '../../db/queries'
import { updateKnowledgePoint } from '../../db/repos'
import { goBackOr } from '../../utils/back'
import KnowledgePointForm from './KnowledgePointForm'

export default function KnowledgePointEditPage() {
  const { kpId = '' } = useParams()
  const navigate = useNavigate()

  // 第三个参数作为加载中的占位，undefined 才表示确认不存在（已删除）
  const kp = useLiveQuery(() => getKnowledgePoint(db, kpId), [kpId], 'loading' as const)

  // 加载中 / 不存在时表单未渲染（无自带 NavBar），需单独提供返回入口；加载成功后由表单自带 NavBar，避免双层
  if (kp === 'loading' || kp === undefined) {
    return (
      <div>
        <NavBar onBack={() => goBackOr(navigate, '/library')}>编辑知识点</NavBar>
        <div className="pt-16 text-center text-sm text-neutral-400">
          {kp === 'loading' ? '加载中…' : '知识点不存在或已删除'}
        </div>
      </div>
    )
  }

  return (
    <KnowledgePointForm
      title="编辑知识点"
      initial={{
        name: kp.name,
        subjectId: kp.subjectId,
        categoryId: kp.categoryId,
        tags: kp.tags,
        contentMd: kp.contentMd,
      }}
      onSubmit={async (values) => {
        await updateKnowledgePoint(db, kpId, values)
      }}
    />
  )
}
