// The application frame: the navigation of the «Layout» section on the left, the top bar with
// the stand time, the theme switch and the account, and the current screen. Built from the
// Astryx `shell-side-nav` template with the TopNav of its `AppShellTopNavWithSideNav` block.
import { Outlet, useLocation } from 'react-router'
import { AppShell } from '@astryxdesign/core/AppShell'
import { SideNav, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav'
import { TopNav, TopNavHeading } from '@astryxdesign/core/TopNav'
import { NavIcon } from '@astryxdesign/core/NavIcon'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import {
  AcademicCapIcon,
  ArrowRightStartOnRectangleIcon,
  ComputerDesktopIcon,
  MoonIcon,
  SunIcon,
  UserCircleIcon,
} from '@heroicons/react/24/outline'
import { useHealth } from '../api/queries'
import { formatStandTime } from './format'
import { isNavSelected, NAV } from './nav'
import { useSession } from './session'
import { useThemeMode, type ThemeMode } from './theme-mode'
import { PHONE_QUERY, useMediaPreference } from '../motion/useMediaPreference'

function StandClock() {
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
  // On a phone the top bar keeps only the controls; the stand time moves under the navigation.
  const isCompact = useMediaPreference(PHONE_QUERY)
  return (
    <AppShell
      contentPadding={0}
      topNav={
        <TopNav
          label="Верхняя панель"
          heading={
            <TopNavHeading
              heading={isCompact ? 'Помощник' : 'Помощник преподавателя'}
              headingHref="/"
              logo={<NavIcon icon={<Icon icon={AcademicCapIcon} size="sm" />} />}
            />
          }
          endContent={
            <HStack gap={isCompact ? 1 : 3} vAlign="center">
              {!isCompact && <StandClock />}
              <ThemeSwitch />
              <Account isCompact={isCompact} />
            </HStack>
          }
        />
      }
      sideNav={
        <SideNav
          aria-label="Разделы"
          footer={
            isCompact ? (
              <VStack paddingInline={2} paddingBlock={2}>
                <StandClock />
              </VStack>
            ) : undefined
          }>
          <SideNavSection title="Разделы" isHeaderHidden>
            {NAV.map(entry => (
              <SideNavItem
                key={entry.path}
                label={entry.label}
                icon={entry.icon}
                href={entry.path}
                isSelected={isNavSelected(entry, pathname)}
              />
            ))}
          </SideNavSection>
        </SideNav>
      }>
      <Outlet />
    </AppShell>
  )
}
