// The page clears one-shot router state (the wish to focus the composer, a work to attach) after
// using it. The router moves at once; React renders the move later, in a transition. A query that
// settles in between renders the page at the old address, and its effect must not send the
// router back there. In CI this threw the teacher from «Новый разговор» back to /c/cnv_1.
//
// Its own file on purpose: the screen it leaves for (`/drafts`) must not be loaded yet. Its lazy
// chunk is what holds React's transition open here, deterministically, the way a slow runner did.
import { act, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { deferred, json, renderSignedIn } from '../../test/render'
import { conversationsStub, historyAfterTurn } from './testKit'

describe('clearing router state', () => {
  it('never takes the teacher back to a page they have just left', async () => {
    const messages = deferred()
    const { router } = renderSignedIn('/', {
      ...conversationsStub,
      'GET /api/conversations/cnv_1/messages': () => messages.promise,
      'GET /api/drafts': () => json(200, { drafts: [] }),
    })
    await screen.findByRole('heading', { name: 'Чем помочь сегодня?' })
    // A reply opened the new conversation and asked for the composer's focus; its messages load.
    await act(async () => {
      await router.navigate('/c/cnv_1', { state: { focusComposer: true } })
    })
    const stored = await historyAfterTurn()['GET /api/conversations/cnv_1/messages'](undefined, '')
    // The teacher leaves; before React renders that, the messages arrive at the old address.
    await act(async () => {
      void router.navigate('/drafts')
      messages.resolve(stored)
      await messages.promise
    })
    // Before the fix the stale clearing replaced /drafts with /c/cnv_1: the drafts never showed.
    expect(await screen.findByRole('heading', { name: 'Черновики' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/drafts')
  })
})
