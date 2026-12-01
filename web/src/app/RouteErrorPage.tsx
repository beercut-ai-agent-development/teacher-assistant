// What a screen shows when it fails to render or to load its code: a plain Russian message with
// a way out, instead of the router's English default page.
import { useRouteError } from 'react-router'
import { Center } from '@astryxdesign/core/Center'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { HStack } from '@astryxdesign/core/Stack'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'

export function RouteErrorPage() {
  const error = useRouteError()
  // The details are for the developer console only; the page never shows them.
  if (import.meta.env.DEV) console.error(error)
  return (
    <Center role="main" axis="both" padding={6} minHeight="100%">
      <EmptyState
        headingLevel={1}
        icon={<Icon icon={ExclamationTriangleIcon} size="lg" />}
        title="На этом экране что-то пошло не так"
        description="Экран не смог отобразиться. Обновите страницу или вернитесь на главную."
        actions={
          <HStack gap={2} wrap="wrap">
            <Button label="Обновить страницу" variant="primary" onClick={() => window.location.reload()} />
            <Button label="На главную" variant="secondary" onClick={() => window.location.assign('/')} />
          </HStack>
        }
      />
    </Center>
  )
}
