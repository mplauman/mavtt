import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { ToolDock } from "./tool-dock";

test("undo is dimmed but still there when there's nothing to undo", () => {
  const onUndo = vi.fn();
  const { rerender } = render(<ToolDock active="move" onChoose={() => {}} onUndo={onUndo} />);
  const undo = screen.getByRole("button", { name: "Undo" });
  expect(undo).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(undo);
  expect(onUndo).not.toHaveBeenCalled();

  rerender(<ToolDock active="move" onChoose={() => {}} canUndo onUndo={onUndo} />);
  expect(undo).toHaveAttribute("aria-disabled", "false");
  fireEvent.click(undo);
  expect(onUndo).toHaveBeenCalledTimes(1);
});

test("hovering undo shows redo beside it", async () => {
  const onRedo = vi.fn();
  const { rerender } = render(<ToolDock active="move" onChoose={() => {}} onRedo={onRedo} />);
  expect(screen.queryByRole("button", { name: /Redo/ })).toBeNull();

  fireEvent.pointerEnter(screen.getByRole("button", { name: "Undo" }));
  const redo = await screen.findByRole("button", { name: /Redo/ });
  expect(redo).toBeDisabled();

  rerender(<ToolDock active="move" onChoose={() => {}} canRedo onRedo={onRedo} />);
  fireEvent.click(screen.getByRole("button", { name: /Redo/ }));
  expect(onRedo).toHaveBeenCalledTimes(1);
});

test("search button opens the asset search flyout", () => {
  render(
    <RoomDockHarness />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search assets" }));
  expect(screen.getByRole("textbox", { name: "Search assets" })).toBeInTheDocument();
  expect(screen.getByText("Goblin")).toBeInTheDocument();
});

test("fog menu is only shown when fogEnabled, and exposes cover all, reveal all, and brush size", () => {
  const onFogRadiusChange = vi.fn();
  const onFogCoverAll = vi.fn();
  const onFogRevealAll = vi.fn();
  const { rerender } = render(<ToolDock active="move" onChoose={() => {}} />);
  expect(screen.queryByRole("button", { name: "Fog" })).toBeNull();

  rerender(
    <ToolDock
      active="move"
      onChoose={() => {}}
      fogEnabled
      fogRadius={64}
      onFogRadiusChange={onFogRadiusChange}
      onFogCoverAll={onFogCoverAll}
      onFogRevealAll={onFogRevealAll}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Fog" }));
  fireEvent.change(screen.getByRole("slider", { name: "Fog brush size" }), { target: { value: "96" } });
  expect(onFogRadiusChange).toHaveBeenCalledWith(96);

  fireEvent.click(screen.getByRole("button", { name: "Cover all" }));
  expect(onFogCoverAll).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Fog" }));
  fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
  expect(onFogRevealAll).toHaveBeenCalledTimes(1);
});

test("clicking the Fog button toggles its popover", () => {
  render(<ToolDock active="move" onChoose={() => {}} fogEnabled />);
  expect(screen.queryByRole("button", { name: "Cover all" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Fog" }));
  expect(screen.getByRole("button", { name: "Cover all" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Fog" }));
  expect(screen.queryByRole("button", { name: "Cover all" })).toBeNull();
});

test("controls button opens the baked-in controls dialog", () => {
  render(<ToolDock active="move" onChoose={() => {}} />);
  expect(screen.queryByRole("dialog", { name: "Controls" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Controls" }));
  const dialog = screen.getByRole("dialog", { name: "Controls" });
  expect(dialog).toBeInTheDocument();
  const kbds = Array.from(dialog.querySelectorAll("kbd")).map((el) => el.textContent);
  expect(kbds).toContain("`");
  expect(kbds).toContain("Shift+F");
  expect(dialog).not.toHaveTextContent("``");
  expect(dialog).toHaveTextContent("Fit map");
  expect(dialog).toHaveTextContent("Double-click map");
  expect(dialog).toHaveTextContent("Ping");

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog", { name: "Controls" })).toBeNull();
});

test("controls dialog lets players save an issue report with an optional note", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "1735-abcd" }), { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);

  render(<ToolDock active="move" onChoose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Controls" }));
  const dialog = screen.getByRole("dialog", { name: "Controls" });

  fireEvent.click(within(dialog).getByRole("button", { name: "Report an issue" }));
  fireEvent.change(within(dialog).getByLabelText(/What happened/), { target: { value: "token vanished" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save report" }));

  expect(await within(dialog).findByText("Saved report 1735-abcd")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/report",
    expect.objectContaining({ method: "POST" }),
  );
  vi.unstubAllGlobals();
});

test("hovering the Controls button peeks Report an issue and opens a flyout", async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "1735-fly" }), { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);

  render(<ToolDock active="move" onChoose={() => {}} />);
  fireEvent.pointerEnter(screen.getByRole("button", { name: "Controls" }), { pointerType: "mouse" });
  act(() => {
    vi.advanceTimersByTime(200);
  });

  const peek = screen.getByRole("button", { name: "Report an issue" });
  vi.useRealTimers();
  fireEvent.click(peek);

  fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: "weird fog edge" } });
  fireEvent.click(screen.getByRole("button", { name: "Save report" }));

  expect(await screen.findByText("Saved report 1735-fly")).toBeInTheDocument();
  vi.unstubAllGlobals();
});

function RoomDockHarness() {
  return (
    <ToolDock
      active="move"
      onChoose={() => {}}
      tokens={[
        {
          id: "1",
          name: "Goblin",
          width: 1,
          height: 1,
          variants: [{ id: "v1", imageId: "a".repeat(64), transform: [1, 0, 0, 0, 1, 0, 0, 0, 1] }],
          collections: [],
        },
      ]}
    />
  );
}
