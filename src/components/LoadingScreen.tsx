import { useEffect, useRef } from 'react'
import './LoadingScreen.css'

type Props = {
  phase?: 'idle' | 'compiling' | 'grounding' | 'sharpening'
}

/** Pixel-art scales of justice drawn to an offscreen bitmap, then spun. */
function drawScalesBitmap(ctx: CanvasRenderingContext2D, size: number) {
  const s = size / 32
  ctx.clearRect(0, 0, size, size)
  ctx.imageSmoothingEnabled = false

  const px = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(Math.round(x * s), Math.round(y * s), Math.round(w * s), Math.round(h * s))
  }

  const ink = '#1a1814'
  const mid = '#3d3830'
  const gold = '#c4a35a'
  const goldDark = '#8a7038'
  const pan = '#2a2620'

  // Pillar / stem
  px(15, 6, 2, 20, ink)
  px(14, 25, 4, 2, ink)
  px(12, 27, 8, 2, mid)

  // Crossbeam
  px(6, 8, 20, 2, ink)
  px(5, 7, 2, 3, goldDark)
  px(25, 7, 2, 3, goldDark)

  // Fulcrum diamond
  px(14, 5, 4, 2, gold)
  px(15, 4, 2, 1, gold)
  px(15, 7, 2, 1, goldDark)

  // Left chain
  px(7, 10, 1, 5, mid)
  px(8, 10, 1, 5, mid)
  // Right chain
  px(23, 10, 1, 5, mid)
  px(24, 10, 1, 5, mid)

  // Left pan (slightly up)
  px(4, 14, 8, 1, pan)
  px(5, 15, 6, 1, pan)
  px(6, 16, 4, 1, goldDark)

  // Right pan (slightly down)
  px(20, 15, 8, 1, pan)
  px(21, 16, 6, 1, pan)
  px(22, 17, 4, 1, goldDark)

  // Balance weights hint
  px(7, 13, 2, 1, gold)
  px(23, 14, 2, 1, gold)
}

export function LoadingScreen({ phase = 'compiling' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const spriteRef = useRef<HTMLCanvasElement | null>(null)
  const frameRef = useRef(0)
  const angleRef = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const SIZE = 128
    canvas.width = SIZE
    canvas.height = SIZE

    if (!spriteRef.current) {
      const off = document.createElement('canvas')
      off.width = SIZE
      off.height = SIZE
      const octx = off.getContext('2d')
      if (octx) {
        octx.imageSmoothingEnabled = false
        drawScalesBitmap(octx, SIZE)
        spriteRef.current = off
      }
    }

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const paint = (angle: number) => {
      ctx.clearRect(0, 0, SIZE, SIZE)
      ctx.save()
      ctx.translate(SIZE / 2, SIZE / 2)
      ctx.rotate(angle)
      ctx.imageSmoothingEnabled = false
      if (spriteRef.current) {
        ctx.drawImage(spriteRef.current, -SIZE / 2, -SIZE / 2)
      }
      ctx.restore()
    }

    if (reduced) {
      paint(0)
      return
    }

    let raf = 0
    const tick = () => {
      angleRef.current += 0.045
      frameRef.current += 1
      const wobble = Math.sin(angleRef.current * 2) * 0.08
      paint(angleRef.current + wobble)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const status =
    phase === 'grounding'
      ? 'Checking results…'
      : phase === 'sharpening'
        ? 'Sharpening…'
        : 'Reading your brief…'

  return (
    <div className="loading-screen" role="status" aria-live="polite" aria-busy="true">
      <div className="loading-screen__stage">
        <canvas
          ref={canvasRef}
          className="loading-screen__bitmap"
          width={128}
          height={128}
          aria-hidden
        />
        <p className="loading-screen__status">{status}</p>
      </div>
      <p className="loading-screen__motto">Justice Through Search</p>
    </div>
  )
}
