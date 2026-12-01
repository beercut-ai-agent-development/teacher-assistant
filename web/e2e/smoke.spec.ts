import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

async function send(page: Page, text: string) {
  const composer = page.getByRole('textbox', { name: 'Сообщение помощнику' })
  await composer.fill(text)
  await composer.press('Enter')
}

test('преподаватель проходит полный цикл занятия', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await send(page, 'Что у меня сегодня?')
  await expect(page.getByText(/09:00.*Базы данных/).last()).toBeVisible()
  await expect(page.getByText(/11:00.*Анализ данных/).last()).toBeVisible()

  await send(page, 'Что сдавать по JOIN?')
  await page.getByRole('group', { name: 'Быстрый ответ' }).getByRole('button', { name: 'Анализ данных' }).click()
  await expect(page.getByText(/CSV/).last()).toBeVisible()

  await send(page, 'Подготовь план занятия и задание по JOIN для ИС-21')
  await expect(page.getByRole('group', { name: 'Черновик', exact: true })).toHaveCount(2)
  await expect(page.getByRole('list', { name: 'Что сервер сделал за этот ход' }).last()).toBeVisible()

  await send(page, 'Срок сдачи 06.12.2026 в 18:00, опубликуй задание')
  await page.getByRole('button', { name: 'Подтвердить публикацию', exact: true }).click()
  await expect(page.getByText(/Опубликовано/).last()).toBeVisible()
  await page.getByRole('link', { name: 'Публикации', exact: true }).click()
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(2)
  await page.goBack()

  await send(page, 'Сделай слайды по JOIN для ИС-21')
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('group', { name: 'Файлы' }).getByRole('button', { name: /Скачать/ }).last().click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/\.pptx$/)
  const path = await download.path()
  expect((await readFile(path)).subarray(0, 2).toString()).toBe('PK')

  await page.getByRole('button', { name: 'Прикрепить работу' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type=file]').setInputFiles(
    fileURLToPath(new URL('../../app/demo/data/submissions/practice4-partial.sql', import.meta.url)),
  )
  await dialog.getByRole('button', { name: 'Прикрепить', exact: true }).click()
  await expect(dialog).toBeHidden()
  await send(page, 'Проверь работу по практике 4 для ИС-21')
  await expect(page.getByRole('group', { name: 'Отзыв на работу' })).toContainText('3 из 10')
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`экран шириной 390 px, тема ${colorScheme}`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await send(page, 'Подготовь план занятия и задание по JOIN для ИС-21')
    const chip = page.getByText('Без модели', { exact: true }).last()
    await expect(chip).toBeVisible()
    await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme)
    expect(await chip.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    const attach = page.getByRole('button', { name: 'Прикрепить работу' })
    expect(await attach.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    await page.screenshot({ path: testInfo.outputPath('chat.png') })
    await send(page, 'Срок сдачи 06.12.2026 в 18:00, опубликуй задание')
    const confirm = page.getByRole('button', { name: 'Подтвердить публикацию' })
    await expect(confirm).toBeVisible()
    expect(await confirm.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    for (const route of ['/schedule', '/drafts', '/publications', '/materials', '/submissions', '/files', '/audit', '/stand']) {
      await page.goto(route)
      await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    }
  })
}
