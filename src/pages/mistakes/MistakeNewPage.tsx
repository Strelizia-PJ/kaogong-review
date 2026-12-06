import { useSearchParams } from 'react-router-dom'
import { db } from '../../db/db'
import { createMistakePoint } from '../../db/repos'
import MistakeForm from './MistakeForm'

export default function MistakeNewPage() {
  const [searchParams] = useSearchParams()
  // 从知识点详情页「+ 新建」进入时预关联该知识点
  const presetKpId = searchParams.get('kp')

  return (
    <MistakeForm
      title="新建易错点"
      initial={{ kpId: presetKpId }}
      onSubmit={async (values) => {
        await createMistakePoint(db, values)
      }}
    />
  )
}
