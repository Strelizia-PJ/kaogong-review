/**
 * 挖空知识点（Cloze）工具：以 ==文字== 内联标记存于 contentMd。
 * 标记内的文字即被挖空的答案；所有函数为纯函数，供录入编辑器与展示视图共用。
 * stripped 文本 = 去掉全部 == 标记后的纯文本；编辑器 DOM 按 stripped 文本渲染，
 * 因此选区偏移先落在 stripped 坐标系，再由 blankSelection 映射回 content 坐标系。
 */

export type ClozeSegment =
  | { kind: 'text'; text: string }
  | { kind: 'blank'; text: string }

/** 是否含挖空标记（复习页分流/表单模式自动识别用） */
export function hasCloze(content: string): boolean {
  return /==[^=\n]+==/.test(content)
}

/** 解析为分段序列：text 段与 blank 段交替；不成对的 == 按普通文本处理 */
export function parseCloze(content: string): ClozeSegment[] {
  const segments: ClozeSegment[] = []
  let rest = content
  while (rest.length > 0) {
    const start = rest.indexOf('==')
    if (start === -1) {
      segments.push({ kind: 'text', text: rest })
      break
    }
    const end = rest.indexOf('==', start + 2)
    if (end === -1) {
      // 只有开标记：剩余全部按普通文本（含该标记原样），保证无损
      segments.push({ kind: 'text', text: rest })
      break
    }
    const blankText = rest.slice(start + 2, end)
    if (blankText.length === 0 || blankText.includes('\n')) {
      // 空段或跨行段非法：开标记按普通文本继续扫描
      segments.push({ kind: 'text', text: rest.slice(0, start + 2) })
      rest = rest.slice(start + 2)
      continue
    }
    if (start > 0) segments.push({ kind: 'text', text: rest.slice(0, start) })
    segments.push({ kind: 'blank', text: blankText })
    rest = rest.slice(end + 2)
  }
  return segments
}

/** 去掉全部 == 标记的纯文本（复习翻面/详情页全文展示） */
export function stripCloze(content: string): string {
  return parseCloze(content)
    .map((s) => s.text)
    .join('')
}

/** 挖空模式自动命名：取 stripped 文本首行（换行截断），≤20 字直接用，超长加 … */
export function autoNameFromContent(content: string): string {
  const firstLine = stripCloze(content).split('\n')[0]?.trim() ?? ''
  if (firstLine.length <= 20) return firstLine
  return `${firstLine.slice(0, 20)}…`
}

/**
 * 第一版挖空限制（纯文本段）：选区不得包含 Markdown/公式语法字符或换行。
 * 命中即拒绝，返回 null；调用方负责提示。
 */
const FORBIDDEN_CHARS = /[$`*_|#]|\n/

/**
 * 在 stripped 坐标系选区 [start, end) 上挖空，返回新的 content；非法选区返回 null。
 * 非法 = 空选区、与已有空重叠、含禁止字符。
 */
export function blankSelection(
  content: string,
  start: number,
  end: number,
): string | null {
  if (start >= end) return null
  const segments = parseCloze(content)
  // stripped 坐标系 → content 坐标系：text 段起点即 content 偏移；
  // blank 段 text 在 content 中前移 2（开标记）后开始，段间累计差 = 4/空（两对 ==）
  let stripped = 0
  let contentOffset = 0
  let contentStart = -1
  let contentEnd = -1
  for (const seg of segments) {
    const segLen = seg.text.length
    const segContentStart = contentOffset + (seg.kind === 'blank' ? 2 : 0)
    if (contentStart === -1 && start >= stripped && start < stripped + segLen) {
      if (seg.kind === 'blank') return null // 起点落在已有空内
      contentStart = segContentStart + (start - stripped)
    }
    if (contentEnd === -1 && end > stripped && end <= stripped + segLen) {
      if (seg.kind === 'blank') return null // 终点落在已有空内
      contentEnd = segContentStart + (end - stripped)
    }
    stripped += segLen
    contentOffset += segLen + (seg.kind === 'blank' ? 4 : 0)
  }
  if (contentStart === -1 || contentEnd === -1) return null
  const selected = content.slice(contentStart, contentEnd)
  if (FORBIDDEN_CHARS.test(selected)) return null
  return `${content.slice(0, contentStart)}==${selected}==${content.slice(contentEnd)}`
}

/** 删除第 index 个空（0 起，按出现顺序）；越界返回原内容 */
export function removeBlankAt(content: string, blankIndex: number): string {
  const segments = parseCloze(content)
  let seen = 0
  let offset = 0
  for (const seg of segments) {
    if (seg.kind === 'blank') {
      if (seen === blankIndex) {
        return content.slice(0, offset) + seg.text + content.slice(offset + seg.text.length + 4)
      }
      seen++
      offset += seg.text.length + 4
    } else {
      offset += seg.text.length
    }
  }
  return content
}

/** 空数量（保存前的「至少挖一处」提醒用） */
export function countBlanks(content: string): number {
  return parseCloze(content).filter((s) => s.kind === 'blank').length
}
