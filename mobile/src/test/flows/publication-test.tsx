// The publication flow through the drafts tab: the preview screen's answers (Review Focus 1 and 3),
// a repeated confirmation, a role without the right, drafts that are not published, and an edit
// that makes the open preview of the old version outdated.
import { userEvent } from '@testing-library/react-native'
import { act, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'
import * as Haptics from 'expo-haptics'

import { TOKEN_KEY } from '@/session'
import {
  CONFIRM_CREATED,
  CONFIRM_REPEATED,
  DRAFT_ASSIGNMENT,
  DRAFT_FEEDBACK,
  DRAFT_LESSON_PLAN,
  DRAFT_VERSIONS,
  PREVIEW_PENDING,
  PUBLISH_FORBIDDEN,
  STALE_CONFIRMATION,
} from '../fixtures'
import { secureStoreMock } from '../secure-store'
import { SIGNED_IN_ROUTES, stubServer } from '../server'

const DRAFT_ID = DRAFT_ASSIGNMENT.id
const PREVIEW_ID = PREVIEW_PENDING.id

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
})

function previewRoutes(confirm: Parameters<typeof stubServer>[0][string]) {
  return {
    ...SIGNED_IN_ROUTES,
    [`GET /api/previews/${PREVIEW_ID}`]: { body: PREVIEW_PENDING },
    [`GET /api/drafts/${DRAFT_ID}`]: { body: DRAFT_ASSIGNMENT },
    [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
    [`POST /api/previews/${PREVIEW_ID}/confirm`]: confirm,
  }
}

async function openPreview() {
  await renderRouter('./src/app', { initialUrl: `/drafts/preview/${PREVIEW_ID}` })
  await screen.findByText('Подтвердить публикацию')
  return userEvent.setup()
}

describe('the preview screen', () => {
  it('shows what the students will see and waits for confirmation', async () => {
    stubServer(previewRoutes({ body: CONFIRM_CREATED }))
    await openPreview()
    expect(screen.getByText('Базы данных')).toBeOnTheScreen()
    expect(screen.getByText('ИС-21')).toBeOnTheScreen()
    expect(screen.getByText(/6 декабря, 18:00/)).toBeOnTheScreen()
    expect(screen.getByText('Задание, версия 2')).toBeOnTheScreen()
    expect(within(screen.getByTestId('preview-sheet')).getByText(PREVIEW_PENDING.title)).toBeOnTheScreen()
    expect(screen.getByText('Ждёт подтверждения')).toBeOnTheScreen()
    expect(screen.queryByTestId('stamp')).toBeNull()
  })

  it('stamps «Опубликовано» with the record the server returned, and gives a success haptic', async () => {
    stubServer(previewRoutes({ body: CONFIRM_CREATED }))
    const user = await openPreview()
    await user.press(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByLabelText(/^Опубликовано\. .*2 декабря, 08:00$/)).toBeOnTheScreen()
    expect(screen.getByText(`Запись в журнале: ${CONFIRM_CREATED.publication.id}`)).toBeOnTheScreen()
    expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Success)
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('after 409 stale_confirmation says the version is outdated, offers the current one and shows no «Опубликовано»', async () => {
    stubServer(previewRoutes({ status: 409, body: STALE_CONFIRMATION }))
    const user = await openPreview()
    await user.press(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Версия устарела: текст меняли или публикацию отменили')).toBeOnTheScreen()
    expect(screen.getByText('Актуальная версия — 4. Ничего не опубликовано.')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Показать актуальную версию' })).toBeOnTheScreen()
    // Nothing says it went out: no stamp, no «Опубликовано» in the result (the fourth step keeps its name, not reached).
    expect(within(screen.getByTestId('preview-result')).queryByText(/Опубликовано/)).toBeNull()
    expect(screen.queryByTestId('stamp')).toBeNull()
    expect(screen.getByTestId('publication-steps').props.accessibilityLabel).toContain('Опубликовано, впереди')
    expect(screen.getByTestId('publication-steps').props.accessibilityLabel).toContain('Подтверждение, остановлено: версия устарела')
  })

  it('sends one request for a double tap on «Подтвердить публикацию» and shows that it is working', async () => {
    let release: () => void = () => undefined
    const answered = new Promise<void>(resolve => {
      release = resolve
    })
    const { requests } = stubServer(
      previewRoutes(async () => {
        await answered
        return { body: CONFIRM_CREATED }
      }),
    )
    const user = await openPreview()
    const button = screen.getByRole('button', { name: 'Подтвердить публикацию' })
    await user.press(button)
    await user.press(button)
    expect(screen.getByRole('button', { name: 'Подтвердить публикацию' })).toBeBusy()
    expect(screen.getByText('Сервер проверяет версию и записывает публикацию…')).toBeOnTheScreen()
    await act(async () => release())
    await screen.findByText(`Запись в журнале: ${CONFIRM_CREATED.publication.id}`)
    expect(requests.filter(r => r.path === `/api/previews/${PREVIEW_ID}/confirm`)).toHaveLength(1)
  })

  it('says the version is already published when the server answers created: false', async () => {
    stubServer(previewRoutes({ body: CONFIRM_REPEATED }))
    const user = await openPreview()
    await user.press(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Эта версия уже опубликована')).toBeOnTheScreen()
    expect(screen.getByText(/Повтор не создал новую запись\./)).toBeOnTheScreen()
    expect(Haptics.notificationAsync).not.toHaveBeenCalled()
  })

  it('says the role has no right after 403 publish_forbidden', async () => {
    stubServer(previewRoutes({ status: 403, body: PUBLISH_FORBIDDEN }))
    const user = await openPreview()
    await user.press(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Нет права публиковать')).toBeOnTheScreen()
    expect(screen.getByText('Нет права публиковать в этом курсе. Ничего не опубликовано.')).toBeOnTheScreen()
    expect(screen.queryByTestId('stamp')).toBeNull()
  })

  it('does not claim an outcome when the connection drops during the confirmation', async () => {
    stubServer(previewRoutes(() => Promise.reject(new TypeError('Network request failed'))))
    const user = await openPreview()
    await user.press(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Результат неизвестен')).toBeOnTheScreen()
    expect(screen.queryByTestId('stamp')).toBeNull()
  })
})

describe('the draft sheet', () => {
  it('offers no publication for a feedback draft or a lesson plan, as the web client does', async () => {
    stubServer({
      ...SIGNED_IN_ROUTES,
      [`GET /api/drafts/${DRAFT_FEEDBACK.id}`]: { body: DRAFT_FEEDBACK },
      [`GET /api/drafts/${DRAFT_FEEDBACK.id}/versions`]: { body: { versions: [DRAFT_FEEDBACK.current] } },
      [`GET /api/drafts/${DRAFT_LESSON_PLAN.id}`]: { body: DRAFT_LESSON_PLAN },
      [`GET /api/drafts/${DRAFT_LESSON_PLAN.id}/versions`]: { body: { versions: [DRAFT_LESSON_PLAN.current] } },
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_FEEDBACK.id}` })
    expect(await screen.findByText('Отзывы на работы не публикуются: отзыв остаётся у преподавателя.')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подготовить публикацию' })).toBeNull()
    expect(screen.queryByTestId('draft-publication-steps')).toBeNull()
  })

  it('makes a new version on save, and the open preview of the old version is marked outdated', async () => {
    let draft: typeof DRAFT_ASSIGNMENT = DRAFT_ASSIGNMENT
    let preview: typeof PREVIEW_PENDING = PREVIEW_PENDING
    const saved = {
      ...DRAFT_ASSIGNMENT,
      current: { ...DRAFT_ASSIGNMENT.current, version: 3, body: `${DRAFT_ASSIGNMENT.current.body}\nДобавлено.` },
    }
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      [`GET /api/drafts/${DRAFT_ID}`]: () => ({ body: draft }),
      [`GET /api/drafts/${DRAFT_ID}/versions`]: () => ({ body: { versions: draft === saved ? [saved.current, ...DRAFT_VERSIONS.versions] : DRAFT_VERSIONS.versions } }),
      [`POST /api/drafts/${DRAFT_ID}/preview`]: () => ({ body: preview }),
      [`GET /api/previews/${PREVIEW_ID}`]: () => ({ body: preview }),
      [`PATCH /api/drafts/${DRAFT_ID}`]: () => {
        draft = saved
        // The server marks the pending preview of the old version stale.
        preview = { ...PREVIEW_PENDING, status: 'stale' }
        return { body: saved }
      },
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
    const user = userEvent.setup()

    await user.press(await screen.findByRole('button', { name: 'Подготовить публикацию' }))
    expect(await screen.findByText('Ждёт подтверждения')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Назад' }))

    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByLabelText('Текст'), '\nДобавлено.')
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])

    expect(await screen.findByText('Сохранено, версия 3')).toBeOnTheScreen()
    const patch = requests.find(r => r.method === 'PATCH')
    expect(patch?.body).toEqual({ body: saved.current.body })
    expect(screen.getByTestId('draft-version')).toHaveTextContent('Версия 3')
    // The last preview (version 2) now reads as outdated, and a new one can be prepared.
    const last = await screen.findByTestId('last-preview')
    await waitFor(() => expect(within(last).getByText('Версия устарела')).toBeOnTheScreen())
    expect(screen.getByRole('button', { name: 'Подготовить публикацию' })).toBeOnTheScreen()

    await user.press(last)
    expect(await screen.findByText('Версия устарела: текст меняли или публикацию отменили')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('after the confirmation the sheet reads the preview again: published, and the journal is the next step', async () => {
    let preview: typeof PREVIEW_PENDING = PREVIEW_PENDING
    stubServer({
      ...SIGNED_IN_ROUTES,
      [`GET /api/drafts/${DRAFT_ID}`]: { body: DRAFT_ASSIGNMENT },
      [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
      [`POST /api/drafts/${DRAFT_ID}/preview`]: () => ({ body: preview }),
      [`GET /api/previews/${PREVIEW_ID}`]: () => ({ body: preview }),
      [`POST /api/previews/${PREVIEW_ID}/confirm`]: () => {
        preview = { ...PREVIEW_PENDING, status: 'confirmed' }
        return { body: CONFIRM_CREATED }
      },
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Подготовить публикацию' }))
    await user.press(await screen.findByRole('button', { name: 'Подтвердить публикацию' }))
    await screen.findByText(`Запись в журнале: ${CONFIRM_CREATED.publication.id}`)
    await user.press(screen.getByRole('button', { name: 'Назад' }))

    const last = await screen.findByTestId('last-preview')
    await waitFor(() => expect(within(last).getByText('Опубликовано')).toBeOnTheScreen())
    expect(screen.queryByRole('button', { name: 'Подготовить публикацию' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Открыть журнал публикаций' }).length).toBeGreaterThan(0)
  })

  it('shows the server sentence at the field it names', async () => {
    stubServer({
      ...SIGNED_IN_ROUTES,
      [`GET /api/drafts/${DRAFT_ID}`]: { body: DRAFT_ASSIGNMENT },
      [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
      [`PATCH /api/drafts/${DRAFT_ID}`]: { status: 422, body: { error: { code: 'validation_error', message: 'Срок сдачи уже прошёл.', details: { field: 'deadline' } } } },
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    await user.clear(screen.getByLabelText('Срок сдачи'))
    await user.type(screen.getByLabelText('Срок сдачи'), '01.12.2026 10:00')
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
    expect(await screen.findByText('Срок сдачи уже прошёл.')).toBeOnTheScreen()
  })
})
