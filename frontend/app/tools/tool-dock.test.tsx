import { fireEvent, render, screen } from "@testing-library/react";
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
