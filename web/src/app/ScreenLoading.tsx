import { Center } from '@astryxdesign/core/Center'
import { Spinner } from '@astryxdesign/core/Spinner'

/** Shown while the code of a screen loads. */
export function ScreenLoading() {
  return (
    <Center axis="both" padding={6} minHeight="100%">
      <Spinner size="lg" aria-label="Загружаю экран" />
    </Center>
  )
}
