// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { Report } from "./api";
import { SignalTrace } from "./charts";
import { Highlight } from "./pages/LogExplorer";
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

test("the queue narrows by severity, and the sidebar offers no way to hide itself", async () => {
  const row = (id: string, title: string, severity: string) => ({ id, title, severity, dataset: "d", workflow: "open", verification: "verified", services: ["api"], confidence: 0.9, root_category: "dns_failure", created_at: "2026-01-01T00:00:00Z" });
  const rows = [row("a", "Alpha outage", "critical"), row("b", "Beta slowdown", "medium")];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("/investigations/")
    ? new Response(JSON.stringify({ detail: "not needed here" }), { status: 404 })
    : new Response(JSON.stringify(url.endsWith("/analytics") ? { ...analytics, investigations: 2 } : url.endsWith("/investigations") ? rows : []), { status: 200 })));
  mount();
  const queue = await screen.findByRole("region", { name: "Priority queue" });
  expect(queue.querySelectorAll(".queue li")).toHaveLength(2);
  fireEvent.click(screen.getByRole("group", { name: "Open incidents by severity" }).querySelector(".band-medium")!);
  expect(queue.querySelectorAll(".queue li")).toHaveLength(1);
  expect(queue.textContent).toContain("Beta slowdown");
  expect(screen.queryByRole("button", { name: /collapse|expand sidebar/i })).toBeNull();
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
