import { useEffect, useRef, useState } from 'react';
import type { LogEvent } from '../engine/types';

const ROW = 22;
/** Windowed list: only the visible slice is in the DOM, so very long event logs stay cheap on phones. */
export function VirtualLog({ events, height = 360, follow = false }: { events: LogEvent[]; height?: number; follow?: boolean }) {
  const [top, setTop] = useState(0); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [events.length, follow]);
  const start = Math.max(0, Math.floor(top / ROW) - 6); const end = Math.min(events.length, start + Math.ceil(height / ROW) + 12);
  return (
    <div className="vlog" ref={box} style={{ height }} onScroll={e => setTop(e.currentTarget.scrollTop)} role="log" aria-label="Simulation terminal">
      <div style={{ height: events.length * ROW, position: 'relative' }}>
        {events.slice(start, end).map((e, i) => (
          <div key={e.seq} className={`logrow k-${e.kind}`} style={{ position: 'absolute', top: (start + i) * ROW, height: ROW }} title={e.text}>
            <span className="d">{e.date}</span><span className="k">{e.kind}</span><span className="t">{e.text}</span>
          </div>
        ))}
      </div>
      {events.length === 0 && <div className="empty">No events.</div>}
    </div>
  );
}
