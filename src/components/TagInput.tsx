import { useRef, useState } from 'react'
import { Input, Tag, type InputRef } from 'antd-mobile'

interface TagInputProps {
  tags: string[]
  onChange: (tags: string[]) => void
  placeholder?: string
}

/** 标签输入器：chips 展示（点 × 删除）+ 回车/确认添加（去空格、去重、拒空串） */
export default function TagInput({ tags, onChange, placeholder = '输入标签后回车添加' }: TagInputProps) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<InputRef>(null)

  const addTag = () => {
    const t = draft.trim()
    if (!t) return
    if (!tags.includes(t)) onChange([...tags, t])
    setDraft('')
    inputRef.current?.nativeElement?.focus()
  }

  const removeTag = (target: string) => {
    onChange(tags.filter((t) => t !== target))
  }

  return (
    <div>
      {tags.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {tags.map((tag) => (
            <Tag
              key={tag}
              color="primary"
              fill="outline"
              onClick={() => removeTag(tag)}
            >
              {tag}
              <span className="ml-1 text-neutral-400">×</span>
            </Tag>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            ref={inputRef}
            value={draft}
            placeholder={placeholder}
            enterKeyHint="done"
            clearable
            onChange={setDraft}
            onEnterPress={addTag}
          />
        </div>
        <button
          type="button"
          className="shrink-0 text-sm font-medium"
          style={{ color: 'var(--adm-color-primary)' }}
          onClick={addTag}
        >
          添加
        </button>
      </div>
    </div>
  )
}
