// Mini-map: the plan of the current option with a live "you are here" marker (position + view cone) and, while flying
// between rooms, the destination room highlighted. Same orientation as the Plan mode view (plan north-up as drawn).
// The marker is moved directly in the DOM every animation frame (no React re-render).
import { useEffect, useMemo, useRef } from 'react';
import { norm } from './lib/plan.js';
import { roomName } from './lib/tour.js';

export function Minimap({ S, stops, tRef, camInfo, active, mode, lang, onRoom, open, onToggle, title }) {
  const markRef = useRef(null), svgRef = useRef(null), destRef = useRef('');
  const box = useMemo(() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of S.slab) { const [a, b, c, d] = norm(r); x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d); }
    const p = 40;
    return { x: x0 - p, y: y0 - p, w: x1 - x0 + 2 * p, h: y1 - y0 + 2 * p };
  }, [S]);
  const rooms = useMemo(() => S.rooms.map(([id, , , , rects]) => ({ id, rects: rects.map(norm) })), [S]);
  const activeRoom = stops[active]?.room;

  useEffect(() => {
    if (!open) return undefined;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const c = camInfo.current, g = markRef.current;
      if (!g || c.x == null) return;
      const inside = c.x > box.x && c.x < box.x + box.w && c.y > box.y && c.y < box.y + box.h;
      const x = Math.min(box.x + box.w - 20, Math.max(box.x + 20, c.x)), y = Math.min(box.y + box.h - 20, Math.max(box.y + 20, c.y));
      g.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((c.yaw * 180) / Math.PI).toFixed(1)})`);
      g.classList.toggle('far', !inside);
      g.classList.toggle('high', inside && c.h > 2.8); // above the walls (flying)
      // destination: the stop the scroll position is heading to, while the camera is not there yet
      const goal = stops[Math.round(tRef.current)];
      const dest = mode === 'tour' && goal?.room && goal.room !== activeRoom ? goal.room : '';
      if (dest !== destRef.current && svgRef.current) {
        destRef.current = dest;
        svgRef.current.querySelectorAll('[data-room]').forEach((el) => el.classList.toggle('dest', el.dataset.room === dest));
      }
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [open, box, camInfo, stops, tRef, mode, activeRoom]);

  const fovHalf = 0.5; // radians, drawn cone (the real horizontal FOV varies with the window)
  const R = 150;
  const cone = `M0 0 L${(Math.cos(-fovHalf) * R).toFixed(1)} ${(Math.sin(-fovHalf) * R).toFixed(1)} A${R} ${R} 0 0 1 ${(Math.cos(fovHalf) * R).toFixed(1)} ${(Math.sin(fovHalf) * R).toFixed(1)} Z`;

  return (
    <div className={`minimap ${open ? 'open' : ''}`}>
      <button className="mm-toggle" onClick={onToggle} aria-expanded={open} title={title}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4l4.5-1.5 5 2L17 3v13l-4.5 1.5-5-2L3 17z M7.5 2.5v13 M12.5 4.5v13" /></svg>
      </button>
      {open && (
        <svg ref={svgRef} className="mm-plan" viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} role="img" aria-label={title} dir="ltr">
          {S.slab.map((r, i) => { const [a, b, c, d] = norm(r); return <rect key={`s${i}`} className="mm-slab" x={a} y={b} width={c - a} height={d - b} />; })}
          {rooms.map((r) => (
            <g key={r.id} data-room={r.id} className={`mm-room ${r.id === activeRoom ? 'on' : ''}`} onClick={() => onRoom(r.id)}>
              <title>{roomName(r.id, lang)}</title>
              {r.rects.map(([a, b, c, d], i) => <rect key={i} x={a} y={b} width={c - a} height={d - b} />)}
            </g>
          ))}
          {[...S.walls, ...S.cols].map(([n, x1, y1, x2, y2]) => { const [a, b, c, d] = norm([x1, y1, x2, y2]); return <rect key={n} className="mm-wall" x={a} y={b} width={c - a} height={d - b} />; })}
          <g ref={markRef} className="mm-me">
            <path d={cone} className="mm-cone" />
            <circle r="26" />
          </g>
        </svg>
      )}
    </div>
  );
}
