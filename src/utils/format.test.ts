import { describe, expect, it } from 'vitest'
import { cn } from './format'

describe('cn', () => {
  it('joins class names and filters out empty values', () => {
    expect(cn('a', 'b')).toBe('a b')
    expect(cn('a', false, null, undefined, '')).toBe('a')
    expect(cn()).toBe('')
    expect(cn(false, null, undefined, '')).toBe('')
  })
})
