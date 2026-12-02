// Pull to refresh whose spinner answers the teacher's own pull only. A background read — a list
// opened after the chat changed its data — stays quiet behind the data already shown: on iOS a
// RefreshControl told it is refreshing as the list appears keeps its spinner, and the gap above
// the list, after the read has ended.
import { useState } from 'react'

export function usePullRefresh(...refetches: (() => Promise<unknown>)[]) {
  const [isPulling, setIsPulling] = useState(false)
  return {
    refreshing: isPulling,
    onRefresh: () => {
      setIsPulling(true)
      void Promise.allSettled(refetches.map(refetch => refetch())).then(() => setIsPulling(false))
    },
  }
}
