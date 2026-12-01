import { useEffect } from 'react'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderRoutes, stubApi } from './render'

describe('test renders', () => {
  it('run under React.StrictMode, as the app does: an effect is set up, torn down and set up again', () => {
    const log: string[] = []
    function Probe() {
      useEffect(() => {
        log.push('mount')
        return () => {
          log.push('unmount')
        }
      }, [])
      return null
    }
    render(<Probe />)
    expect(log).toEqual(['mount', 'unmount', 'mount'])
  })

  it('applies to the shared route helper too', () => {
    stubApi({})
    let effects = 0
    function Probe() {
      useEffect(() => {
        effects += 1
      }, [])
      return null
    }
    renderRoutes([{ path: '/', element: <Probe /> }], '/')
    expect(effects).toBe(2)
  })
})
