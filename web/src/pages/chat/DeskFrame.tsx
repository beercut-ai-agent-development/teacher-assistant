// The frame of the desk panel: docked beside the conversation (the `ai-chat` template's resizable
// artifact panel) or, when the conversation would be left too narrow, a drawer. The panel itself
// takes focus when it opens (`frameRef`), so a keyboard user lands in what they opened.
import type { ReactNode, Ref } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { ResizeHandle, type ResizableRegion } from '@astryxdesign/core/Resizable'
import { StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Toolbar } from '@astryxdesign/core/Toolbar'
import { XMarkIcon } from '@heroicons/react/24/outline'

export interface DockedDeskProps {
  title: string
  width: number
  resizable: ResizableRegion
  onClose: () => void
  frameRef: Ref<HTMLElement>
  children: ReactNode
}

/** The panel docked beside the conversation, after its resize handle. */
export function DockedDesk({ title, width, resizable, onClose, frameRef, children }: DockedDeskProps) {
  return (
    <>
      <ResizeHandle direction="horizontal" resizable={resizable} isReversed pillPlacement="start" hasDivider label="Ширина панели" />
      <Card variant="transparent" height="100%" width={width} role="complementary" aria-label={title}>
        <VStack height="100%" ref={frameRef} tabIndex={-1} data-desk-frame="">
          <Toolbar
            label="Панель"
            dividers={['bottom']}
            startContent={
              <Text weight="semibold" maxLines={1}>
                {title}
              </Text>
            }
            endContent={
              <Button label="Закрыть панель" variant="ghost" size="sm" icon={<Icon icon={XMarkIcon} size="sm" />} isIconOnly onClick={onClose} />
            }
          />
          <StackItem size="fill" isScrollable>
            <VStack padding={3}>{children}</VStack>
          </StackItem>
        </VStack>
      </Card>
    </>
  )
}

export interface DeskDrawerProps {
  title: string | null
  onClose: () => void
  children: ReactNode
}

/** The panel as a drawer, when docking would leave the conversation too narrow. */
export function DeskDrawer({ title, onClose, children }: DeskDrawerProps) {
  return (
    <Drawer
      isOpen={title !== null}
      onOpenChange={open => !open && onClose()}
      label={title ?? 'Панель'}
      width={560}
      experimental={{ isFullWidthOnMobile: true }}>
      {title !== null && (
        <Layout
          header={<DrawerHeader title={title} onOpenChange={open => !open && onClose()} />}
          content={<LayoutContent>{children}</LayoutContent>}
        />
      )}
    </Drawer>
  )
}
