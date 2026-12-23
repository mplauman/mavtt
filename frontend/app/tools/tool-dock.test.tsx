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
