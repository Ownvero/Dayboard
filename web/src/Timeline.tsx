import { Check } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { CalEvent, Item } from '../../shared/types.ts';
import { clock, dayName } from './lib.ts';

const HOUR = 56, SNAP = 15, MIN_VISIBLE = 25;
type Block = { key: string; date: string; start: number; mins: number; item?: Item; event?: CalEvent };
interface Props {
  dates: string[]; today: string; now: number; items: Item[]; events: CalEvent[];
  onOpen(i: Item): void; onToggle(i: Item): void; onMove(i: Item, date: string, start: number): void; onCreate(date: string, start: number): void;
}

/** Puts overlapping blocks side by side. */
export function layout(blocks: Block[]) {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.mins - a.mins);
  const out = new Map<string, { col: number; cols: number }>();
  let group: Block[] = [], ends: number[] = [], groupEnd = -1;
  const flush = () => { for (const b of group) out.get(b.key)!.cols = ends.length; group = []; ends = []; };
  for (const b of sorted) {
    if (b.start >= groupEnd) flush();
    let col = ends.findIndex((e) => e <= b.start);
    if (col < 0) col = ends.length;
    ends[col] = b.start + Math.max(b.mins, MIN_VISIBLE);
    groupEnd = Math.max(...ends);
    out.set(b.key, { col, cols: 1 }); group.push(b);
  }
  flush();
  return out;
}

export function Timeline({ dates, today, now, items, events, onOpen, onToggle, onMove, onCreate }: Props) {
  const scroller = useRef<HTMLDivElement>(null), grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ item: Item; date: string; start: number } | null>(null);
  const grab = useRef<{ item: Item; x: number; y: number; offset: number; moved: boolean } | null>(null);
  const suppress = useRef(false);

  const blocks: Block[] = [
    ...items.filter((i) => i.date && i.start_min !== null).map((i) => ({ key: i.id, date: i.date!, start: i.start_min!, mins: i.duration_min, item: i })),
    ...events.filter((e) => e.start_min !== null).map((e) => ({ key: e.id, date: e.date, start: e.start_min!, mins: e.duration_min, event: e })),
  ];
  const first = Math.min(6, ...blocks.map((b) => Math.floor(b.start / 60)));
  const last = Math.max(23, ...blocks.map((b) => Math.min(24, Math.ceil((b.start + b.mins) / 60))));
  const y = (m: number) => ((m - first * 60) / 60) * HOUR;
  const allDay = events.filter((e) => e.start_min === null);

  const target = dates.includes(today) ? now : 9 * 60;
  const key = dates[0];
  // Opens on the current time, and leaves the scroll position alone after that.
  useEffect(() => { scroller.current?.scrollTo({ top: Math.max(0, y(target) - 140) }); }, [key]); // eslint-disable-line

  const place = (e: PointerEvent) => {
    const r = grid.current!.getBoundingClientRect();
    const col = Math.min(dates.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * dates.length)));
    return { date: dates[col]!, mins: ((e.clientY - r.top) / HOUR) * 60 + first * 60 };
  };
  const snap = (m: number, len = SNAP) => Math.max(0, Math.min(1440 - Math.min(len, 1440), Math.round(m / SNAP) * SNAP));

  return (
    <div className="timeline" ref={scroller} tabIndex={0} role="region" aria-label="Timeline">
      {(dates.length > 1 || allDay.length > 0) && (
        <div className="tl-head" style={{ '--cols': dates.length } as object}>
          <span />
          {dates.map((d) => (
            <div key={d} className={d === today ? 'tl-day is-today' : 'tl-day'}>
              {dates.length > 1 && <span>{dayName(d, { weekday: 'short' })} <b>{Number(d.slice(8))}</b></span>}
              {allDay.filter((e) => e.date === d).map((e) => <small key={e.id} title={e.title}>{e.title}</small>)}
            </div>
          ))}
        </div>
      )}
      <div className="tl-body" style={{ height: (last - first) * HOUR }}>
        <div className="tl-hours" aria-hidden="true">
          {Array.from({ length: last - first }, (_, i) => <span key={i} style={{ top: i * HOUR }}>{clock((first + i) * 60)}</span>)}
        </div>
        <div className="tl-grid" ref={grid} style={{ '--cols': dates.length, '--hour': `${HOUR}px` } as object}
          onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('tl-col')) { const p = place(e as never); onCreate(p.date, snap(p.mins - SNAP / 2)); } }}>
          {dates.map((d) => {
            const day = blocks.map((b) => (drag && b.item?.id === drag.item.id ? { ...b, date: drag.date, start: drag.start } : b)).filter((b) => b.date === d);
            const pos = layout(day);
            return (
              <div key={d} className="tl-col">
                {day.sort((a, b) => a.start - b.start).map((b) => {
                  const { col, cols } = pos.get(b.key)!, h = (Math.max(b.mins, MIN_VISIBLE) / 60) * HOUR - 2;
                  const when = `${clock(b.start)} to ${clock(b.start + b.mins)}`; // the label must contain the visible text
                  const style = { top: y(b.start), height: h, left: `calc(${(col / cols) * 100}% + 2px)`, width: `calc(${100 / cols}% - 4px)` };
                  const text = <><strong>{b.item?.title ?? b.event!.title}</strong>{h > 38 && <span> {when}</span>}</>;
                  if (b.event) return b.event.link
                    ? <a key={b.key} className="clip" data-area="meeting" data-google style={style} href={b.event.link} target="_blank" rel="noreferrer" aria-label={`${b.event.title}, ${when}, opens in Google Calendar`}><span className="clip-text">{text}</span></a>
                    : <div key={b.key} className="clip" data-area="meeting" data-google style={style}><span className="clip-text">{text}</span></div>;
                  const i = b.item!;
                  return (
                    <div key={b.key} className="clip" data-area={i.area} data-status={i.status} data-drag={drag?.item.id === i.id || undefined} style={style}>
                      {i.status !== 'missed' && (
                        <button className="tick" aria-pressed={i.status === 'done'} aria-label={`Done: ${i.title}`} onClick={() => onToggle(i)}><Check size={12} strokeWidth={2.5} /></button>
                      )}
                      <button className="clip-text" aria-label={`${i.title}, ${when}${i.status === 'open' ? '' : `, ${i.status}`}`}
                        onClick={() => { if (suppress.current) suppress.current = false; else onOpen(i); }}
                        onPointerDown={(e) => {
                          suppress.current = false;
                          if (e.pointerType === 'touch' || e.button !== 0 || i.status !== 'open') return;
                          grab.current = { item: i, x: e.clientX, y: e.clientY, offset: place(e).mins - b.start, moved: false };
                          e.currentTarget.setPointerCapture(e.pointerId);
                        }}
                        onPointerMove={(e) => {
                          const g = grab.current; if (!g) return;
                          if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) return;
                          g.moved = true;
                          const p = place(e);
                          setDrag({ item: g.item, date: p.date < today ? g.item.date! : p.date, start: snap(p.mins - g.offset, g.item.duration_min) });
                        }}
                        onPointerCancel={() => { grab.current = null; setDrag(null); }}
                        onPointerUp={() => {
                          const g = grab.current; grab.current = null;
                          if (g?.moved && drag) { suppress.current = true; onMove(g.item, drag.date, drag.start); }
                          setDrag(null);
                        }}>{text}</button>
                    </div>
                  );
                })}
                {d === today && now >= first * 60 && now <= last * 60 && <div className="playhead" style={{ top: y(now) }}><span>{clock(now)}</span></div>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
