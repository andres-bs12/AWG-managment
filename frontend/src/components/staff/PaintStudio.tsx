import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '../ui/Button'
import type { Photo } from '../../domain/types'
import {
  applyPaintFilter,
  cssFallbackFilter,
  loadPaintImage,
  PAINT_FILTERS,
  rasterizePhoto,
  type PaintFilter,
} from '../../lib/paintFilters'
import { usePanZoom, zoomLevel } from '../../lib/usePanZoom'
import type { ImmersiveChrome } from '../../lib/useImmersiveChrome'
import { MagnifierIcon, ZoomControl } from './ZoomControl'
import styles from './PaintStudio.module.css'

type Props = {
  photos: Photo[]
  alt: string
  /** Painting mode from the page: the tool bar floats over the photo and steps away while painting. */
  chrome?: ImmersiveChrome
  onPhotoReady?: (ready: boolean) => void
}

type Bitmap = {
  src: string
  width: number
  height: number
  pixels: Uint8ClampedArray | null
}

/** How long the zoom level stays on screen after the last change. */
const HUD_MS = 900

export function PaintStudio({ photos, alt, chrome, onPhotoReady }: Props) {
  const [index, setIndex] = useState(0)
  const id = useId()
  const [filter, setFilter] = useState<PaintFilter>('color')
  const [bitmap, setBitmap] = useState<Bitmap | null>(null)
  const [mode, setMode] = useState<'canvas' | 'css'>('canvas')
  const [status, setStatus] = useState('Loading photo…')
  const [zoomOpen, setZoomOpen] = useState(false)
  const zoomAtPress = useRef(false)
  const [hud, setHud] = useState(false)
  const [moreFilters, setMoreFilters] = useState(false)
  const hudTimer = useRef(0)
  const stageRef = useRef<HTMLDivElement>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const filtersRef = useRef<HTMLDivElement>(null)
  const photo = photos[Math.min(index, Math.max(0, photos.length - 1))] ?? photos[0]
  const shown = chrome ? chrome.shown : true
  const toggleChrome = chrome?.toggle
  const chromeGesture = chrome?.gesture
  const setKeep = chrome?.setKeep

  const { percent, minPercent, maxPercent, zoomIn, zoomOut, fit, setRelative } = usePanZoom({
    stageRef,
    layerRef,
    width: bitmap?.width ?? 0,
    height: bitmap?.height ?? 0,
    resetKey: photo?.id ?? 'empty',
    // The first tap on the photo only closes an open zoom slider; otherwise a tap shows or hides the bars.
    // Judged at the press: the slider's own hover close can land before the tap is confirmed.
    onTap: () => { if (zoomAtPress.current || zoomOpen) setZoomOpen(false); else toggleChrome?.() },
    onGesture: () => chromeGesture?.(),
  })

  // Keyed on the photo itself: the page refreshes its order every minute with new objects for the same
  // photo, and reloading it then would blank the reference and reset the zoom while Gaby paints.
  const photoId = photo?.id
  const photoSrc = photo?.dataUrl
  useEffect(() => {
    if (!photoSrc) {
      setBitmap(null)
      setStatus('No photos uploaded')
      return
    }
    let cancelled = false
    setStatus('Loading photo…')
    setBitmap(null)
    loadPaintImage(photoSrc)
      .then(({ image }) => {
        if (cancelled) return
        const raster = rasterizePhoto(image)
        setBitmap({
          src: photoSrc,
          width: raster.width,
          height: raster.height,
          pixels: raster.pixels,
        })
        setMode(raster.pixels ? 'canvas' : 'css')
        setStatus('')
      })
      .catch(() => {
        if (!cancelled) setStatus('Could not load this photo.')
      })
    return () => {
      cancelled = true
    }
  }, [photoId, photoSrc])

  useEffect(() => { onPhotoReady?.(Boolean(bitmap)) }, [bitmap, onPhotoReady])
  useEffect(() => () => onPhotoReady?.(false), [onPhotoReady])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !bitmap?.pixels) return
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.putImageData(applyPaintFilter(bitmap.pixels, bitmap.width, bitmap.height, filter), 0, 0)
  }, [bitmap, filter])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement | null)?.closest('[role=tablist],[role=slider]')) return
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1))
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(photos.length - 1, i + 1))
      const n = Number(e.key)
      if (n >= 1 && n <= PAINT_FILTERS.length) setFilter(PAINT_FILTERS[n - 1].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [photos.length])

  // The open slider keeps the bars; the bars leaving close it.
  useEffect(() => { setKeep?.('zoom', zoomOpen) }, [zoomOpen, setKeep])
  useEffect(() => { if (!shown) setZoomOpen(false) }, [shown])

  // Zooming without the slider in view (pinch, wheel, double tap, keys) shows the level for a moment.
  const lastZoom = useRef({ photo: photoId, percent })
  useEffect(() => {
    const before = lastZoom.current
    lastZoom.current = { photo: photoId, percent }
    if (zoomOpen) { setHud(false); return }
    if (before.photo !== photoId || before.percent === percent) return
    setHud(true)
    window.clearTimeout(hudTimer.current)
    hudTimer.current = window.setTimeout(() => setHud(false), HUD_MS)
  }, [percent, photoId, zoomOpen])
  useEffect(() => () => window.clearTimeout(hudTimer.current), [])

  // A fade at the end of the filters says more of them scroll in on a narrow phone.
  useEffect(() => {
    const row = filtersRef.current
    if (!row) return
    const update = () => setMoreFilters(row.scrollWidth - row.scrollLeft - row.clientWidth > 2)
    update()
    row.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(row)
    return () => { row.removeEventListener('scroll', update); observer.disconnect() }
  }, [])

  const level = zoomLevel(percent, minPercent, maxPercent)

  return (
    <div className={styles.studio} data-chrome={shown ? 'shown' : 'hidden'}>
      <div
        ref={stageRef}
        className={styles.stage}
        data-paint-stage=""
        onPointerDownCapture={() => { zoomAtPress.current = zoomOpen }}
        onContextMenu={(e) => e.preventDefault()}
        id={`${id}-photo-panel`}
        role={photos.length > 1 ? 'tabpanel' : 'region'}
        aria-labelledby={photos.length > 1 ? `${id}-photo-${Math.min(index, photos.length - 1)}` : undefined}
        aria-label={photos.length > 1 ? undefined : 'Painting reference photo'}
      >
        {bitmap ? (
          <div
            ref={layerRef}
            className={styles.layer}
            style={{ width: bitmap.width, height: bitmap.height }}
          >
            {mode === 'canvas' && bitmap.pixels ? (
              <canvas role="img" ref={canvasRef} className={styles.bitmap} aria-label={alt} />
            ) : (
              <img
                className={styles.bitmap}
                src={bitmap.src}
                alt={alt}
                draggable={false}
                style={{ filter: cssFallbackFilter(filter) }}
              />
            )}
          </div>
        ) : (
          <p className={styles.status} role="status">
            {status}
          </p>
        )}
      </div>

      <div className={styles.hud} data-on={hud ? 'true' : 'false'} data-paint-hud="" aria-hidden="true">
        <MagnifierIcon className={styles.hudIcon} />
        <span className={styles.hudBar}><span style={{ height: `${level * 100}%` }} /></span>
        <span>{percent}%</span>
      </div>
      <p className={styles.tip} data-on={chrome?.tipOn ? 'true' : 'false'} aria-hidden="true">
        {chrome?.tipKind === 'point' ? 'Point at the top or bottom edge for the controls' : 'Tap the photo for the controls'}
      </p>

      <div ref={chrome?.bottomRef} className={styles.bar} data-paint-bar="bottom">
        <div ref={filtersRef} className={styles.filters} data-more={moreFilters ? 'true' : 'false'} role="toolbar" aria-label="Drawing filters">
          {PAINT_FILTERS.map((item) => (
            <Button
              key={item.id}
              className={styles.chip}
              tone="staff"
              variant="ghost"
              selected={filter === item.id}
              title={item.hint}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </Button>
          ))}
        </div>
        <div className={styles.end}>
          {photos.length > 1 ? (
            <div className={styles.thumbs} role="tablist" aria-label="Photos">
              {photos.map((item, i) => (
                <button
                  key={item.id}
                  type="button"
                  className={styles.thumb}
                  id={`${id}-photo-${i}`}
                  role="tab"
                  aria-selected={i === index}
                  aria-controls={`${id}-photo-panel`}
                  tabIndex={i === index ? 0 : -1}
                  data-active={i === index ? 'true' : 'false'}
                  aria-label={`Photo ${i + 1} of ${photos.length}`}
                  onClick={() => setIndex(i)}
                  onKeyDown={event => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                    event.preventDefault(); event.stopPropagation()
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? photos.length - 1 : (i + (event.key === 'ArrowLeft' ? -1 : 1) + photos.length) % photos.length
                    setIndex(next)
                    document.getElementById(`${id}-photo-${next}`)?.focus()
                  }}
                >
                  <img src={item.dataUrl} alt="" />
                </button>
              ))}
            </div>
          ) : null}
          <ZoomControl
            percent={percent}
            minPercent={minPercent}
            maxPercent={maxPercent}
            open={zoomOpen}
            onOpenChange={setZoomOpen}
            onZoomIn={zoomIn}
            onZoomOut={zoomOut}
            onFit={fit}
            onSetPercent={(value) => setRelative(value / 100)}
          />
        </div>
      </div>
    </div>
  )
}
