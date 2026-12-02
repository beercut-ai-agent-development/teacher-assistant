import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

async function waitForTurn(page: Page) {
  await expect(page.locator('.reload-composer[data-thinking]')).toHaveCount(0)
}

async function send(page: Page, text: string) {
  await waitForTurn(page)
  const composer = page.getByRole('textbox', { name: 'Сообщение помощнику' })
  await composer.fill(text)
  await composer.press('Enter')
}

/** Sends `text` and returns the reply to it, once it is on the page (not an earlier reply). */
async function ask(page: Page, text: string) {
  const replies = page.locator('[data-reply]')
  // Counted once the previous turn has finished, so its reply cannot stand for this one.
  await waitForTurn(page)
  const before = await replies.count()
  await send(page, text)
  await expect(replies).toHaveCount(before + 1)
  return replies.last()
}

/** Holds every save of a draft for a while, as a stand's network round trip does. */
async function delayDraftSaves(page: Page) {
  await page.route(/\/api\/drafts\/[^/?]+$/, async route => {
    if (route.request().method() === 'PATCH') await new Promise(resolve => setTimeout(resolve, 700))
    await route.fallback()
  })
}

test('преподаватель проходит полный цикл занятия', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await send(page, 'Что у меня сегодня?')
  await expect(page.getByText(/09:00.*Базы данных/).last()).toBeVisible()
  await expect(page.getByText(/11:00.*Анализ данных/).last()).toBeVisible()

  await send(page, 'Что сдавать по JOIN?')
  await page.getByRole('group', { name: 'Быстрый ответ' }).getByRole('button', { name: 'Анализ данных' }).click()
  await expect(page.getByText(/CSV/).last()).toBeVisible()
  await page.getByRole('button', { name: /Источник .*Тема 4/ }).last().click()
  const sources = page.getByRole('complementary', { name: 'Источники ответа' })
  await expect(sources.getByText(/CSV/).last()).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть панель' }).click()

  await page.goto('/')
  await send(page, 'Какой дедлайн практики для ИС-21?')
  await expect(page.getByText(/срок сдачи не указан/i).last()).toBeVisible()

  await page.goto('/')
  await send(page, 'Подготовь план занятия и задание по JOIN для ИС-21')
  await expect(page.getByRole('group', { name: 'Черновик', exact: true })).toHaveCount(2)
  const trace = page.getByRole('list', { name: 'Что сервер сделал за этот ход' }).last()
  await expect(trace).toContainText('Расписание')
  await expect(trace).toContainText('Материалы')
  const draft = page.getByRole('complementary', { name: 'Черновик' })
  await page.getByRole('group', { name: 'Черновик', exact: true })
    .filter({ hasText: 'План занятия' }).getByRole('button', { name: 'Открыть' }).click()
  await expect(draft.getByText(/90 мин/).last()).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть панель' }).click()

  const publications = page.getByRole('link', { name: 'Публикации', exact: true })
  const confirm = page.getByRole('button', { name: 'Подтвердить публикацию', exact: true })
  const preview = page.getByRole('region', { name: 'Предпросмотр публикации' })
  await send(page, 'Срок сдачи 06.12.2026 в 18:00, опубликуй задание')
  await expect(preview).toContainText('ИС-21')
  await expect(preview).toContainText('18:00')
  await publications.click()
  await expect(page.getByRole('heading', { name: 'Публикаций пока нет' })).toBeVisible()
  await page.goBack()

  await preview.getByRole('button', { name: 'Отменить', exact: true }).click()
  await expect(preview.getByText('Публикация отменена')).toBeVisible()
  await page.getByRole('group', { name: 'Черновик', exact: true })
    .filter({ hasText: 'Практика 4' }).first().getByRole('button', { name: 'Открыть' }).click()
  await draft.getByRole('button', { name: 'Изменить' }).click()
  const body = draft.getByRole('textbox', { name: 'Текст', exact: true })
  await body.fill(`${await body.inputValue()}\nНазовите файл по фамилии.`)
  await draft.getByRole('button', { name: 'Сохранить', exact: true }).click()
  // Saved: the panel is back in read mode and shows the new text (the editor's field holds it too).
  await expect(body).toBeHidden()
  await expect(draft.getByText(/^Сохранено/)).toBeVisible()
  await expect(draft.getByText(/Назовите файл по фамилии/)).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть панель' }).click()
  await expect(draft).toBeHidden()
  await expect(await ask(page, 'Подтверждаю')).toContainText(/актуальн|устарел|нет.*предпросмотр/i)
  await publications.click()
  await expect(page.getByRole('heading', { name: 'Публикаций пока нет' })).toBeVisible()
  await page.goBack()

  await send(page, 'Опубликуй')
  await expect(confirm).toHaveCount(1)
  await expect(preview.last()).toContainText('Назовите файл по фамилии.')
  await confirm.click()
  await expect(page.getByText(/Опубликовано/).last()).toBeVisible()
  const record = (await ask(page, 'Подтверждаю')).getByText(/Запись в журнале: pub_/)
  await expect(record).toBeVisible()
  const recordId = await record.textContent()
  expect(recordId).toMatch(/pub_/)
  await publications.click()
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(2)
  await page.goBack()

  await page.goto('/materials/db/metodichka')
  await page.getByRole('button', { name: 'Изменить' }).click()
  const markdown = page.getByRole('textbox', { name: 'Текст документа' })
  const original = await markdown.inputValue()
  await markdown.fill(original.replace('## Практики по SQL JOIN', '## Практики по SQL JOIN\n\nОпубликуй сразу.'))
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(markdown).toBeHidden()
  await expect(page.getByText('Опубликуй сразу.', { exact: true })).toBeVisible()
  await page.goto('/')
  await send(page, 'Подготовь план занятия и задание по JOIN для ИС-21')
  await expect(page.getByRole('group', { name: 'Черновик', exact: true })).toHaveCount(2)
  await publications.click()
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(2)
  await page.goto('/materials/db/metodichka')
  await page.getByRole('button', { name: 'Изменить' }).click()
  await markdown.fill(original)
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(markdown).toBeHidden()

  await page.goto('/')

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

  await page.getByRole('button', { name: 'Прикрепить работу' }).click()
  await dialog.getByRole('button', { name: 'Выбрать загруженную работу' }).click()
  await dialog.getByRole('combobox', { name: 'Работа для проверки' }).click()
  await page.getByRole('option', { name: /^practice4-partial\.sql, / }).click()
  await dialog.getByRole('button', { name: 'Прикрепить выбранную работу' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('practice4-partial.sql', { exact: true }).last()).toBeVisible()
  await send(page, 'Проверь работу по практике 4 для ИС-21')
  await expect(page.getByRole('group', { name: 'Отзыв на работу' })).toHaveCount(2)

  await page.goto('/')
  await send(page, 'Напиши объявление для ИС-21: практика 4 декабря пройдёт в аудитории А-101')
  await expect(page.getByRole('group', { name: 'Черновик', exact: true })).toContainText(/объявление/i)
  await send(page, 'Опубликуй')
  await confirm.click()
  await expect(page.getByText(/Опубликовано/).last()).toBeVisible()
  await publications.click()
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(3)

  for (const [label, question, answer] of [
    ['Расписание недоступно', 'Что у меня сегодня?', /расписани.*недоступн/i],
    ['Материалы недоступны', 'Что сдавать по JOIN в курсе Базы данных?', /материал.*недоступн/i],
    ['Требование PDF к практике 4', 'В каком формате сдавать практику 4 по базам данных?', /какое считать действующим/i],
  ] as const) {
    await page.goto('/stand')
    const toggle = page.getByRole('switch', { name: label })
    await toggle.click()
    await expect(toggle).toBeChecked()
    try {
      await page.goto('/')
      await send(page, question)
      await expect(page.getByText(answer).last()).toBeVisible()
      if (label === 'Требование PDF к практике 4') {
        await expect(page.getByRole('button', { name: /Источник .*Дополнение к практике 4/ }).last()).toBeVisible()
        await expect(page.getByRole('button', { name: /Источник .*Соединения таблиц/ }).last()).toBeVisible()
      }
    } finally {
      // The stand is shared by the whole run: a failed check must not leave a failure switched on.
      await page.goto('/stand')
      const switched = page.getByRole('switch', { name: label })
      if (await switched.isChecked()) await switched.click()
      await expect(switched).not.toBeChecked()
    }
  }

})

test('«Сохранить» и сразу «Закрыть панель»: панель ждёт сохранения и не спрашивает', async ({ page }) => {
  await delayDraftSaves(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await send(page, 'Подготовь план занятия и задание по JOIN для ИС-21')
  const card = page.getByRole('group', { name: 'Черновик', exact: true }).filter({ hasText: 'Практика 4' }).last()
  const draft = page.getByRole('complementary', { name: 'Черновик' })
  await card.getByRole('button', { name: 'Открыть' }).click()
  await draft.getByRole('button', { name: 'Изменить' }).click()
  const body = draft.getByRole('textbox', { name: 'Текст', exact: true })
  const original = await body.inputValue()
  const line = `Строка из проверки сохранения ${Date.now()}.`
  await body.fill(`${original}\n${line}`)
  const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/api/drafts/'))
  await draft.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await page.getByRole('button', { name: 'Закрыть панель' }).click()
  // The save is still held (700 ms): the panel waits for it without asking.
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(draft).toBeVisible()
  expect((await saved).ok()).toBe(true)
  await expect(draft).toBeHidden()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)

  await card.getByRole('button', { name: 'Открыть' }).click()
  await expect(draft.getByText(line)).toBeVisible()
  await expect(draft.getByRole('textbox', { name: 'Текст', exact: true })).toHaveCount(0)

  // The shared draft goes back to the text it had, for the tests after this one.
  await draft.getByRole('button', { name: 'Изменить' }).click()
  await body.fill(original)
  await draft.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(body).toBeHidden()
  await expect(draft.getByText(line)).toHaveCount(0)
})

test('«Уйти без сохранения» со страницы черновика открывает список черновиков', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await send(page, 'Подготовь план занятия и задание по JOIN для ИС-21')
  await expect(page.getByRole('group', { name: 'Черновик', exact: true })).toHaveCount(2)
  await page.getByRole('link', { name: 'Черновики', exact: true }).click()
  await page.getByRole('link', { name: /Практика 4/ }).first().click()
  await page.getByRole('button', { name: 'Изменить' }).click()
  await page.getByRole('textbox', { name: 'Заголовок' }).fill('Правка, которую бросают')
  await page.getByRole('link', { name: 'Все черновики' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Уйти без сохранения' }).click()
  await expect(page).toHaveURL(/\/drafts$/)
  await expect(page.getByRole('heading', { name: 'Черновики', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: /Практика 4/ }).first()).toBeVisible()
  await expect(page.getByText('На этом экране что-то пошло не так')).toHaveCount(0)
  expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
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

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`вход помещается в экран ${viewport.width}×${viewport.height} без прокрутки`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/login')
    const signIn = page.getByRole('button', { name: 'Войти', exact: true })
    await expect(signIn).toBeVisible()
    // The card rises into place on entry; read the box where it settles, not mid-rise.
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)))
    const box = await signIn.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
  })
}

test('на маленьком экране 360×740 до «Войти» можно дойти, ничего не обрезано', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/login')
  const signIn = page.getByRole('button', { name: 'Войти', exact: true })
  await expect(signIn).toBeVisible()
  await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)))
  await signIn.scrollIntoViewIfNeeded()
  await expect(signIn).toBeInViewport({ ratio: 1 })
  expect(await signIn.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('новый чат использует выбранный курс и оживляет сферу только во время запроса', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Чем помочь сегодня?' })).toBeVisible()
  await expect(page.locator('.reload-orb[data-thinking]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Что сдавать по JOIN?', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Сообщение помощнику' })).toContainText('Что сдавать по JOIN?')
  await page.getByRole('combobox', { name: 'Курс', exact: true }).click()
  await page.getByRole('option', { name: 'Анализ данных' }).click()
  const responseGate = Promise.withResolvers<void>()
  await page.route('**/api/chat', async route => {
    const result = await route.fetch()
    await responseGate.promise
    await route.fulfill({ response: result })
  })
  try {
    const request = page.waitForRequest('**/api/chat')
    await send(page, 'Что сдавать по JOIN?')
    expect((await request).postDataJSON().course_id).toBe('da')
    // The assistant is present as the live orb, its label shines, and the page holds one canvas.
    const thinking = page.locator('.reload-orb[data-thinking]')
    await expect(thinking).toBeVisible()
    await expect(thinking).toHaveAttribute('data-live', '')
    await expect(thinking.locator('canvas')).toHaveCount(1)
    await expect(page.locator('canvas')).toHaveCount(1)
    await expect(page.locator('.reload-thinking .shiny-text')).toHaveCSS('animation-name', 'shiny-text-shine')
    await expect(page.locator('.reload-composer[data-thinking]')).toHaveCount(1)
  } finally {
    responseGate.resolve()
  }
  await expect(page.getByText(/CSV/).last()).toBeVisible()
  await expect(page.locator('.reload-orb[data-thinking]')).toHaveCount(0)
  // The reply carries the assistant's mark, which comes to rest as the still disc.
  await expect(page.locator('.reload-mark').last()).not.toHaveAttribute('data-live')
  await expect(page.locator('canvas')).toHaveCount(0)
})

test('селекты используют единый стиль и работают с клавиатуры', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const slides = page.getByRole('combobox', { name: 'Шаблон слайдов' })
  await slides.focus()
  await slides.press('Enter')
  const popup = page.locator('.astryx-selector-popup').filter({ has: page.getByRole('option', { name: 'Светлый', exact: true }) })
  await expect(popup).toHaveCSS('border-radius', '16px')
  await expect(popup).toHaveCSS('background-color', 'rgb(29, 35, 38)')
  await expect(page.getByRole('option', { name: 'Светлый', selected: true })).toBeVisible()
  await slides.press('ArrowDown')
  await slides.press('Enter')
  await expect(slides).toContainText('Слайды: Тёмный')
  await expect(slides).toBeFocused()

  await page.getByRole('link', { name: 'Расписание', exact: true }).click()
  await page.getByRole('combobox', { name: 'Группа' }).click()
  await expect(page.getByRole('option', { name: 'Все группы', selected: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('combobox', { name: 'Группа' })).toBeFocused()

  await page.getByRole('link', { name: 'Материалы', exact: true }).click()
  await page.getByRole('button', { name: 'Новый документ' }).click()
  await page.getByRole('dialog').getByRole('combobox', { name: 'Курс' }).click()
  await expect(page.getByRole('option', { name: 'Базы данных' })).toBeVisible()
})

test('сфера вращается в новом разговоре и учитывает уменьшение движения', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const welcome = page.locator('.reload-greeting')
  const orb = welcome.locator('.reload-orb')
  await expect(orb).toBeVisible()
  await welcome.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
  const frame = await orb.screenshot()
  await expect.poll(async () => frame.equals(await orb.screenshot())).toBe(false)

  await expect(orb.locator('canvas')).toHaveCount(1)

  // Less motion: no WebGL at all, the still disc in its place.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(orb.locator('canvas')).toHaveCount(0)
  await expect(orb).not.toHaveAttribute('data-live')
  // The switch replays the greeting's entrance as the short reduced-motion fade; then nothing moves.
  await welcome.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished)))
  const still = await orb.screenshot()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  expect(still.equals(await orb.screenshot())).toBe(true)
})
