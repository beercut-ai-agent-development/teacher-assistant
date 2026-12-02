import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AnimatedNumber } from './AnimatedNumber'

describe('AnimatedNumber', () => {
  it('announces only the final value while the digits count', () => {
    const { rerender } = render(<AnimatedNumber value={2} label="Записей в журнале" />)
    expect(screen.getByRole('status', { name: 'Записей в журнале' })).toHaveTextContent(/^2$/)

    rerender(<AnimatedNumber value={1250} label="Записей в журнале" />)
    // The counting digits are hidden from assistive technology; the status holds the end value.
    expect(screen.getByRole('status', { name: 'Записей в журнале' }).textContent?.replace(/\s/g, '')).toBe('1250')
    const digits = screen.getByRole('status', { name: 'Записей в журнале' }).parentElement?.querySelector('[aria-hidden="true"]')
    expect(digits).not.toBeNull()
  })
})
