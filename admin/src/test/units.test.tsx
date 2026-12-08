import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ChartCard, ColumnChart, niceScale, tickFormatter } from '../components/charts'
import { compactNumber, humanize, money } from '../lib/format'
import { validateSetting } from '../pages/Settings'

describe('format', () => {
  it('formats rupees with Indian grouping', () => {
    expect(money(150000)).toBe('₹1,50,000')
    expect(money(99.5)).toBe('₹99.50')
    expect(money(null)).toBe('—')
  })
  it('compacts only from 10,000', () => {
    expect(compactNumber(9999)).toBe('9,999')
    expect(compactNumber(250000)).toMatch(/2\.5\s?L/)
  })
  it('humanizes status codes', () => {
    expect(humanize('pending_verification')).toBe('Pending verification')
    expect(humanize('admin.product_approved')).toBe('Admin product approved')
  })
})

describe('chart scales', () => {
  it('produces clean integer ticks that cover the max', () => {
    expect(niceScale(7)).toEqual({ max: 8, ticks: [0, 2, 4, 6, 8] })
    expect(niceScale(1).ticks).toEqual([0, 1])
    expect(niceScale(0).max).toBe(4)
    const s = niceScale(23456, false)
    expect(s.max).toBeGreaterThanOrEqual(23456)
    expect(s.ticks[0]).toBe(0)
  })
  it('uses full numbers under 10,000 and compact above', () => {
    expect(tickFormatter(8000)(2000)).toBe('2,000')
    expect(tickFormatter(40000, '₹')(20000)).toMatch(/^₹20\s?K$/)
  })
})

describe('ColumnChart', () => {
  const data = Array.from({ length: 10 }, (_, i) => ({ date: `2026-11-${String(20 + i).padStart(2, '0')}`, value: i % 3 === 0 ? 0 : i }))

  it('draws one thin mark per non-zero day and labels only the peak', () => {
    const { container } = render(<ColumnChart data={data} seriesName="Registrations" />)
    const bars = container.querySelectorAll('path')
    expect(bars).toHaveLength(data.filter((d) => d.value > 0).length)
    // every mark is ≤ 24px wide (path starts "Mx,base V..." and the H segment spans the width)
    for (const b of bars) {
      const nums = (b.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g)!.map(Number)
      // d = M x,base V y+r Q x,y x+r,y H x+w-r ...  ->  width = (x+w-r) + r - x
      const [x, , , , , xPlusR, , hEnd] = nums
      const width = hEnd + (xPlusR - x) - x
      expect(width).toBeLessThanOrEqual(24.01)
    }
    // Selective direct labels: exactly one value label, on the peak column.
    const labels = container.querySelectorAll('text.font-semibold')
    expect(labels).toHaveLength(1)
    expect(labels[0].textContent).toBe('8')
  })

  it('shows the same readout on keyboard focus as on hover', () => {
    render(<ColumnChart data={data} seriesName="Registrations" />)
    const chart = screen.getByRole('img', { name: /registrations column chart/i })
    fireEvent.keyDown(chart, { key: 'End' })
    expect(screen.getByText(/Registrations · 29 Nov/)).toBeInTheDocument()
  })

  it('has a table view twin', () => {
    render(
      <ChartCard title="New registrations" table={{ columns: ['Day', 'Registrations'], rows: [['20 Nov', 3]] }}>
        <ColumnChart data={data} seriesName="Registrations" />
      </ChartCard>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'table' }))
    expect(screen.getByRole('columnheader', { name: 'Registrations' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '20 Nov' })).toBeInTheDocument()
  })
})

describe('settings validation mirrors the server rules', () => {
  it('rejects out-of-range and non-integer values', () => {
    expect(validateSetting('offers.expiry_hours', '48')).toBeNull()
    expect(validateSetting('offers.expiry_hours', '0')).toMatch(/Between 1 and 336/)
    expect(validateSetting('audit.retention_days', '30')).toMatch(/Between 365/)
    expect(validateSetting('listings.max_images', '2.5')).toBe('Whole number required')
  })
})
