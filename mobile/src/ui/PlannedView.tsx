// An honest page for a section that a later version fills: a sentence saying what will be here.
// No controls except a real action, when one is given (it must work today).
import { ScrollView } from 'react-native'

import { useTheme } from '@/theme'
import { EmptyView, type StateAction } from './StateViews'

export interface PlannedViewProps {
  /** What this section will hold, in one or two sentences. */
  description: string
  action?: StateAction
}

export function PlannedView({ description, action }: PlannedViewProps) {
  const theme = useTheme()
  return (
    <ScrollView style={{ backgroundColor: theme.colors.paper }} contentContainerStyle={{ flexGrow: 1 }}>
      <EmptyView
        testID="planned-view"
        icon="construct-outline"
        title="Раздел появится в следующей версии"
        description={description}
        action={action}
      />
    </ScrollView>
  )
}
