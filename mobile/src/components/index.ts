// Shared document components. Each takes its data through props, so it works on a pushed screen
// and inside a card of the conversation.
export { CountingNumber, type CountingNumberProps } from './CountingNumber'
export { DocumentEditor } from './DocumentEditor'
export { DraftSheet, courseTitle, openSource, type DraftSheetProps } from './DraftSheet'
export { openPreviewScreen } from './draft/DraftPublication'
export { MarkdownText, type MarkdownTextProps } from './MarkdownText'
export { PlainText, type PlainTextProps } from './PlainText'
export { PreviewCard, initialOutcome, stageOf, type PreviewCardProps, type PreviewOutcome } from './PreviewCard'
export { PublicationSteps, type PublicationStage, type PublicationStepsProps } from './PublicationSteps'
export { Stamp, type StampProps } from './Stamp'
