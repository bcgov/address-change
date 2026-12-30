import { useEffect, useRef } from 'react'

/** Moves focus to the returned element when it mounts so screen readers announce the new page. */
export default function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])
  return ref
}
