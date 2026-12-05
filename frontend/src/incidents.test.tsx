// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test } from "vitest";
import type { Summary } from "./api";
import { IncidentTable, sortIncidents } from "./incidents";

afterEach(cleanup);

const row = (id: string, more: Partial<Summary>): Summary => ({
  id, title: id, dataset: "set", created_at: "2026-01-01T00:00:00Z", workflow: "open", severity: "low", outcome: "inconclusive",
  verification: "verified", services: [], confidence: 0, root_category: null, duration_ms: 1, ...more,
});
const rows = [
  row("old-high", { severity: "high", confidence: 0.4 }),
  row("critical", { severity: "critical", confidence: 0.9, root_category: "disk_full" }),
  row("new-high", { severity: "high", confidence: 0.7, created_at: "2026-02-01T00:00:00Z" }),
];
const ids = (list: Summary[]) => list.map((r) => r.id);

test("priority order is severity first, then newest", () => {
  expect(ids(sortIncidents(rows, "severity", "descending"))).toEqual(["critical", "new-high", "old-high"]);
});

test("any column can be sorted both ways without mutating the input", () => {
  expect(ids(sortIncidents(rows, "confidence", "ascending"))).toEqual(["old-high", "new-high", "critical"]);
  expect(ids(sortIncidents(rows, "title", "ascending"))).toEqual(["critical", "new-high", "old-high"]);
  expect(ids(rows)).toEqual(["old-high", "critical", "new-high"]);
});

test("headers sort the table and an undetermined cause shows no confidence figure", () => {
  const { container } = render(<MemoryRouter><IncidentTable rows={rows} /></MemoryRouter>);
  const titles = () => [...container.querySelectorAll("tbody .title a")].map((a) => a.textContent);
  expect(titles()).toEqual(["critical", "new-high", "old-high"]);
  fireEvent.click(screen.getByRole("button", { name: "Incident" }));
  fireEvent.click(screen.getByRole("button", { name: "Incident" }));
  expect(titles()).toEqual(["old-high", "new-high", "critical"]);
  expect(screen.getAllByText("Undetermined")).toHaveLength(2);
  expect(screen.queryByText("40%")).toBeNull();
});
