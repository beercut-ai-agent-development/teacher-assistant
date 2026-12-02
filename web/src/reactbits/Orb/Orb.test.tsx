// The vendored Orb tells its owner when WebGL will not draw after all (no context, a program that
// does not link), so the owner can put the static disc back instead of leaving a blank hole.
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Orb from './Orb'

afterEach(() => vi.restoreAllMocks())

describe('Orb', () => {
  it('reports a failure when the canvas gives no WebGL2 context', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const onFail = vi.fn()
    render(<Orb onFail={onFail} />)
    expect(onFail).toHaveBeenCalled()
  })
})
