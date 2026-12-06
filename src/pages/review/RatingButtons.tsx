import type { Card } from 'ts-fsrs'
import { Rating, reviewCard } from '../../fsrs/engine'
import { cn } from '../../utils/format'
import { formatInterval } from '../../utils/interval'

/**
 * 四档评分：FSRS 枚举 → 中文文案 + 配色。
 * 色板取自 RhineLabUI：忘了=砖红（--rh-brick）、困难=琥珀、良好=橄榄绿、简单=石板蓝灰，
 * 方形 1px 线框 + 淡语义底（.rate-* 类见 index.css，暗色自动切换）。
 */
const RATING_OPTIONS = [
  { rating: Rating.Again, label: '忘了', className: 'rate-again' },
  { rating: Rating.Hard, label: '困难', className: 'rate-hard' },
  { rating: Rating.Good, label: '良好', className: 'rate-good' },
  { rating: Rating.Easy, label: '简单', className: 'rate-easy' },
] as const

interface RatingButtonsProps {
  /** 当前卡片，用于预演各档的下次间隔 */
  card: Card
  /** 评分提交中，禁止重复点击 */
  disabled?: boolean
  onRate: (rating: Rating) => void
}

export default function RatingButtons({ card, disabled = false, onRate }: RatingButtonsProps) {
  const now = new Date()
  return (
    <div className="flex gap-2">
      {RATING_OPTIONS.map(({ rating, label, className }, index) => {
        // 不落库的纯预演：取该档评分后的下次到期时间换算成间隔文案
        const interval = formatInterval(reviewCard(card, rating, now).card.due, now)
        return (
          <button
            key={rating}
            type="button"
            disabled={disabled}
            onClick={() => onRate(rating)}
            style={{ animationDelay: `${index * 40}ms` }}
            className={cn(
              'anim-rise tap-scale rate-btn flex min-h-[56px] flex-1 flex-col items-center justify-center px-1',
              'disabled:cursor-not-allowed disabled:opacity-50',
              className,
            )}
          >
            <span className="text-sm font-medium">{label}</span>
            <span className="mt-0.5 text-[10px] opacity-75">{interval}</span>
          </button>
        )
      })}
    </div>
  )
}
