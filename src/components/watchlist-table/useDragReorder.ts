import { useCallback, useRef, useState, type DragEvent } from 'react'

interface UseDragReorderOptions {
  disabled: boolean
  onReorder: (sourceId: string, targetId: string) => void
}

export function useDragReorder({ disabled, onReorder }: UseDragReorderOptions) {
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)
  const draggingIdRef = useRef<string | null>(null)
  const disabledRef = useRef(disabled)
  const onReorderRef = useRef(onReorder)
  disabledRef.current = disabled
  onReorderRef.current = onReorder

  const clearDragState = useCallback(() => {
    draggingIdRef.current = null
    setDraggingId(null)
    setDragOverId(null)
  }, [])

  const handleDragStart = useCallback((id: string, event: DragEvent<HTMLElement>) => {
    event.stopPropagation()
    event.dataTransfer.effectAllowed = 'move'
    draggingIdRef.current = id
    setDraggingId(id)
  }, [])

  const handleDragOver = useCallback((id: string, event: DragEvent<HTMLElement>) => {
    const sourceId = draggingIdRef.current
    if (disabledRef.current || !sourceId || sourceId === id) return
    event.preventDefault()
    setDragOverId(id)
  }, [])

  const handleDragLeave = useCallback((id: string, event: DragEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return
    }
    setDragOverId((current) => (current === id ? null : current))
  }, [])

  const handleDrop = useCallback(
    (id: string, event: DragEvent<HTMLElement>) => {
      const sourceId = draggingIdRef.current
      if (!sourceId) return
      event.preventDefault()
      if (!disabledRef.current && sourceId !== id) {
        onReorderRef.current(sourceId, id)
      }
      clearDragState()
    },
    [clearDragState]
  )

  return {
    draggingId,
    dragOverId,
    handleDragStart,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleDragEnd: clearDragState
  }
}
