import { describe, expect, it } from 'vitest'
import {
  autoNameFromContent,
  blankSelection,
  countBlanks,
  hasCloze,
  parseCloze,
  removeBlankAt,
  stripCloze,
} from './cloze'

describe('cloze 挖空工具', () => {
  it('hasCloze 识别标记', () => {
    expect(hasCloze('普通内容')).toBe(false)
    expect(hasCloze('前==答案==后')).toBe(true)
    expect(hasCloze('==\n==')).toBe(false) // 跨行非法不算
  })

  it('parseCloze 分段', () => {
    expect(parseCloze('前==答案==后')).toEqual([
      { kind: 'text', text: '前' },
      { kind: 'blank', text: '答案' },
      { kind: 'text', text: '后' },
    ])
    // 多个空
    expect(parseCloze('==甲==中==乙==')).toEqual([
      { kind: 'blank', text: '甲' },
      { kind: 'text', text: '中' },
      { kind: 'blank', text: '乙' },
    ])
    // 不成对开标记按普通文本，保证拼接无损（可能拆为相邻 text 段）
    expect(parseCloze('a==b').map((s) => s.text).join('')).toBe('a==b')
    expect(parseCloze('a==b').every((s) => s.kind === 'text')).toBe(true)
    // 空段非法 ==== 回退文本
    expect(parseCloze('a====b').map((s) => s.text).join('')).toBe('a====b')
    expect(parseCloze('a====b').every((s) => s.kind === 'text')).toBe(true)
  })

  it('stripCloze 去标记', () => {
    expect(stripCloze('前==答案==后==乙==')).toBe('前答案后乙')
    expect(stripCloze('无标记')).toBe('无标记')
  })

  it('autoNameFromContent 摘要命名', () => {
    expect(autoNameFromContent('==短==文')).toBe('短文')
    const long = '一二三四五六七八九十一二三四五六七八九十一'
    expect(autoNameFromContent(long)).toBe('一二三四五六七八九十一二三四五六七八九十…')
    // 换行截断：只取首行
    expect(autoNameFromContent('第一行\n第二行')).toBe('第一行')
  })

  it('blankSelection 在纯文本上挖空', () => {
    expect(blankSelection('abcdef', 2, 5)).toBe('ab==cde==f')
    // 已有空之后再挖：stripped 偏移正确映射（content 中 'f' 位于下标 9，而非朴素的 7）
    expect(blankSelection('a==BC==defg', 5, 7)).toBe('a==BC==de==fg==')
  })

  it('blankSelection 拒绝非法选区', () => {
    // 与已有空重叠
    expect(blankSelection('a==BC==d', 1, 3)).toBeNull()
    expect(blankSelection('a==BC==d', 2, 4)).toBeNull()
    // 含禁止字符（公式/Markdown/换行）
    expect(blankSelection('a$b', 0, 3)).toBeNull()
    expect(blankSelection('a*b', 0, 3)).toBeNull()
    expect(blankSelection('a_b', 0, 3)).toBeNull()
    expect(blankSelection('a\nb', 0, 3)).toBeNull()
    // 空选区
    expect(blankSelection('abc', 1, 1)).toBeNull()
  })

  it('removeBlankAt 删空', () => {
    expect(removeBlankAt('a==B==c==D==e', 0)).toBe('aBc==D==e')
    expect(removeBlankAt('a==B==c==D==e', 1)).toBe('a==B==cDe')
    expect(removeBlankAt('a==B==c', 5)).toBe('a==B==c') // 越界原样返回
  })

  it('countBlanks 统计', () => {
    expect(countBlanks('a==B==c==D==e')).toBe(2)
    expect(countBlanks('无')).toBe(0)
  })
})
