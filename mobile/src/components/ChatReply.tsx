import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { View } from 'react-native'

import type { AgentReply, ReplyFile } from '@/api/types'
import { saveFailure, saveFile } from '@/lib/saveFile'
import { useTheme } from '@/theme'
import { AppText, Button } from '@/ui'

export function ChatReply({ reply }: { reply: AgentReply }) {
  const theme = useTheme()
  const downloading = useRef(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function download(file: ReplyFile) {
    if (downloading.current) return
    downloading.current = true
    setBusy(file.id)
    setError(null)
    try {
      await saveFile(file)
    } catch (failure) {
      setError(saveFailure(failure, file.name)?.description ?? null)
    } finally {
      downloading.current = false
      setBusy(null)
    }
  }

  return (
    <View style={{ gap: theme.space.sm }}>
      {reply.offline && <AppText variant="label" accessibilityLabel="Ответ собран без языковой модели">Без модели</AppText>}
      {reply.sources.map((source, index) => {
        const [document, section] = source.anchor.split('#')
        const [courseId, slug] = document.split('/')
        if (!courseId || !slug) return null
        return (
          <Button
            key={source.anchor}
            label={`[${index + 1}] ${source.title}`}
            variant="secondary"
            onPress={() => router.push({
              pathname: '/more/materials/[courseId]/[slug]',
              params: { courseId, slug, ...(section ? { section } : {}) },
            })}
          />
        )
      })}
      {reply.drafts?.filter(draft => draft.id !== reply.review?.draft_id).map(draft => (
        <Button key={draft.id} label={`Черновик · ${draft.title}`} variant="secondary"
          onPress={() => router.push({ pathname: '/drafts/[id]', params: { id: draft.id } })} />
      ))}
      {reply.preview && (
        <Button label="Открыть предпросмотр публикации" variant="secondary"
          onPress={() => router.push({ pathname: '/drafts/preview/[id]', params: { id: reply.preview!.id } })} />
      )}
      {reply.publication && (
        <Button label="Открыть запись о публикации" variant="secondary"
          onPress={() => router.push({ pathname: '/more/publications/[id]', params: { id: reply.publication!.id } })} />
      )}
      {reply.review && (
        <>
          <AppText variant="label">Баллы по проверенным критериям · {reply.review.points}/{reply.review.maximum}</AppText>
          {reply.review.criteria.map((item, index) => (
            <AppText key={index}>{item.criterion} · {item.points === null ? 'Нужна проверка преподавателя' : `${item.points}/${item.maximum}`}</AppText>
          ))}
          <Button label="Открыть черновик отзыва" variant="secondary"
            onPress={() => router.push({ pathname: '/drafts/[id]', params: { id: reply.review!.draft_id } })} />
        </>
      )}
      {reply.files?.map(file => (
        <Button key={file.id} label={`Скачать ${file.name}`} variant="secondary" isLoading={busy === file.id}
          disabled={busy !== null && busy !== file.id} onPress={() => void download(file)} />
      ))}
      {error && <AppText accessibilityRole="alert">{error}</AppText>}
    </View>
  )
}
