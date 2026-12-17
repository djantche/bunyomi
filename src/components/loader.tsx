'use client'

// Le lancement de l'application attend les couvertures visibles avant de se lever.
import { useEffect, useState, type RefObject } from 'react'

/**
 * Les images visibles de [stage] sont-elles chargées ? Une image hors de l'écran ne retient rien ; il faut deux relevés
 * calmes de suite, le temps que des images arrivées avec les données (premières pages des chapitres) soient demandées.
 */
export function useImagesSettled(stage: RefObject<HTMLElement | null>, active: boolean): boolean {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (!active) return setSettled(false)
    let calm = 0
    const timer = setInterval(() => {
      const root = stage.current
      if (!root) return
      const bottom = window.innerHeight
      const pending = [...root.querySelectorAll('img')].some((img) => {
        if (img.complete) return false
        const box = img.getBoundingClientRect()
        return box.width > 0 && box.bottom > 0 && box.top < bottom
      })
      calm = pending ? 0 : calm + 1
      if (calm < 2) return
      clearInterval(timer)
      setSettled(true)
    }, 100)
    return () => clearInterval(timer)
  }, [active, stage])
  return settled
}
