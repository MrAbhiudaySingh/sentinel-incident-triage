import { ArrowDown, ArrowUp } from "lucide-react";
import { ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Summary, Workflow } from "./api";
import { Badge, causeName, Confidence, day, VerificationBadge } from "./ui";

export const SEVERITIES = ["critical", "high", "medium", "low"];
export const WORKFLOWS: readonly Workflow[] = ["open", "investigating", "mitigated", "resolved"];
/** Still needs someone: mirrors the server's ACTIVE_WORKFLOWS. */
export const isOpen = (r: Summary) => r.workflow === "open" || r.workflow === "investigating";
export const severityTone = (s: string) => (s === "critical" || s === "high" ? "bad" : s === "medium" ? "warn" : "neutral");

export type SortKey = "severity" | "title" | "confidence" | "verification" | "workflow" | "created_at";
export type Direction = "ascending" | "descending";

const RANK: Record<string, number> = {
  critical: 4, high: 3, medium: 2, low: 1,
  verified: 3, partially_verified: 2, unverified: 1,
  open: 4, investigating: 3, mitigated: 2, resolved: 1,
};
const COLUMNS: [SortKey, string][] = [
  ["severity", "Severity"], ["title", "Incident"], ["confidence", "Confidence"],
  ["verification", "Verification"], ["workflow", "Status"], ["created_at", "Opened"],
];

function compare(a: Summary, b: Summary, key: SortKey) {
  if (key === "confidence") return a.confidence - b.confidence;
  if (key === "title" || key === "created_at") return a[key].localeCompare(b[key]);
  return RANK[a[key]] - RANK[b[key]];
}

/** Ties always fall back to newest first, so the default order reads as a priority queue. */
export function sortIncidents(rows: Summary[], key: SortKey, direction: Direction) {
  const sign = direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => sign * compare(a, b, key) || b.created_at.localeCompare(a.created_at));
}

export function IncidentTable({ rows, actions }: { rows: Summary[]; actions?: (row: Summary) => ReactNode }) {
  const [[key, direction], setSort] = useState<[SortKey, Direction]>(["severity", "descending"]);
  const navigate = useNavigate();
  const sortBy = (next: SortKey) =>
    setSort([next, next === key ? (direction === "ascending" ? "descending" : "ascending") : next === "title" ? "ascending" : "descending"]);
  const heading = ([column, label]: [SortKey, string]) => (
    <th key={column} aria-sort={column === key ? direction : undefined}>
      <button onClick={() => sortBy(column)}>
        {label}{column === key && (direction === "ascending" ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
      </button>
    </th>
  );
  return (
    <>
      <label className="inline sort-select">Sort by
        <select value={key} onChange={(e) => sortBy(e.target.value as SortKey)}>
          {COLUMNS.map(([column, label]) => <option key={column} value={column}>{label}</option>)}
        </select>
      </label>
      <table className="data">
        <thead>
          <tr>{heading(COLUMNS[0])}{heading(COLUMNS[1])}<th>Probable cause</th>{COLUMNS.slice(2).map(heading)}{actions && <th><span className="sr-only">Actions</span></th>}</tr>
        </thead>
        <tbody>
          {sortIncidents(rows, key, direction).map((r) => (
            <tr key={r.id} onClick={(e) => !(e.target as Element).closest("a, button, .menu") && navigate(`/incidents/${r.id}`)}>
              <td><Badge value={r.severity} /></td>
              <td className="title">
                <Link to={`/incidents/${r.id}`}>{r.title}</Link>
                <span className="muted">{r.dataset}</span>
                <span className="tags">{r.services.slice(0, 3).map((s) => <span key={s}>{s}</span>)}</span>
              </td>
              <td className="cause-cell">{r.root_category ? causeName(r.root_category) : <span className="muted">Undetermined</span>}</td>
              <td>{r.root_category && <Confidence score={r.confidence} />}</td>
              <td><VerificationBadge value={r.verification} /></td>
              <td className="capital">{r.workflow}</td>
              <td className="muted nowrap">{day(r.created_at)}</td>
              {actions && <td className="row-actions">{actions(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
