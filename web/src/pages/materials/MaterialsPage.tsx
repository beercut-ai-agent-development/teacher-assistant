// «Материалы»: the course documents by course (DocumentList), one document's reading view with its
// section anchors and the editor of its Markdown (DocumentPage). Saving replaces the whole document.
import { useParams } from 'react-router'
import { DocumentList } from './DocumentList'
import { DocumentPage } from './DocumentPage'

export function MaterialsPage() {
  const { course, slug } = useParams()
  return course && slug ? <DocumentPage key={`${course}/${slug}`} courseId={course} slug={slug} /> : <DocumentList />
}
