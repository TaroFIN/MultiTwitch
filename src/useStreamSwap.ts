import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

export function useStreamSwap(
  area: Readonly<Ref<HTMLElement | null>>,
  swap: (sourceId: string, targetId: string) => void,
) {
  const pickedId = ref<string | null>(null)
  const draggingId = ref<string | null>(null)
  const targetId = ref<string | null>(null)
  let press: PointerEvent | undefined
  let moved = false
  let scrollFrame = 0

  function tileId(element: Element | null) {
    return element?.closest<HTMLElement>('[data-stream-id]')?.dataset.streamId
  }

  function cancelSwap() {
    if (press) moved = true // Ignore the click that may follow a cancelled press.
    cancelAnimationFrame(scrollFrame)
    stopTracking()
    pickedId.value = draggingId.value = targetId.value = null
  }

  function stopTracking() {
    press = undefined
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onRelease)
    window.removeEventListener('pointercancel', cancelSwap)
  }

  function updateTarget(x: number, y: number) {
    cancelAnimationFrame(scrollFrame)
    const grid = area.value
    if (!grid) return
    const id = tileId(document.elementFromPoint(x, y))
    targetId.value = id && id !== draggingId.value ? id : null

    // Scroll only the viewer, so off-screen tiles are reachable on narrow layouts.
    const bounds = grid.getBoundingClientRect()
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return
    const step = y < bounds.top + 36 ? -10 : y > bounds.bottom - 36 ? 10 : 0
    if (!step) return
    scrollFrame = requestAnimationFrame(() => {
      const before = grid.scrollTop
      grid.scrollTop += step
      if (grid.scrollTop !== before) updateTarget(x, y)
    })
  }

  function onMove(event: PointerEvent) {
    if (event.pointerId !== press?.pointerId) return
    if (!event.buttons) return cancelSwap()
    if (!moved) {
      if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < 5) return
      moved = true
      pickedId.value = null
    }
    updateTarget(event.clientX, event.clientY)
  }

  function onRelease(event: PointerEvent) {
    if (event.pointerId !== press?.pointerId) return
    if (!moved) {
      stopTracking()
      draggingId.value = null
      return
    }
    updateTarget(event.clientX, event.clientY)
    if (draggingId.value && targetId.value) swap(draggingId.value, targetId.value)
    cancelSwap()
  }

  const handleEvents = {
    pointerdown(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return
      const handle = event.currentTarget as HTMLElement
      const id = tileId(handle)
      if (!id) return
      // Shield the iframes before the first move, even if it lands on another player.
      handle.setPointerCapture(event.pointerId)
      draggingId.value = id
      press = event
      moved = false
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onRelease)
      window.addEventListener('pointercancel', cancelSwap)
    },
    click(event: MouseEvent) {
      if (moved && event.detail) return
      const id = tileId(event.currentTarget as Element)
      if (!id) return
      if (!pickedId.value) {
        pickedId.value = id
        return
      }
      if (pickedId.value !== id) swap(pickedId.value, id)
      cancelSwap()
    },
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') cancelSwap()
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('blur', cancelSwap)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('blur', cancelSwap)
    cancelSwap()
  })

  return { pickedId, draggingId, targetId, handleEvents, cancelSwap }
}
