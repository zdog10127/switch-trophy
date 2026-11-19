/**
 * Profile charts in plain SVG (no chart library). Every chart is one series in one validated colour
 * (--series-1, checked with the dataviz validator against both surfaces), so no legend: the title says
 * what is plotted. Each has a hover tooltip and a table view.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { POINTS, type ProfileExport } from '@trofeus/shared';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nf = new Intl.NumberFormat('pt-BR');

// ---------- data ----------

export function monthlySelos(p: ProfileExport, months = 12) {
  const dates = p.games.flatMap((g) => g.selos.map((s) => s.unlockedAt).filter((d): d is string => !!d));
  const end = dates.length
    ? new Date(Math.max(...dates.map((d) => Date.parse(d)), Date.parse(p.exportedAt)))
    : new Date(p.exportedAt);
  const buckets: { key: string; label: string; year: number; count: number }[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(end.getFullYear(), end.getMonth() - i, 1);
    buckets.push({
      key: `${d.getFullYear()}-${d.getMonth()}`,
      label: MONTHS[d.getMonth()]!,
      year: d.getFullYear(),
      count: 0,
    });
  }
  const idx = new Map(buckets.map((b, i) => [b.key, i]));
  for (const d of dates) {
    const t = new Date(d);
    const i = idx.get(`${t.getFullYear()}-${t.getMonth()}`);
    if (i !== undefined) buckets[i]!.count++;
  }
  return buckets;
}

export function cumulativePoints(p: ProfileExport) {
  const events: { t: number; pts: number }[] = [];
  for (const g of p.games) {
    for (const s of g.selos)
      if (s.unlockedAt) events.push({ t: Date.parse(s.unlockedAt), pts: POINTS[s.rarity] });
    if (g.crownAt) events.push({ t: Date.parse(g.crownAt), pts: POINTS.coroa });
  }
  events.sort((a, b) => a.t - b.t);
  // one point per day
  const days = new Map<string, { t: number; total: number }>();
  let total = 0;
  for (const e of events) {
    total += e.pts;
    const d = new Date(e.t);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    days.set(key, { t: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), total });
  }
  return [...days.values()];
}

export function gameProgress(p: ProfileExport) {
  return p.games
    .map((g) => {
      const got = g.selos.filter((s) => s.unlockedAt).length;
      return {
        id: g.id,
        title: g.title,
        got,
        total: g.selos.length,
        pct: g.selos.length ? got / g.selos.length : 0,
        crown: !!g.crownAt,
      };
    })
    .filter((g) => g.got > 0)
    .sort((a, b) => b.pct - a.pct || b.got - a.got);
}

// ---------- shared pieces ----------

function niceMax(v: number) {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

function ChartCard({
  title,
  subtitle,
  children,
  table,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  table: ReactNode;
}) {
  return (
    <section className="chart-card">
      <header>
        <h3>{title}</h3>
        {subtitle && <p>{subtitle}</p>}
      </header>
      {children}
      <details className="chart-table">
        <summary>Ver como tabela</summary>
        {table}
      </details>
    </section>
  );
}

function Tooltip({ x, y, children }: { x: string; y: number; children: ReactNode }) {
  return (
    <div className="viz-tip" style={{ left: x, top: y }} role="presentation">
      {children}
    </div>
  );
}

/** Column with a 4px rounded data end, square at the baseline. */
function column(x: number, y: number, w: number, h: number) {
  if (h <= 0) return '';
  const r = Math.min(4, h, w / 2);
  return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`;
}

// ---------- charts ----------

export function MonthlyChart({ profile }: { profile: ProfileExport }) {
  const data = useMemo(() => monthlySelos(profile), [profile]);
  const [hover, setHover] = useState<number | null>(null);
  const W = 560, H = 200, L = 28, B = 24, T = 14; // prettier-ignore
  const max = niceMax(Math.max(1, ...data.map((d) => d.count)));
  const band = (W - L) / data.length;
  const bw = Math.min(24, band * 0.6);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const best = data.reduce((a, d, i) => (d.count > (data[a]?.count ?? 0) ? i : a), 0);
  return (
    <ChartCard
      title="Selos por mês"
      subtitle="Últimos 12 meses"
      table={
        <table>
          <thead>
            <tr>
              <th>Mês</th>
              <th>Selos</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <td>
                  {d.label}/{d.year}
                </td>
                <td>{d.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      <div className="viz" onMouseLeave={() => setHover(null)}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Selos por mês nos últimos 12 meses; máximo de ${data[best]?.count ?? 0} em ${data[best]?.label}`}
        >
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <line x1={L} x2={W} y1={y(v)} y2={y(v)} className="grid" />
              <text x={L - 6} y={y(v) + 4} className="tick" textAnchor="end">
                {nf.format(v)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = L + band * i + band / 2;
            return (
              <g key={d.key}>
                <path
                  d={column(cx - bw / 2, y(d.count), bw, H - B - y(d.count))}
                  className={`mark${hover === i ? ' on' : ''}`}
                />
                {i === best && d.count > 0 && (
                  <text x={cx} y={y(d.count) - 5} className="value" textAnchor="middle">
                    {d.count}
                  </text>
                )}
                <text x={cx} y={H - 6} className="tick" textAnchor="middle">
                  {d.label}
                </text>
                <rect
                  x={L + band * i}
                  y={T}
                  width={band}
                  height={H - T - B}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                />
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <Tooltip x={`${((L + band * hover + band / 2) / W) * 100}%`} y={8}>
            <strong>{data[hover]!.count} selos</strong>
            <span>
              {data[hover]!.label}/{data[hover]!.year}
            </span>
          </Tooltip>
        )}
      </div>
    </ChartCard>
  );
}

export function PointsChart({ profile }: { profile: ProfileExport }) {
  const data = useMemo(() => cumulativePoints(profile), [profile]);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const W = 560, H = 200, L = 40, B = 24, T = 14, R = 14; // prettier-ignore
  if (data.length === 0) {
    return (
      <ChartCard title="Pontos ao longo do tempo" table={<p>Sem pontos ainda.</p>}>
        <p className="empty">Nenhum selo ainda. Os pontos aparecem aqui conforme você cola selos.</p>
      </ChartCard>
    );
  }
  const t0 = data[0]!.t;
  const t1 = Math.max(data[data.length - 1]!.t, t0 + 86_400_000);
  const max = niceMax(data[data.length - 1]!.total);
  const x = (t: number) => L + ((W - L - R) * (t - t0)) / (t1 - t0);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  // step line: points jump on the day they were earned
  let d = `M${x(t0)} ${y(data[0]!.total)}`;
  data.forEach((p, i) => {
    if (i > 0) d += `H${x(p.t)}V${y(p.total)}`;
  });
  const area = `${d}V${y(0)}H${x(t0)}Z`;
  const last = data[data.length - 1]!;
  const fmtDate = (t: number) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
  const onMove = (e: React.MouseEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    data.forEach((p, i) => {
      if (Math.abs(x(p.t) - vx) < Math.abs(x(data[best]!.t) - vx)) best = i;
    });
    setHover(best);
  };
  return (
    <ChartCard
      title="Pontos ao longo do tempo"
      subtitle={`${nf.format(last.total)} pontos no total`}
      table={
        <table>
          <thead>
            <tr>
              <th>Dia</th>
              <th>Pontos acumulados</th>
            </tr>
          </thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.t}>
                <td>{fmtDate(p.t)}</td>
                <td>{nf.format(p.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      <div className="viz" onMouseLeave={() => setHover(null)}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Pontos acumulados: ${last.total}`}
          onMouseMove={onMove}
        >
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
              <text x={L - 6} y={y(v) + 4} className="tick" textAnchor="end">
                {nf.format(v)}
              </text>
            </g>
          ))}
          <text x={L} y={H - 6} className="tick">
            {fmtDate(t0)}
          </text>
          <text x={W - R} y={H - 6} className="tick" textAnchor="end">
            {fmtDate(t1)}
          </text>
          <path d={area} className="area" />
          <path d={d} className="line" />
          {hover !== null && (
            <line x1={x(data[hover]!.t)} x2={x(data[hover]!.t)} y1={T} y2={H - B} className="crosshair" />
          )}
          <circle cx={x(last.t)} cy={y(last.total)} r={4.5} className="dot" />
          {hover !== null && (
            <circle cx={x(data[hover]!.t)} cy={y(data[hover]!.total)} r={4.5} className="dot" />
          )}
        </svg>
        {hover !== null && (
          <Tooltip x={`${(x(data[hover]!.t) / W) * 100}%`} y={8}>
            <strong>{nf.format(data[hover]!.total)} pts</strong>
            <span>{fmtDate(data[hover]!.t)}</span>
          </Tooltip>
        )}
      </div>
    </ChartCard>
  );
}

export function ProgressChart({ profile, onOpen }: { profile: ProfileExport; onOpen: (id: string) => void }) {
  const data = useMemo(() => gameProgress(profile), [profile]);
  return (
    <ChartCard
      title="Progresso por jogo"
      subtitle="Selos colados em cada álbum"
      table={
        <table>
          <thead>
            <tr>
              <th>Jogo</th>
              <th>Selos</th>
              <th>%</th>
            </tr>
          </thead>
          <tbody>
            {data.map((g) => (
              <tr key={g.id}>
                <td>{g.title}</td>
                <td>
                  {g.got}/{g.total}
                </td>
                <td>{Math.round(g.pct * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      {data.length === 0 ? (
        <p className="empty">Nenhum álbum começado.</p>
      ) : (
        <ul className="hbars">
          {data.map((g) => (
            <li key={g.id}>
              <button type="button" onClick={() => onOpen(g.id)} title={`${g.got} de ${g.total} selos`}>
                <span className="hb-label">{g.title}</span>
                <span className="hb-track">
                  <span className="hb-fill" style={{ width: `${Math.max(2, g.pct * 100)}%` }} />
                </span>
                <span className="hb-value">
                  {g.got}/{g.total}
                  {g.crown ? ' · coroa' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}
