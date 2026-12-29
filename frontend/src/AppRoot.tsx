import type { ReactNode } from 'react'
import { ServiceUnavailable } from '@/components/ServiceUnavailable'
import { useServiceUnavailable } from '@/service/service-status'

export function AppRoot({ children }: { children: ReactNode }) {
  // biome-ignore lint/complexity/noUselessFragments: the fragment narrows ReactNode to a valid JSX element return type
  return useServiceUnavailable() ? <ServiceUnavailable /> : <>{children}</>
}
