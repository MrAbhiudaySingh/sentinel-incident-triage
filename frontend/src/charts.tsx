import { useState } from "react";
import type { Facets, Report, TimelineEntry } from "./api";
import { capital, clock, number } from "./ui";

const toneOf = (level: string) => (level === "critical" || level === "error" ? "bad" : level === "warning" ? "warn" : "plain");

/** Swimlane per service on a shared time axis. The initiating failure is ringed and linked to its symptoms. */
export function SignalTrace({ report, onOpen, compact }: { report: Report; onOpen: (entry: TimelineEntry) => void; compact?: boolean }) {
  const [active, setActive] = useState<TimelineEntry | null>(null);
  const events = report.timeline.filter((e) => e.timestamp);
  if (!events.length) return <p className="muted">No timestamped events to plot.</p>;
  const times = events.map((e) => Date.parse(e.timestamp!));
  const start = Math.min(...times);
  const span = Math.max(Math.max(...times) - start, 1000);
  const lanes = [...new Set(events.map((e) => e.service))];
  // on phones the lane name sits above its line so the whole window stays visible
  const narrow = window.matchMedia?.("(max-width: 760px)").matches ?? false;
  const width = narrow ? 340 : compact ? 540 : 920, left = narrow ? 0 : compact ? 118 : 150, lane = narrow ? 52 : 46, top = 8;
  const height = top + lanes.length * lane + 26;
  const mid = narrow ? 34 : lane / 2;
  const x = (e: TimelineEntry) => left + 14 + ((Date.parse(e.timestamp!) - start) / span) * (width - left - 36);
  const y = (e: TimelineEntry) => top + lanes.indexOf(e.service) * lane + mid;
  const origin = events.find((e) => e.role === "initiating");
  const firstSymptoms = lanes
    .map((name) => events.find((e) => e.service === name && e.role === "symptom" && name !== origin?.service))
    .filter((e): e is TimelineEntry => !!e);

  return (
    <div className="trace">
      <div className="trace-scroll">
        <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`Incident timeline across ${lanes.length} services`}>
          {lanes.map((name, i) => (
            <g key={name}>
              <text x={0} y={top + i * lane + (narrow ? 12 : mid + 4)} className="lane-name">
                {!narrow && name.length > (compact ? 16 : 20) ? `${name.slice(0, compact ? 15 : 19)}…` : name}
              </text>
              <line x1={left} x2={width} y1={top + i * lane + mid} y2={top + i * lane + mid} className="lane" />
            </g>
          ))}
          {origin && firstSymptoms.map((e) => {
            const mid = (x(origin) + x(e)) / 2;
            return <path key={e.group_id} className="link" d={`M${x(origin)} ${y(origin)} C${mid} ${y(origin)} ${mid} ${y(e)} ${x(e)} ${y(e)}`} />;
          })}
          {events.map((e) => (
            <g key={e.group_id} className={`mark ${toneOf(e.level)} ${e.role}`} role="button" tabIndex={0}
               aria-label={`${e.role} event, ${e.service}, ${clock(e.timestamp)}, ${e.title}, ${e.occurrences} occurrences. Open in logs.`}
               onClick={() => onOpen(e)}
               onKeyDown={(k) => (k.key === "Enter" || k.key === " ") && (k.preventDefault(), onOpen(e))}
               onMouseEnter={() => setActive(e)} onFocus={() => setActive(e)}>
              <circle cx={x(e)} cy={y(e)} r={13} className="hit" />
              {e.role === "initiating" && <circle cx={x(e)} cy={y(e)} r={12} className="ring" />}
              {toneOf(e.level) === "plain"
                ? <rect x={x(e) - 4} y={y(e) - 4} width={8} height={8} transform={`rotate(45 ${x(e)} ${y(e)})`} className="dot" />
                : <circle cx={x(e)} cy={y(e)} r={Math.min(4 + Math.sqrt(e.occurrences) / 1.6, 9)} className="dot" />}
            </g>
          ))}
          <text x={left + 8} y={height - 6} className="axis">{clock(new Date(start).toISOString())} UTC</text>
          <text x={width} y={height - 6} textAnchor="end" className="axis">{clock(new Date(start + span).toISOString())}</text>
        </svg>
      </div>
      <div className="trace-key">
        <span><i className="key ring-key" />Initiating</span>
        <span><i className="key bad" />Error</span>
        <span><i className="key warn" />Warning</span>
        <span><i className="key diamond" />Change event</span>
      </div>
      <p className="trace-detail" aria-live="polite">
        {active
          ? <><b>{active.service}</b> at {clock(active.timestamp)} ({capital(active.role)}, {active.occurrences}×): {active.title}</>
          : "Hover or focus an event for detail. Select it to open the original log line."}
      </p>
    </div>
  );
}

export function ServiceMap({ report }: { report: Report }) {
  const services = report.affected_services;
  if (!services.length) return <p className="muted">No services logged failures.</p>;
  // depth = hops from a service that depends on nothing that failed
  const depth = new Map<string, number>(services.map((s) => [s.name, 0]));
  const origin = services.find((s) => s.impact === "origin")?.name;
  for (let pass = 0; pass < services.length; pass++)
    for (const s of services)
      for (const target of s.depends_on)
        if (depth.has(target) && s.name !== origin && depth.get(s.name)! <= depth.get(target)! && depth.get(target)! < services.length - 1)
          depth.set(s.name, depth.get(target)! + 1);
  // top to bottom: the origin sits in the first row and callers hang below it
  const rows = [...new Set(depth.values())].sort((a, b) => a - b).map((d) => services.filter((s) => depth.get(s.name) === d));
  const w = 162, h = 82, width = Math.max(2, ...rows.map((g) => g.length)) * w, height = rows.length * h - 28;
  const at = new Map<string, [number, number]>();
  rows.forEach((group, i) => group.forEach((s, j) => at.set(s.name, [j * w + (width - group.length * w) / 2 + 6, i * h + 3])));
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: width * 1.15, margin: "0 auto" }} className="service-map" role="img"
           aria-label={services.map((s) => `${s.name}: ${s.impact}${s.depends_on.length ? `, references ${s.depends_on.join(", ")}` : ""}`).join(". ")}>
        <defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" className="arrow" /></marker></defs>
        {services.flatMap((s) => s.depends_on.filter((t) => at.has(t)).map((t) => {
          const [ax, ay] = at.get(s.name)!, [bx, by] = at.get(t)!;
          const up = ay > by;
          return <line key={`${s.name}-${t}`} x1={ax + 75} y1={up ? ay : ay + 48} x2={bx + 75} y2={up ? by + 48 : by} className="edge" markerEnd="url(#arrow)" />;
        }))}
        {services.map((s) => {
          const [px, py] = at.get(s.name)!;
          return (
            <g key={s.name} className={`node ${s.impact}`}>
              <rect x={px} y={py} width={150} height={48} rx={9} />
              <text x={px + 12} y={py + 20}>{s.name.length > 19 ? `${s.name.slice(0, 18)}…` : s.name}</text>
              <text x={px + 12} y={py + 37} className="axis">{capital(s.impact)}, {s.error_events} errors</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function Bars({ rows, tone, verbatim }: { rows: [string, number][]; tone?: (label: string) => string; verbatim?: boolean }) {
  const peak = Math.max(...rows.map((r) => r[1]), 1);
  return (
    <ul className="bars">
      {rows.map(([label, value]) => (
        <li key={label} title={`${label}: ${value}`}>
          <span>{verbatim ? label : capital(label)}</span>
          <span className="bar-track"><span className={`bar ${tone?.(label) ?? "accent"}`} style={{ width: `${(value / peak) * 100}%` }} /></span>
          <span className="num">{number(value)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Counts per day: one series, so the panel title names it and each column reads out on hover or focus. */
export function Columns({ rows, unit, caption }: { rows: [string, number][]; unit: string; caption?: string }) {
  const [active, setActive] = useState<number | null>(null);
  if (!rows.length) return <p className="muted">Nothing recorded yet.</p>;
  const peak = Math.max(...rows.map((r) => r[1]), 1);
  const top = peak + (peak % 2); // an even top keeps the middle gridline a whole number
  const shown = active === null ? null : rows[active];
  return (
    <div className="columns">
      <div className="y" aria-hidden><span>{top}</span><span>{top / 2}</span><span>0</span></div>
      <div className="plot">
        {rows.map(([label, value], i) => (
          <button key={i} aria-label={`${label}: ${value} ${unit}`} title={`${label}: ${value} ${unit}`}
                  onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)}>
            <i style={{ height: `${(value / top) * 100}%` }} />
          </button>
        ))}
      </div>
      <div className="x" aria-hidden><span>{rows[0][0]}</span>{rows.length > 1 && <span>{rows[rows.length - 1][0]}</span>}</div>
      <p className="readout muted" aria-live="polite">{shown ? `${shown[0]}: ${number(shown[1])} ${unit}` : caption ?? `${unit} per day`}</p>
      <details className="as-table">
        <summary>View as table</summary>
        <table><tbody>{rows.map(([label, value], i) => <tr key={i}><th scope="row">{label}</th><td>{number(value)} {unit}</td></tr>)}</tbody></table>
      </details>
    </div>
  );
}

/** Parts of one whole, each labelled with its count and share. */
export function Composition({ parts }: { parts: [string, number, "accent" | "neutral" | "other" | "bad" | "warn" | "good"][] }) {
  const total = parts.reduce((n, p) => n + p[1], 0) || 1;
  return (
    <div>
      <div className="stacked" aria-hidden>{parts.map(([label, value, fill]) => value > 0 && <i key={label} className={`fill-${fill}`} style={{ flexGrow: value }} />)}</div>
      <ul className="legend">
        {parts.map(([label, value, fill]) => (
          <li key={label}><i className={`key fill-${fill}`} />{label}<span>{number(value)} ({Math.round((value / total) * 100)}%)</span></li>
        ))}
      </ul>
    </div>
  );
}

export function Histogram({ data, onPick }: { data: Facets["histogram"]; onPick?: (minute: string) => void }) {
  const [active, setActive] = useState<number | null>(null);
  if (!data.length) return <p className="muted">No timestamped records.</p>;
  // merge minutes so at most 90 columns are drawn
  const size = Math.ceil(data.length / 90);
  const bins = Array.from({ length: Math.ceil(data.length / size) }, (_, i) => {
    const part = data.slice(i * size, (i + 1) * size);
    return {
      minute: part[0].minute,
      total: part.reduce((n, d) => n + d.total, 0),
      errors: part.reduce((n, d) => n + d.errors, 0),
      warnings: part.reduce((n, d) => n + d.warnings, 0),
    };
  });
  const peak = Math.max(...bins.map((b) => b.total), 1);
  const pct = (n: number) => `${(n / peak) * 100}%`;
  const shown = active === null ? null : bins[active];
  return (
    <div>
      <div className="histogram">
        {bins.map((b, i) => (
          <button key={b.minute} onClick={() => onPick?.(b.minute)} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)}
                  aria-label={`${b.minute.slice(11)}: ${b.total} records, ${b.errors} errors, ${b.warnings} warnings`}>
            <span className="seg other" style={{ height: pct(b.total - b.errors - b.warnings) }} />
            <span className="seg warn" style={{ height: pct(b.warnings) }} />
            <span className="seg bad" style={{ height: pct(b.errors) }} />
          </button>
        ))}
      </div>
      <div className="trace-key">
        <span><i className="key bad" />Errors</span><span><i className="key warn" />Warnings</span><span><i className="key other" />Other</span>
        <span className="spacer" aria-live="polite">
          {shown ? `${shown.minute.slice(11)} UTC: ${shown.errors} errors, ${shown.warnings} warnings, ${shown.total} total`
                 : `${bins[0].minute.slice(11)} to ${bins.at(-1)!.minute.slice(11)} UTC`}
        </span>
      </div>
    </div>
  );
}
