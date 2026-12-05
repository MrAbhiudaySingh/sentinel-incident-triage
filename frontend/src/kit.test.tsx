// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { CodeBlock, Drawer, Menu, MultiSelect, Segmented, Tabs } from "./kit";

afterEach(cleanup);

test("menu opens on its first item, moves with arrows and gives focus back on Escape", () => {
  const pick = vi.fn();
  render(<Menu label="Actions" items={[{ label: "Open", onSelect: () => {} }, { label: "Delete", onSelect: pick }]} />);
  const trigger = screen.getByRole("button", { name: "Actions" });
  fireEvent.click(trigger);
  expect(document.activeElement?.textContent).toBe("Open");
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement?.textContent).toBe("Delete");
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement?.textContent).toBe("Open");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  expect(pick).toHaveBeenCalledOnce();
});

test("multi-select toggles several values and narrows its options by search", () => {
  function Host() {
    const [value, set] = useState<string[]>([]);
    return <><MultiSelect label="Service" options={[["api", 2], ["db", 1]]} value={value} onChange={set} /><output>{value.join(",")}</output></>;
  }
  render(<Host />);
  fireEvent.click(screen.getByRole("button", { name: /Service/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /api/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /db/ }));
  expect(screen.getByRole("status").textContent).toBe("api,db");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "d" } });
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
});

test("tabs follow the arrow keys and show one panel", () => {
  render(<Tabs label="Detail" tabs={[{ id: "a", label: "Alpha", content: "first" }, { id: "b", label: "Beta", content: "second" }]} />);
  fireEvent.keyDown(screen.getByRole("tab", { name: "Alpha" }), { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Beta" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel").textContent).toBe("second");
});

test("segmented control is a radio group", () => {
  const change = vi.fn();
  render(<Segmented label="Status" options={[["open", "Open"], ["resolved", "Resolved"]]} value="open" onChange={change} />);
  fireEvent.click(screen.getByRole("radio", { name: "Resolved" }));
  expect(change).toHaveBeenCalledWith("resolved");
});

test("drawer is a labelled dialog and code is text, never markup", () => {
  const { container } = render(<Drawer title="Source" onClose={() => {}}><CodeBlock title="a.log" start={7} text={"<img src=x>\nsecond"} /></Drawer>);
  expect(screen.getByRole("dialog", { hidden: true }).getAttribute("aria-label")).toBe("Source");
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("ol")?.getAttribute("start")).toBe("7");
});
