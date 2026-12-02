// The question an editor asks before it drops unsaved text: «Отменить правку?» with the two
// answers. One component for the draft editor and the material editor.
import { Button } from './Button'
import { Notice } from './Notice'

export interface DiscardEditNoticeProps {
  onDiscard: () => void
  onKeepEditing: () => void
}

export function DiscardEditNotice({ onDiscard, onKeepEditing }: DiscardEditNoticeProps) {
  return (
    <Notice tone="error" title="Отменить правку?" description="Изменения, которые вы не сохранили, пропадут.">
      <Button label="Отменить правку" variant="danger" onPress={onDiscard} />
      <Button label="Продолжить правку" variant="secondary" onPress={onKeepEditing} />
    </Notice>
  )
}
