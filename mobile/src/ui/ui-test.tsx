import { render, screen, userEvent } from '@testing-library/react-native'
import type { NativeStackHeaderProps } from 'expo-router'
import { StyleSheet, Text } from 'react-native'

import { stackHeader, stackHeaderWith } from '@/navigation/stack-header'
import { themeFor } from '@/theme'
import { withProviders as withQueries } from '@/test/providers'
import { HEALTH, MODEL_OFFLINE, stubServer } from '@/test/server'
import { AppText, Chip, ScreenHeader, SegmentedControl } from '@/ui'


beforeEach(() => {
  stubServer({ 'GET /api/health': { body: HEALTH }, 'GET /api/model/usage': { body: MODEL_OFFLINE } })
})

function headerProps(options: NativeStackHeaderProps['options'], withBack: boolean): NativeStackHeaderProps {
  return {
    options,
    route: { key: 'r', name: 'stand' },
    back: withBack ? { title: 'Ещё', href: undefined } : undefined,
    navigation: { goBack: jest.fn() },
  } as unknown as NativeStackHeaderProps
}

describe('ScreenHeader', () => {
  it('carries an action on the right and «Назад» in the title row', async () => {
    const onBack = jest.fn()
    await render(withQueries(<ScreenHeader title="Черновик" onBack={onBack} right={<Text>Изменить</Text>} />))
    expect(screen.getByText('Изменить')).toBeOnTheScreen()
    await userEvent.setup().press(screen.getByRole('button', { name: 'Назад' }))
    expect(onBack).toHaveBeenCalled()
    expect(await screen.findByText('среда, 2 декабря, 08:00 · модель: офлайн-режим')).toBeOnTheScreen()
    // The back button and the title share one row.
    const row = screen.getByTestId('screen-header-row')
    expect(row).toContainElement(screen.getByRole('button', { name: 'Назад' }))
    expect(row).toContainElement(screen.getByRole('header', { name: 'Черновик' }))
  })

  it('can leave out the model part of the status line', async () => {
    await render(withQueries(<ScreenHeader title="Стенд" withModel={false} />))
    expect(await screen.findByText('среда, 2 декабря, 08:00')).toBeOnTheScreen()
    expect(screen.queryByText(/модель/)).toBeNull()
  })

  it('takes headerRight from the stack options', async () => {
    const header = stackHeader(
      headerProps({ title: 'Журнал действий', headerRight: () => <Text>Обновить</Text> }, true),
    )
    await render(withQueries(header))
    expect(screen.getByText('Обновить')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Назад' })).toBeOnTheScreen()
  })

  it('has a stack header without the model part for screens that need the room', async () => {
    await render(withQueries(stackHeaderWith({ withModel: false })(headerProps({ title: 'Стенд' }, true))))
    expect(await screen.findByText('среда, 2 декабря, 08:00')).toBeOnTheScreen()
    expect(screen.queryByText(/модель/)).toBeNull()
  })
})

describe('touch targets', () => {
  it('draws segments at least 44 pt tall', async () => {
    await render(
      <SegmentedControl
        accessibilityLabel="Период"
        options={[
          { value: 'a', label: 'Сегодня' },
          { value: 'b', label: 'Завтра' },
        ]}
        value="a"
        onChange={() => undefined}
      />,
    )
    const style = StyleSheet.flatten(screen.getByRole('tab', { name: 'Сегодня' }).props.style)
    expect(style.minHeight).toBeGreaterThanOrEqual(44)
  })

  it('gives a chip a 44 pt target without relying on a hit slop', async () => {
    await render(<Chip label="ИС-21" isSelected={false} onPress={() => undefined} />)
    const chip = screen.getByRole('button', { name: 'ИС-21' })
    expect(chip.props.hitSlop).toBeUndefined()
    expect(StyleSheet.flatten(chip.props.style).minHeight).toBeGreaterThanOrEqual(44)
  })
})

describe('Dynamic Type caps', () => {
  it('never lets a heading outgrow the screen title at the largest size', async () => {
    const { type } = themeFor('light')
    await render(
      <>
        <AppText variant="title">Расписание</AppText>
        <AppText variant="heading">SQL JOIN</AppText>
      </>,
    )
    const title = screen.getByText('Расписание').props.maxFontSizeMultiplier * type.title.fontSize
    const heading = screen.getByText('SQL JOIN').props.maxFontSizeMultiplier * type.heading.fontSize
    expect(heading).toBeLessThanOrEqual(title)
  })
})
