import type { AnchorHTMLAttributes } from 'react'
import { Link } from 'react-router'

/** Lets every Astryx link and navigation item navigate inside the application. */
export function RouterLink({ href = '', ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <Link to={href} {...props} />
}
