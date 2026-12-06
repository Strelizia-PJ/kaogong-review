import { useLiveQuery } from 'dexie-react-hooks'
import { NavBar } from 'antd-mobile'
import { useNavigate, useParams } from 'react-router-dom'
import { db } from '../../db/db'
import { updateMistakePoint } from '../../db/repos'
import { getMistakePoint } from '../../db/queries'
import { goBackOr } from '../../utils/back'
import MistakeForm from './MistakeForm'

export default function MistakeEditPage() {
  const { mistakeId = '' } = useParams()
  const navigate = useNavigate()

  // 第三个参数作为加载中的占位，undefined 才表示确认不存在（已删除）
  const mistake = useLiveQuery(async () => {
    return getMistakePoint(db, mistakeId)
  }, [mistakeId], 'loading' as const)

  // 加载中 / 不存在时表单未渲染（无自带 NavBar），需单独提供返回入口；加载成功后由表单自带 NavBar，避免双层
  if (mistake === 'loading' || mistake === undefined) {
    return (
      <div>
        <NavBar onBack={() => goBackOr(navigate, '/mistakes')}>编辑易错点</NavBar>
        <div className="pt-16 text-center text-sm text-neutral-400">
          {mistake === 'loading' ? '加载中…' : '易错点不存在或已删除'}
        </div>
      </div>
    )
  }

  return (
    <MistakeForm
      title="编辑易错点"
      initial={{
        contentMd: mistake.contentMd,
        tags: mistake.tags,
        kpId: mistake.kpId,
      }}
      onSubmit={async (values) => {
        await updateMistakePoint(db, mistakeId, values)
      }}
    />
  )
}
