import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { refreshAfterTurn } from './chat'

describe('refreshAfterTurn', () => {
  it('invalidates everything a turn may change', () => {
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    refreshAfterTurn(client, 'cnv_1')
    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey))
    expect(keys.sort()).toEqual(
      [
        ['conversations', 'list'],
        ['conversations', 'messages', 'cnv_1'],
        ['drafts'],
        ['publications'],
        ['audit'],
        ['files'],
        ['model', 'usage'],
        ['previews'],
      ]
        .map(key => JSON.stringify(key))
        .sort(),
    )
  })
})
