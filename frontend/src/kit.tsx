/** SENTINEL's interactive components, written for this app. The patterns they follow are listed in DESIGN.md. */
import { ChevronDown, Copy, X } from "lucide-react";
import { CSSProperties, KeyboardEvent, ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useToast } from "./ui";

/** Open state for a floating layer that closes on a press outside it. */
function useFloating() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const dismiss = () => { setOpen(false); trigger.current?.focus(); };
  return { open, setOpen, root, trigger, dismiss };
}

export interface MenuItem { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean }

export function Menu({ label, items, children, className = "btn icon", header }: {
  label: string; items: MenuItem[]; children?: ReactNode; className?: string; header?: ReactNode;
}) {
  const { open, setOpen, root, trigger, dismiss } = useFloating();
  const list = useRef<HTMLDivElement>(null);
  const entries = () => [...(list.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
  useEffect(() => { if (open) entries()[0]?.focus(); }, [open]);
  const key = (e: KeyboardEvent) => {
    const all = entries(), at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (next !== undefined) { e.preventDefault(); all[(next + all.length) % all.length]?.focus(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dismiss(); }
    else if (e.key === "Tab") setOpen(false);
  };
  return (
    <div className="menu" ref={root}>
      <button type="button" ref={trigger} className={className} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label}
              onClick={() => setOpen(!open)}>{children}</button>
      {open && (
        <div className="popover" ref={list} onKeyDown={key}>
          {header}
          <div role="menu" aria-label={label}>
            {items.map((item) => (
              <button type="button" role="menuitem" tabIndex={-1} key={item.label} disabled={item.disabled} className={item.danger ? "danger" : ""}
                      onClick={() => { dismiss(); item.onSelect(); }}>{item.icon}{item.label}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function MultiSelect({ label, options, value, onChange, format = (v) => v }: {
  label: string; options: [string, number][]; value: string[]; onChange: (next: string[]) => void; format?: (v: string) => string;
}) {
  const { open, setOpen, root, trigger, dismiss } = useFloating();
  const [query, setQuery] = useState("");
  const shown = options.filter(([name]) => format(name).toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="menu" ref={root} onKeyDown={(e) => e.key === "Escape" && open && (e.preventDefault(), dismiss())}>
      <button type="button" ref={trigger} className={`btn ${value.length ? "selected" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}{value.length > 0 && <span className="count">{value.length}</span>}<ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="popover start" role="group" aria-label={label}>
          <input type="search" autoFocus aria-label={`Search ${label.toLowerCase()}`} placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="options">
            {shown.map(([name, n]) => (
              <label key={name}>
                <input type="checkbox" checked={value.includes(name)}
                       onChange={(e) => onChange(e.target.checked ? [...value, name] : value.filter((v) => v !== name))} />
                <span>{format(name)}</span><span className="muted">{n}</span>
              </label>
            ))}
            {!shown.length && <p className="muted">No matches</p>}
          </div>
          <button type="button" className="link-btn" disabled={!value.length} onClick={() => onChange([])}>Clear selection</button>
        </div>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ label, options, value, onChange, disabled }: {
  label: string; options: [T, ReactNode][]; value: T; onChange: (next: T) => void; disabled?: boolean;
}) {
  const name = useId();
  const index = options.findIndex(([v]) => v === value);
  return (
    <div className="segmented" role="radiogroup" aria-label={label} style={{ "--n": options.length, "--i": Math.max(index, 0) } as CSSProperties}>
      {index >= 0 && <i aria-hidden />}
      {options.map(([v, text]) => (
        <label key={v}><input type="radio" name={name} checked={v === value} disabled={disabled} onChange={() => onChange(v)} /><span>{text}</span></label>
      ))}
    </div>
  );
}

export function Tabs({ label, tabs }: { label: string; tabs: { id: string; label: string; count?: number; content: ReactNode }[] }) {
  const [active, setActive] = useState(tabs[0].id);
  const current = tabs.find((t) => t.id === active) ?? tabs[0];
  const base = useId();
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(current);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const index = (next + tabs.length) % tabs.length;
    setActive(tabs[index].id);
    (e.currentTarget.children[index] as HTMLElement).focus();
  };
  return (
    <div className="tabs">
      <div role="tablist" aria-label={label} onKeyDown={key}>
        {tabs.map((t) => (
          <button type="button" role="tab" key={t.id} id={`${base}-${t.id}`} aria-selected={t === current} aria-controls={`${base}-panel`}
                  tabIndex={t === current ? 0 : -1} onClick={() => setActive(t.id)}>
            {t.label}{t.count !== undefined && <span className="count" aria-hidden>{t.count}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${current.id}`} className="tab-panel" key={current.id}>{current.content}</div>
    </div>
  );
}

/** A native modal dialog: the platform traps focus; we hand it back afterwards. */
function Modal({ title, onClose, className, children }: { title: string; onClose: () => void; className: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const d = dialog.current!;
    if (d.showModal) d.showModal(); else d.setAttribute("open", "");
    return () => { d.close?.(); before?.focus?.(); };
  }, []);
  return (
    <dialog ref={dialog} className={className} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}
            onClick={(e) => e.target === dialog.current && onClose()}>{children}</dialog>
  );
}

export function Drawer({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} className="drawer">
      <div className="drawer-body">
        <header><h2>{title}</h2><button type="button" className="btn icon" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
        <div className="drawer-scroll">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </Modal>
  );
}

export function Confirm({ title, children, action, onConfirm, onClose }: {
  title: string; children: ReactNode; action: string; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose} className="confirm">
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
        <div className="actions">
          <button type="button" className="btn" autoFocus onClick={onClose}>Keep</button>
          <button type="button" className="btn danger" onClick={onConfirm}>{action}</button>
        </div>
      </div>
    </Modal>
  );
}

/** Copy to the clipboard and say whether it worked. */
export function useCopy() {
  const toast = useToast();
  return (text: string, message: string) =>
    navigator.clipboard.writeText(text).then(() => toast(message, "ok"), () => toast("Copy was blocked by the browser.", "error"));
}

export function CopyButton({ text, label = "Copy", message = "Copied", disabled }: { text: string; label?: string; message?: string; disabled?: boolean }) {
  const copy = useCopy();
  return (
    <button type="button" className="copy" aria-label={label} title={label} disabled={disabled}
            onClick={() => copy(text, message)}>
      <Copy size={14} aria-hidden />
    </button>
  );
}

/** Evidence shown verbatim: source name, real line numbers, plain text only. */
export function CodeBlock({ title, to, text, start, meta, copy = true, copyLabel, copyMessage, render = (line) => line }: {
  title?: string; to?: string; text: string; start?: number; meta?: ReactNode; copy?: boolean;
  copyLabel?: string; copyMessage?: string; render?: (line: string) => ReactNode;
}) {
  return (
    <figure className={`code ${start === undefined ? "plain" : ""}`}>
      {(title || meta) && (
        <figcaption>
          {title && (to ? <Link to={to}>{title}</Link> : <span>{title}</span>)}
          {meta && <span className="muted">{meta}</span>}
        </figcaption>
      )}
      <ol start={start} style={{ counterReset: `line ${(start ?? 1) - 1}` }}>
        {text.split("\n").map((line, i) => <li key={i}><code>{render(line) || " "}</code></li>)}
      </ol>
      <CopyButton text={text} disabled={!copy} label={copyLabel} message={copyMessage} />
    </figure>
  );
}
