/** 把 Markdown 源码粗略剥掉语法符号，取前若干行作为纯文本摘要（列表预览用，不求完美） */
export function mistakeSummary(contentMd: string, maxLines = 2): string {
  const plain = contentMd
    .replace(/```[\s\S]*?```/g, ' ') // 围栏代码块
    .replace(/\$\$[\s\S]*?\$\$/g, ' ') // 块级公式
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // 图片 → alt 文本
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, '$1') // 链接 → 链接文字
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '') // 标题 #
    .replace(/^[ \t]{0,3}>[ \t]?/gm, '') // 引用 >
    .replace(/^[ \t]{0,3}([-*+][ \t]+|\d+[.)][ \t]+)/gm, '') // 列表标记
    .replace(/^[ \t]{0,3}([-*_])[ \t]*\1[ \t]*\1.*$/gm, '') // 分割线
    .replace(/(\*\*|__)(.*?)\1/g, '$2') // 粗体
    .replace(/(\*|_)([^*_]*?)\1/g, '$2') // 斜体
    .replace(/`([^`]*)`/g, '$1') // 行内代码
    .replace(/\$([^$]*)\$/g, '$1') // 行内公式
  return plain
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, maxLines)
    .join('\n')
}
