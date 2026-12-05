// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { Report } from "./api";
import { SignalTrace } from "./charts";
import { Highlight } from "./pages/LogExplorer";
import { readTicks } from "./pages/Investigation";
import { headings } from "./pages/Runbooks";
import { Badge } from "./ui";

const analytics = { investigations: 0, active: 0, runbooks: 0, median_duration_ms: 0, severity: {}, outcome: {}, verification: {},
  root_categories: {}, workflow: {}, services: [], activity_by_day: [], records: { total_records: 0, noise_records: 0, signal_records: 0 }, recent_activity: [] };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/analytics") ? analytics : []), { status: 200 })));
  window.scrollTo = () => {};
});
afterEach(cleanup);

const mount = (path = "/") => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

test("empty overview offers a way to start, with no invented numbers", async () => {
  mount();
  expect(await screen.findByText("Start with a sample incident")).toBeTruthy();
  expect(screen.queryByText("Records processed")).toBeNull();
});

test("a hosted demo does not claim that data stays on this machine", async () => {
  const policy = { local_only: true, allow_cloud: false };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith("/analytics") ? { ...analytics, public_demo: true } : url.endsWith("/settings") ? policy : []), { status: 200 })));
  mount();
  expect(await screen.findByText("Uploads are held temporarily")).toBeTruthy();
  expect(screen.queryByText("Data stays on this machine")).toBeNull();
});

test("results missing from the answering server are announced", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/analytics") ? { ...analytics, public_demo: true, workspace_reset: true } : []), { status: 200 })));
  mount();
  expect((await screen.findByRole("alert")).textContent).toContain("Demo storage is temporary");
});

test("Ctrl+K opens the command palette", async () => {
  mount();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const input = screen.getByRole("combobox", { hidden: true });
  fireEvent.change(input, { target: { value: "analytics" } });
  expect(screen.getAllByRole("option", { hidden: true })).toHaveLength(1);
});

test("server errors are shown in plain words", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "Investigation was not found." }), { status: 404 })));
  mount("/incidents/run_missing");
  expect((await screen.findByRole("alert")).textContent).toContain("Investigation was not found.");
});

test("badges carry text, not only colour", () => {
  render(<Badge value="partially_verified" />);
  expect(screen.getByText("Partially verified")).toBeTruthy();
});

test("log highlighting treats the search as literal text", () => {
  const { container } = render(<Highlight text="a (b) <img src=x>" term="(b)" />);
  expect(container.querySelector("mark")?.textContent).toBe("(b)");
  expect(container.querySelector("img")).toBeNull();
});

test("headings inside code fences are ignored", () => {
  expect(headings("# A\n```\n# no\n```\n## B").map((h) => h.title)).toEqual(["A", "B"]);
});

test("unreadable saved ticks do not break an investigation", () => {
  const saved: Record<string, string> = { broken: "{oops", wrong: '{"a":1}', mixed: '["step_1",2,null]' };
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved[key] ?? null });
  expect(["broken", "wrong", "mixed", "absent"].map(readTicks)).toEqual([[], [], ["step_1"], []]);
  vi.unstubAllGlobals();
});

test("timeline events are keyboard operable", () => {
  const open = vi.fn();
  const entry = { timestamp: "2026-01-01T00:00:00.000Z", service: "db", level: "error", title: "boom", role: "initiating", group_id: "g", occurrences: 2, record_ids: ["a:1"] };
  render(<SignalTrace report={{ timeline: [entry] } as unknown as Report} onOpen={open} />);
  fireEvent.keyDown(screen.getByRole("button"), { key: "Enter" });
  expect(open).toHaveBeenCalledWith(entry);
});

test("a runbook is named by its first heading when the document carries no title", async () => {
  const doc = { id: "d", collection_id: "c", collection: "Ops", path: "a.md", content: "# Pool exhaustion\ntext", sha256: "abc", indexed_at: "2026-01-01T00:00:00Z" };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/analytics") ? analytics : url.endsWith("/documents/d") ? doc : url.includes("/documents") ? [{ ...doc, title: "Pool exhaustion", lines: 2 }] : []), { status: 200 })));
  Element.prototype.scrollIntoView = () => {};
  mount("/runbooks/d");
  expect(await screen.findByRole("heading", { level: 2, name: "Pool exhaustion" })).toBeTruthy();
});

test("changing the level while a search is still being typed keeps both", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(url);
    const body = url.endsWith("/analytics") ? analytics : url.includes("/logs?") ? { total: 0, offset: 0, limit: 100, records: [] }
      : url.endsWith("/facets") ? { levels: { error: 1 }, services: {}, categories: {}, histogram: [], groups: [] }
      : url.endsWith("/investigations") ? [{ id: "r1", dataset: "d", title: "t", workflow: "open", severity: "low", services: [], created_at: "2026-01-01T00:00:00Z" }] : [];
    return new Response(JSON.stringify(body), { status: 200 });
  }));
  mount("/logs/r1?level=error");
  const all = await screen.findByRole("radio", { name: "All" });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search log text" }), { target: { value: "pool" } });
  fireEvent.click(all);
  await new Promise((resolve) => setTimeout(resolve, 450));
  const last = asked.filter((u) => u.includes("/logs?")).at(-1)!;
  expect(last).toContain("q=pool");
  expect(last).not.toContain("level=error");
});

test("an inconclusive investigation says so, offers no steps and keeps its headings in order", async () => {
  const report = { incident_id: "inc_1", incident_title: "Unexplained failures", summary: "Not enough evidence.", severity: "low", status: "inconclusive",
    probable_root_cause: null, confidence: { score: 0, level: "none", factors: [] }, affected_services: [], timeline: [], detected_anomalies: [],
    supporting_evidence: [], alternative_hypotheses: [], remediation_checklist: [], citations: [], investigation_limitations: [],
    verification_results: { status: "verified", checks: [{ name: "schema_compliance", passed: true, detail: "ok" }] },
    noise_statistics: { total_records: 1, noise_records: 0, info_records: 0, signal_records: 1, groups: 1 },
    analysis: { provider: "rules", model: null, routing_reason: "rules" } };
  const run = { id: "r1", title: "t", dataset: "d", created_at: "2026-01-01T00:00:00Z", workflow: "open", report, metrics: { duration_ms: 1, model_calls: [] } };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/analytics") ? analytics : url.endsWith("/investigations/r1") ? run : []), { status: 200 })));
  mount("/incidents/r1");
  expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  expect(await screen.findByRole("heading", { level: 2, name: "Result: inconclusive" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 3, name: "Competing explanations" })).toBeTruthy();
  expect(screen.getByText("No remediation steps offered")).toBeTruthy();
});

test("starting an investigation without a log file explains what is missing", async () => {
  mount("/incidents?new=1");
  fireEvent.click(await screen.findByRole("button", { name: "Investigate" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Add at least one log file.");
});

test("a sample that cannot run reports why", async () => {
  const sample = { name: "dns", title: "DNS failure", logs: 1, runbooks: 1 };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => init?.method === "POST"
    ? new Response(JSON.stringify({ detail: "The demonstration is busy. Try again in a few seconds." }), { status: 503 })
    : new Response(JSON.stringify(url.endsWith("/analytics") ? analytics : url.endsWith("/scenarios") ? [sample] : []), { status: 200 })));
  mount("/incidents");
  fireEvent.click(await screen.findByRole("button", { name: /DNS failure/ }));
  expect(await screen.findByText("The demonstration is busy. Try again in a few seconds.")).toBeTruthy();
});

test("a new result still shows when the next server does not have it", async () => {
  const report = { incident_id: "inc_9", incident_title: "Disk full", summary: "No space left.", severity: "low", status: "inconclusive",
    probable_root_cause: null, confidence: { score: 0, level: "none", factors: [] }, affected_services: [], timeline: [], detected_anomalies: [],
    supporting_evidence: [], alternative_hypotheses: [], remediation_checklist: [], citations: [], investigation_limitations: [],
    verification_results: { status: "verified", checks: [] },
    noise_statistics: { total_records: 1, noise_records: 0, info_records: 0, signal_records: 1, groups: 1 },
    analysis: { provider: "rules", model: null, routing_reason: "rules" } };
  const investigation = { id: "r9", title: "t", dataset: "d", created_at: "2026-01-01T00:00:00Z", workflow: "open", report, metrics: { duration_ms: 1, model_calls: [] } };
  const sample = { name: "disk", title: "Disk sample", logs: 1, runbooks: 1 };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => init?.method === "POST" ? reply({ id: "r9", investigation }, 201)
    : url.endsWith("/investigations/r9") ? reply({ detail: "Investigation was not found." }, 404)
    : reply(url.endsWith("/analytics") ? analytics : url.endsWith("/scenarios") ? [sample] : [])));
  mount("/incidents");
  fireEvent.click(await screen.findByRole("button", { name: /Disk sample/ }));
  expect(await screen.findByRole("heading", { level: 1, name: "Disk full" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("copy returned when the analysis ran");
  expect((screen.getByRole("button", { name: "Re-verify" }) as HTMLButtonElement).disabled).toBe(true);
});
