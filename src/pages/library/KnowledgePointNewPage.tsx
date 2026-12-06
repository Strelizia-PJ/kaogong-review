import { useSearchParams } from 'react-router-dom'
import { db } from '../../db/db'
import { createKnowledgePoint } from '../../db/repos'
import KnowledgePointForm from './KnowledgePointForm'

export default function KnowledgePointNewPage() {
  const [searchParams] = useSearchParams()
  const presetSubjectId = searchParams.get('subject') ?? undefined

  return (
    <KnowledgePointForm
      title="新建知识点"
      initial={{ subjectId: presetSubjectId }}
      onSubmit={async (values) => {
        await createKnowledgePoint(db, values)
      }}
    />
  )
}
