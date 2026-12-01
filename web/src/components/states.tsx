// The two states every list screen shares: rows loading, and a failed load with the server's
// message and «Повторить».
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { VStack } from '@astryxdesign/core/Stack'

export function LoadingRows({ label, rows = 3, padding = 6 }: { label: string; rows?: number; padding?: 0 | 6 }) {
  return (
    <VStack gap={3} padding={padding} role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={48} />
      ))}
    </VStack>
  )
}

export function LoadFailed({
  title,
  error,
  onRetry,
  padding = 6,
}: {
  title: string
  error: Error
  onRetry: () => void
  padding?: 0 | 6
}) {
  return (
    <VStack padding={padding}>
      <Banner
        status="error"
        title={title}
        description={error.message}
        endContent={<Button label="Повторить" size="sm" onClick={onRetry} />}
      />
    </VStack>
  )
}
