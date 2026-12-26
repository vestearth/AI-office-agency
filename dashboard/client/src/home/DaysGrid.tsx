import { useRef, useState } from 'react'
import type { HomeDay } from '../../../shared/home'
import { heatCells, moveCell } from './homeState'
import { DAYS_LEGEND, DAYS_TITLE, PAGE_LABEL, dateText, dayCellText } from './homeText'

export interface DaysGridProps {
  days: HomeDay[]
  today: string
  timeZone: string
}

/** Twelve weeks, one column per week starting on Monday. The grid is one tab stop; arrow keys move between cells. */
export default function DaysGrid({ days, today, timeZone }: DaysGridProps) {
  const cells = heatCells(days)
  const grid = useRef<HTMLDivElement>(null)
  const [stop, setStop] = useState<number | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const stopAt = stop !== null && stop < cells.length ? stop : cells.length - 1
  const label = (i: number): string => dayCellText(dateText(cells[i].date, timeZone), cells[i].opened, cells[i].closed)
  return (
    <section className="home-days" aria-label={DAYS_TITLE}>
      <h3 className="home-h home-days-title">{DAYS_TITLE}</h3>
      <div ref={grid} className="home-cells" role="group" aria-label={PAGE_LABEL.days}>
        {cells.map((cell, i) => (
          <span
            key={cell.date}
            className="home-cell"
            role="img"
            aria-label={label(i)}
            data-level={cell.level}
            data-today={cell.date === today}
            tabIndex={i === stopAt ? 0 : -1}
            onMouseEnter={() => setShown(i)}
            onMouseLeave={() => setShown(null)}
            onFocus={() => { setStop(i); setShown(i) }}
            onBlur={() => setShown(null)}
            onKeyDown={(e) => {
              const next = moveCell(i, e.key, cells.length)
              if (next === null) return
              e.preventDefault()
              ;(grid.current?.children[next] as HTMLElement | undefined)?.focus()
            }}
          />
        ))}
      </div>
      <p className="home-days-text" aria-live="polite">{shown !== null && shown < cells.length ? label(shown) : ''}</p>
      <ul className="home-legend">
        {DAYS_LEGEND.map((item, level) => (
          <li key={level}><span className="home-swatch" data-level={level} aria-hidden="true" />{item}</li>
        ))}
      </ul>
    </section>
  )
}
