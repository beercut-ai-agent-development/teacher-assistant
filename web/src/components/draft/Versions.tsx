// Every version of a draft, newest first; any one opens for reading.
import { Heading } from '@astryxdesign/core/Heading'
import { List, ListItem } from '@astryxdesign/core/List'
import { Text } from '@astryxdesign/core/Text'
import type { DraftVersion } from '../../api/types'
import { formatDayTime } from '../../app/format'

export interface VersionsProps {
  versions: DraftVersion[]
  currentVersion: number
  shownVersion: number
  onShow: (version: number) => void
  headingLevel: 3 | 4
  /** While the editor is open the list waits, so unsaved changes are never dropped by a click. */
  isDisabled?: boolean
}

export function Versions({ versions, currentVersion, shownVersion, onShow, headingLevel, isDisabled = false }: VersionsProps) {
  return (
    <List header={<Heading level={3} accessibilityLevel={headingLevel}>Версии</Heading>} density="compact" edge="flush">
      {versions.map(version => (
        <ListItem
          key={version.version}
          itemKey={version.version}
          label={`Версия ${version.version}`}
          description={
            <Text type="supporting" color="secondary">
              {formatDayTime(version.created_at)}
              {version.version === currentVersion ? ', текущая' : ''}
            </Text>
          }
          isSelected={version.version === shownVersion}
          isDisabled={isDisabled}
          onClick={() => onShow(version.version)}
        />
      ))}
    </List>
  )
}
