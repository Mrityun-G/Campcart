/**
 * Small, dependency-free SVG charts that follow the CampCart data-viz spec:
 *  - thin marks: columns ≤ 24px with a 4px rounded data-end, square at the baseline; 2px lines
 *  - recessive solid hairline grid, one baseline; a single y-axis (never dual)
 *  - hover layer by default: per-column hit targets, crosshair + one tooltip for lines,
 *    and the same readout on keyboard focus (arrow keys)
 *  - selective direct labels; a legend whenever there are ≥ 2 series; text in text tokens
 *  - every chart has a table view (ChartCard), so the tooltip never gates a value
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import { compactNumber, count as fullNumber, shortDay } from '../lib/format'
import type { SeriesPoint } from '../lib/types'
import { cx } from './ui'

// ----------------------------------------------------------------------------- scale helpers
export function niceScale(maxValue: number, integer = true, target = 4): { max: number; ticks: number[] } {
  if (!(maxValue > 0)) return { max: integer ? 4 : 1, ticks: integer ? [0, 1, 2, 3, 4] : [0, 0.25, 0.5, 0.75, 1] }
  const raw = maxValue / target
  const mag = 10 ** Math.floor(Math.log10(raw))
  const norm = raw / mag
  let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag
  if (integer) step = Math.max(1, Math.round(step))
  const max = Math.ceil(maxValue / step - 1e-9) * step
  const ticks: number[] = []
  for (let v = 0; v <= max + step / 2; v += step) ticks.push(Number(v.toFixed(6)))
  return { max, ticks }
}

/** Axis ticks: in full under 10,000, compact on an axis that reaches it — one style per axis. */
export function tickFormatter(max: number, prefix = ''): (v: number) => string {
  return max >= 10_000 ? (v) => prefix + compactNumber(v) : (v) => prefix + fullNumber(v)
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof ResizeObserver === 'undefined') {
      setWidth(el.clientWidth || 640)
      return
    }
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

const PLOT_H = 168
const M = { top: 18, right: 14, bottom: 26, left: 48 }

/** Evenly spaced x ticks anchored on the most recent day (the one readers look for). */
export function xTickIndexes(n: number, maxTicks = 6): number[] {
  if (n <= 1) return [0]
  const step = Math.max(1, Math.ceil((n - 1) / (maxTicks - 1)))
  const out: number[] = []
  for (let i = n - 1; i >= 0; i -= step) out.unshift(i)
  return out
}

function NoData({ top }: { top: number }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 flex justify-center" style={{ top: top + PLOT_H / 2 - 12 }}>
      <span className="rounded-full bg-surface px-3 py-1 text-xs text-ink-3">Nothing recorded in this period</span>
    </div>
  )
}

function Tooltip({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  const half = 84
  const left = Math.min(Math.max(x, half), Math.max(half, width - half))
  return (
    <div
      className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-lg"
      style={{ left }}
      role="presentation"
    >
      {children}
    </div>
  )
}

function useActiveIndex(n: number) {
  const [active, setActive] = useState<number | null>(null)
  const onKeyDown = (e: KeyboardEvent) => {
    if (!n) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const d = e.key === 'ArrowRight' ? 1 : -1
      setActive((a) => (a === null ? (d > 0 ? 0 : n - 1) : Math.min(n - 1, Math.max(0, a + d))))
    } else if (e.key === 'Home') setActive(0)
    else if (e.key === 'End') setActive(n - 1)
    else if (e.key === 'Escape') setActive(null)
  }
  return { active, setActive, onKeyDown }
}

function columnPath(x: number, y: number, w: number, base: number): string {
  const h = base - y
  const r = Math.min(4, w / 2, h)
  return `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${base}Z`
}

// ----------------------------------------------------------------------------- column chart
export function ColumnChart({
  data,
  seriesName,
  format = fullNumber,
  money = false,
}: {
  data: SeriesPoint[]
  seriesName: string
  format?: (v: number) => string
  money?: boolean
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const { active, setActive, onKeyDown } = useActiveIndex(data.length)
  const descId = useId()
  const maxV = Math.max(0, ...data.map((d) => d.value))
  const { max, ticks } = niceScale(maxV)
  const fmtTick = tickFormatter(max, money ? '₹' : '')
  const plotW = Math.max(0, width - M.left - M.right)
  const slot = data.length ? plotW / data.length : 0
  const barW = Math.max(1, Math.min(24, slot - 2)) // 2px surface gap between neighbours
  const base = M.top + PLOT_H
  const y = (v: number) => base - (max ? (v / max) * PLOT_H : 0)
  const peak = data.reduce((best, d, i) => (d.value > (best < 0 ? -1 : data[best].value) ? i : best), -1)

  return (
    <div ref={ref} className="relative" onPointerLeave={() => setActive(null)}>
      {width > 0 ? (
        <svg
          width={width}
          height={PLOT_H + M.top + M.bottom}
          role="img"
          aria-label={`${seriesName} column chart`}
          aria-describedby={descId}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
          className="block overflow-visible focus:outline-none focus-visible:ring-2 focus-visible:ring-cobalt"
        >
          <desc id={descId}>Use the left and right arrow keys to read each day. A table view is available.</desc>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--cc-axis)' : 'var(--cc-grid)'} strokeWidth={1} shapeRendering="crispEdges" />
              <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tabular fill-ink-3 text-[11px]">
                {fmtTick(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = M.left + i * slot + (slot - barW) / 2
            return d.value > 0 ? (
              <path key={d.date} d={columnPath(x, y(d.value), barW, base)} fill="var(--cc-series-1)" opacity={active === null || active === i ? 1 : 0.55} />
            ) : null
          })}
          {peak >= 0 && data[peak].value > 0 && active === null ? (
            <text x={M.left + peak * slot + slot / 2} y={y(data[peak].value) - 6} textAnchor="middle" className="fill-ink text-[11px] font-semibold">
              {format(data[peak].value)}
            </text>
          ) : null}
          {xTickIndexes(data.length).map((i) => {
            const cxPos = M.left + i * slot + slot / 2
            const anchor = cxPos - 24 < M.left ? 'start' : cxPos + 24 > width - M.right ? 'end' : 'middle'
            return (
              <text key={i} x={cxPos} y={base + 17} textAnchor={anchor} className="fill-ink-3 text-[11px]">
                {shortDay(data[i].date)}
              </text>
            )
          })}
          {/* Hit targets: the whole slot, taller than the mark. */}
          {data.map((d, i) => (
            <rect
              key={`hit-${d.date}`}
              x={M.left + i * slot}
              y={M.top}
              width={slot}
              height={PLOT_H}
              fill="transparent"
              onPointerEnter={() => setActive(i)}
              onPointerMove={() => setActive(i)}
            />
          ))}
        </svg>
      ) : (
        <div style={{ height: PLOT_H + M.top + M.bottom }} />
      )}
      {maxV === 0 && width > 0 ? <NoData top={M.top} /> : null}
      {active !== null && data[active] ? (
        <Tooltip x={M.left + active * slot + slot / 2} width={width}>
          <div className="text-sm font-semibold text-ink">{format(data[active].value)}</div>
          <div className="text-ink-3">
            {seriesName} · {shortDay(data[active].date)}
          </div>
        </Tooltip>
      ) : null}
    </div>
  )
}

// ----------------------------------------------------------------------------- line chart (≤ 4 series)
export type LineSeries = { key: string; name: string; color: string; data: SeriesPoint[] }

export function LineChart({ series, format = fullNumber }: { series: LineSeries[]; format?: (v: number) => string }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const n = series[0]?.data.length ?? 0
  const { active, setActive, onKeyDown } = useActiveIndex(n)
  const descId = useId()
  const right = 96 // room for direct end labels
  const maxV = Math.max(0, ...series.flatMap((s) => s.data.map((d) => d.value)))
  const { max, ticks } = niceScale(maxV)
  const fmtTick = tickFormatter(max)
  const plotW = Math.max(0, width - M.left - right)
  const base = M.top + PLOT_H
  const x = (i: number) => M.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW)
  const y = (v: number) => base - (max ? (v / max) * PLOT_H : 0)

  // Direct end labels only when they separate; otherwise the legend + tooltip carry identity.
  const ends = series.map((s) => y(s.data[n - 1]?.value ?? 0))
  const endLabelsFit = ends.every((a, i) => ends.every((b, j) => i === j || Math.abs(a - b) >= 14))

  const pick = (clientX: number, el: SVGSVGElement) => {
    const rect = el.getBoundingClientRect()
    const px = clientX - rect.left
    const i = n <= 1 ? 0 : Math.round(((px - M.left) / plotW) * (n - 1))
    setActive(Math.min(n - 1, Math.max(0, i)))
  }

  return (
    <div className="relative">
      <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1" aria-label="Legend">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-2 text-xs text-ink-2">
            <span className="h-0.5 w-4 rounded-full" style={{ background: s.color }} aria-hidden />
            {s.name}
          </li>
        ))}
      </ul>
      <div ref={ref} className="relative" onPointerLeave={() => setActive(null)}>
        {width > 0 ? (
          <svg
            width={width}
            height={PLOT_H + M.top + M.bottom}
            role="img"
            aria-label={`${series.map((s) => s.name).join(' and ')} line chart`}
            aria-describedby={descId}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onBlur={() => setActive(null)}
            onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
            onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
            className="block overflow-visible focus:outline-none focus-visible:ring-2 focus-visible:ring-cobalt"
          >
            <desc id={descId}>Use the left and right arrow keys to read each day. A table view is available.</desc>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={M.left + plotW} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--cc-axis)' : 'var(--cc-grid)'} strokeWidth={1} shapeRendering="crispEdges" />
                <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tabular fill-ink-3 text-[11px]">
                  {fmtTick(t)}
                </text>
              </g>
            ))}
            {xTickIndexes(n).map((i) => (
              <text
                key={i}
                x={x(i)}
                y={base + 17}
                textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
                className="fill-ink-3 text-[11px]"
              >
                {shortDay(series[0].data[i].date)}
              </text>
            ))}
            {active !== null ? <line x1={x(active)} x2={x(active)} y1={M.top} y2={base} stroke="var(--cc-axis)" strokeWidth={1} /> : null}
            {series.map((s) => (
              <path
                key={s.key}
                d={s.data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.value)}`).join('')}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
            {series.map((s) => {
              const i = active ?? n - 1
              const v = s.data[i]?.value ?? 0
              return <circle key={s.key} cx={x(i)} cy={y(v)} r={4} fill={s.color} stroke="var(--cc-surface)" strokeWidth={2} />
            })}
            {active === null && endLabelsFit
              ? series.map((s) => (
                  <text key={s.key} x={x(n - 1) + 10} y={y(s.data[n - 1]?.value ?? 0)} dy="0.32em" className="fill-ink-2 text-[11px] font-medium">
                    {s.name} · {format(s.data[n - 1]?.value ?? 0)}
                  </text>
                ))
              : null}
          </svg>
        ) : (
          <div style={{ height: PLOT_H + M.top + M.bottom }} />
        )}
        {maxV === 0 && width > 0 ? <NoData top={M.top} /> : null}
        {active !== null && n ? (
          <Tooltip x={x(active)} width={width}>
            <div className="mb-1 text-ink-3">{shortDay(series[0].data[active].date)}</div>
            {series.map((s) => (
              <div key={s.key} className="flex items-center gap-2">
                <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} aria-hidden />
                <span className="font-semibold text-ink">{format(s.data[active].value)}</span>
                <span className="text-ink-3">{s.name}</span>
              </div>
            ))}
          </Tooltip>
        ) : null}
      </div>
    </div>
  )
}

// ----------------------------------------------------------------------------- ranked bars
export function BarList({ data, format = fullNumber }: { data: { name: string; value: number }[]; format?: (v: number) => string }) {
  const total = data.reduce((s, d) => s + d.value, 0)
  const max = Math.max(1, ...data.map((d) => d.value))
  const [hover, setHover] = useState<number | null>(null)
  if (!data.length) return <p className="py-6 text-sm text-ink-3">No live listings yet.</p>
  return (
    <ul className="flex flex-col gap-2" aria-label="Ranked bars">
      {data.map((d, i) => (
        <li
          key={d.name}
          tabIndex={0}
          onPointerEnter={() => setHover(i)}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(i)}
          onBlur={() => setHover(null)}
          className="group relative grid grid-cols-[minmax(96px,150px)_1fr] items-center gap-3 rounded-lg py-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-cobalt"
          aria-label={`${d.name}: ${format(d.value)} (${total ? Math.round((d.value / total) * 100) : 0}%)`}
        >
          <span className="truncate text-xs text-ink-2">{d.name}</span>
          <span className="flex items-center gap-2">
            <span
              className="h-3.5 rounded-r-[4px] transition-opacity"
              style={{ width: `${Math.max(2, (d.value / max) * 82)}%`, background: 'var(--cc-series-1)', opacity: hover === null || hover === i ? 1 : 0.55 }}
              aria-hidden
            />
            <span className="tabular text-xs font-semibold text-ink">{format(d.value)}</span>
          </span>
          {hover === i ? (
            <span className="pointer-events-none absolute -top-8 left-[150px] z-10 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs shadow-md">
              <strong className="text-ink">{total ? Math.round((d.value / total) * 100) : 0}%</strong>
              <span className="text-ink-3"> of live listings</span>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

// ----------------------------------------------------------------------------- card with table view
export function ChartCard({
  title,
  summary,
  children,
  table,
  fetching,
}: {
  title: string
  summary?: ReactNode
  children: ReactNode
  table: { columns: string[]; rows: (string | number)[][] }
  fetching?: boolean
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const id = useId()
  return (
    <section className="rounded-2xl border border-line bg-surface p-5" aria-labelledby={id}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 id={id} className="text-sm font-semibold text-ink">
            {title}
          </h3>
          {summary ? <p className="mt-0.5 text-xs text-ink-3">{summary}</p> : null}
        </div>
        <div className="flex rounded-full border border-line p-0.5" role="group" aria-label={`${title} view`}>
          {(['chart', 'table'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cx('rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize', view === v ? 'bg-ink text-on-ink' : 'text-ink-2 hover:text-ink')}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {/* Refetch keeps the frame: hold the previous render at reduced opacity. */}
      <div className={cx('transition-opacity', fetching && 'opacity-50')} aria-busy={fetching || undefined}>
        {view === 'chart' ? (
          children
        ) : (
          <div className="max-h-[220px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-line">
                  {table.columns.map((c) => (
                    <th key={c} scope="col" className="micro py-1.5 pr-3 font-semibold">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular">
                {table.rows.map((r, i) => (
                  <tr key={i} className="border-b border-line/60">
                    {r.map((c, j) => (
                      <td key={j} className="py-1.5 pr-3 text-ink">
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}

export function useSeriesTotal(data: SeriesPoint[] | undefined): number {
  return useMemo(() => (data ?? []).reduce((s, d) => s + d.value, 0), [data])
}
