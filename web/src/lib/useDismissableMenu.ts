import { useEffect, useRef } from 'react'

/**
 * The three things a hand-built dropdown menu has to get right, with no
 * dropdown primitive or positioning library to reach for: close on an
 * outside click, close on Escape, and hand focus back to the button that
 * opened it so keyboard navigation does not get stranded on the document.
 *
 * `setOpen` is expected to be a `useState` setter, whose identity is stable
 * across renders, so the listeners are not torn down and reattached on every
 * render — only when the menu actually opens or closes.
 */
export function useDismissableMenu(open: boolean, setOpen: (open: boolean) => void) {
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return

    function onPointerDown(event: MouseEvent | TouchEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }

    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, setOpen])

  return { containerRef, buttonRef }
}
