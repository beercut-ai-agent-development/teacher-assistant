// The application frame: the navigation of the «Layout» section on the left, the top bar with
// the stand time, the theme switch and the account, and the current screen. Built from the
// Astryx `shell-side-nav` template with the TopNav of its `AppShellTopNavWithSideNav` block.
import { Suspense } from 'react'
import { Outlet, useLocation } from 'react-router'
import { AppShell } from '@astryxdesign/core/AppShell'
import { SideNav, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav'
import { TopNav, TopNavHeading } from '@astryxdesign/core/TopNav'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import {
  PlusIcon,
  ArrowRightStartOnRectangleIcon,
  ComputerDesktopIcon,
  MoonIcon,
  SunIcon,
  UserCircleIcon,
} from '@heroicons/react/24/outline'
import { useHealth, useModelUsage } from '../api/queries'
import { formatStandTime } from './format'
import { isNavSelected, NAV } from './nav'
import { RouterLink } from './RouterLink'
import { ScreenLoading } from './ScreenLoading'
import { useSession } from './session'
import { useThemeMode, type ThemeMode } from './theme-mode'
import { NARROW_QUERY, PHONE_BREAKPOINT, PHONE_QUERY, useMediaPreference } from '../motion/useMediaPreference'

export function StandClock() {
  const health = useHealth()
  if (health.data) {
    return (
      <Tooltip content="Время демо-стенда: расписание и сроки считаются от него">
        <Text type="supporting" color="secondary" hasTabularNumbers maxLines={1}>
          {formatStandTime(health.data.now)}
        </Text>
      </Tooltip>
    )
  }
  if (health.isError) {
    return (
      <Text type="supporting" color="secondary" maxLines={1}>
        Сервер не отвечает
      </Text>
    )
  }
  return null
}

/** What the server says about the model: offline mode, not configured, or requests left. */
function ModelStatus() {
  const usage = useModelUsage()
  const data = usage.data
  if (!data) return null
  let text: string
  if (data.offline) text = 'Модель: офлайн-режим'
  else if (!data.configured) text = 'Модель не настроена'
  else if (data.remaining !== null) text = `Запросов к модели осталось: ${data.remaining}`
  else return null
  return (
    <Text type="supporting" color="secondary" hasTabularNumbers maxLines={1}>
      {text}
    </Text>
  )
}

function ThemeSwitch() {
  const { mode, setMode } = useThemeMode()
  return (
    <SegmentedControl label="Тема оформления" size="sm" value={mode} onChange={value => setMode(value as ThemeMode)}>
      <SegmentedControlItem value="system" label="Как в системе" isLabelHidden icon={<Icon icon={ComputerDesktopIcon} size="sm" />} />
      <SegmentedControlItem value="light" label="Светлая" isLabelHidden icon={<Icon icon={SunIcon} size="sm" />} />
      <SegmentedControlItem value="dark" label="Тёмная" isLabelHidden icon={<Icon icon={MoonIcon} size="sm" />} />
    </SegmentedControl>
  )
}

function Account({ isCompact }: { isCompact: boolean }) {
  const { teacher, signOut } = useSession()
  return (
    <DropdownMenu
      alignment="end"
      hasChevron={!isCompact}
      button={{
        label: teacher?.name ?? 'Аккаунт',
        variant: 'ghost',
        icon: <Icon icon={UserCircleIcon} />,
        isIconOnly: isCompact,
      }}
      items={[{ label: 'Выйти', icon: ArrowRightStartOnRectangleIcon, onClick: signOut }]}
    />
  )
}

export function Shell() {
  const { pathname } = useLocation()
  const { appearance } = useThemeMode()
  // One source for the breakpoints: AppShell turns the navigation into a drawer below `sm`
  // (PHONE_QUERY). Below `lg` the top bar drops the stand time (it moves under the navigation)
  // and the account name; on a phone it also drops the model status.
  const isPhone = useMediaPreference(PHONE_QUERY)
  const isNarrow = useMediaPreference(NARROW_QUERY)
  return (
    <AppShell
      className="reload-shell"
      data-appearance={appearance}
      contentPadding={0}
      mobileNav={{ breakpoint: PHONE_BREAKPOINT }}
      topNav={isPhone ? (
        <TopNav
          label="Верхняя панель"
          heading={
            <TopNavHeading
              heading={isPhone ? 'Помощник' : 'Помощник преподавателя'}
              headingHref="/"
              logo={<img className="reload-logo-icon" src="/brand/icon.svg" alt="" />}
            />
          }
          endContent={
            <HStack gap={isPhone ? 1 : 3} vAlign="center">
              {!isNarrow && <StandClock />}
              {!isPhone && <ModelStatus />}
              <ThemeSwitch />
              <Account isCompact={isNarrow} />
            </HStack>
          }
        />
      ) : undefined}
      sideNav={
        <SideNav
          aria-label="Разделы"
          className="reload-nav"
          header={
            <VStack padding={3} gap={4}>
              <RouterLink href="/" aria-label="Помощник преподавателя">
                <img className="reload-brand" src={`/brand/lockup-${appearance}.svg`} alt="" />
              </RouterLink>
              <Button label="Новый разговор" href="/" variant="secondary" icon={<Icon icon={PlusIcon} />} />
            </VStack>
          }
          footer={
            <VStack gap={2} padding={3}>
              {!isPhone && <><Account isCompact={false} /><ThemeSwitch /><ModelStatus /></>}
              <StandClock />
            </VStack>
          }>
          <SideNavSection title="Рабочее пространство">
            {NAV.filter(entry => entry.section === 'workspace').map(entry => (
              <SideNavItem
                key={entry.path}
                label={entry.label}
                icon={entry.icon}
                href={entry.path}
                isSelected={isNavSelected(entry, pathname)}
              />
            ))}
          </SideNavSection>
          <SideNavSection title="Система">
            {NAV.filter(entry => entry.section === 'system').map(entry => (
              <SideNavItem key={entry.path} label={entry.label} icon={entry.icon}
                href={entry.path} isSelected={isNavSelected(entry, pathname)} />
            ))}
          </SideNavSection>
        </SideNav>
      }>
      <Suspense fallback={<ScreenLoading />}>
        <Outlet />
      </Suspense>
    </AppShell>
  )
}
