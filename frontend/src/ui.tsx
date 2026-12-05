import { AlertOctagon, AlertTriangle, CheckCircle2, CircleHelp, Info, ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Verification } from "./api";

export function useLoad<T>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string }>({ path: null });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal })
      .then((data) => setState({ path, data }))
      .catch((e: Error) => e.name !== "AbortError" && setState({ path, error: e.message }));
    return () => controller.abort();
  }, [path, version]);
  const current = state.path === path;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : undefined,
    loading: !!path && !current,
    reload: useCallback(() => setVersion((v) => v + 1), []),
  };
}

export const ToastContext = createContext<(text: string, tone?: "ok" | "error") => void>(() => {});
export const useToast = () => useContext(ToastContext);

export const words = (value: string) => value.replace(/_/g, " ");
export const capital = (value: string) => words(value).replace(/^./, (c) => c.toUpperCase());
export const causeName = (category: string) => capital(category.replace(/^db_/, "database_").replace(/^dns_/, "DNS_"));
export const number =(value: number) => value.toLocaleString("en-US");
export const clock = (stamp: string | null) => (stamp ? stamp.slice(11, 19) : "no time");
export const day = (stamp: string) =>
  new Date(stamp).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

const TONES: Record<string, [string, typeof Info]> = {
  critical: ["bad", AlertOctagon], high: ["bad", AlertTriangle], error: ["bad", AlertTriangle],
  medium: ["warn", AlertTriangle], warning: ["warn", AlertTriangle], low: ["plain", Info],
  info: ["plain", Info], debug: ["plain", Info], verified: ["good", ShieldCheck],
  partially_verified: ["warn", ShieldAlert], unverified: ["bad", ShieldX], rejected: ["bad", ShieldX],
  root_cause_identified: ["plain", CheckCircle2], inconclusive: ["warn", CircleHelp],
};

/** Status is always icon plus text, never colour alone. */
export function Badge({ value, label }: { value: string; label?: string }) {
  const [tone, Icon] = TONES[value] ?? ["plain", Info];
  return (
    <span className={`badge ${tone}`}>
      <Icon size={13} aria-hidden />
      {label ?? capital(value)}
    </span>
  );
}

export const VerificationBadge = ({ value }: { value: Verification }) => <Badge value={value} />;

export function Meter({ score, label }: { score: number; label: string }) {
  const percent = Math.round(score * 100);
  return (
    <span className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={label}>
      <span style={{ width: `${percent}%` }} />
    </span>
  );
}

export const Confidence = ({ score }: { score: number }) => (
  <span className="confidence"><Meter score={score} label="Confidence" />{Math.round(score * 100)}%</span>
);

/** Shown while the engine works: log lines streaming into a scanned window. */
export function Analysing({ label }: { label: string }) {
  return (
    <div className="analysing" role="status">
      <svg viewBox="0 0 220 64" aria-hidden>
        {[62, 88, 44, 96, 70].map((w, i) => <rect key={i} x={12} y={8 + i * 11} width={w * 2} height={5} rx={2.5} style={{ animationDelay: `${i * 140}ms` }} />)}
        <line x1={4} x2={216} y1={4} y2={4} />
      </svg>
      <span>{label}</span>
    </div>
  );
}

export function PageHeader({ title, sub, trail, children }: {
  title: string; sub?: ReactNode; trail?: [string, string][]; children?: ReactNode;
}) {
  useEffect(() => { document.title = `${title} · SENTINEL`; }, [title]);
  return (
    <header className="page-head">
      <div>
        {trail && (
          <nav aria-label="Breadcrumb" className="crumbs">
            {trail.map(([text, to]) => <span key={to}><Link to={to}>{text}</Link><span aria-hidden> / </span></span>)}
          </nav>
        )}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}

export function Panel({ title, note, children, className = "", id }: {
  title?: string; note?: ReactNode; children: ReactNode; className?: string; id?: string;
}) {
  return (
    <section className={`panel ${className}`} id={id}>
      {title && <div className="panel-head"><h2>{title}</h2>{note && <span className="muted">{note}</span>}</div>}
      {children}
    </section>
  );
}

export function Empty({ title, children, art, actions }: { title: string; children?: ReactNode; art?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty">
      {art}
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="skeleton" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} style={{ width: `${92 - ((i * 17) % 40)}%` }} />)}
    </div>
  );
}

export function Problem({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <AlertTriangle size={18} aria-hidden />
      <span>{message}</span>
      {retry && <button className="btn" onClick={retry}>Try again</button>}
    </div>
  );
}
