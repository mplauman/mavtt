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

test("ping tool opens flyout with instructions and Pull here button", () => {
  const onChoose = vi.fn();
  const onPullHere = vi.fn();
  const { rerender } = render(<ToolDock active="move" onChoose={onChoose} onPullHere={onPullHere} />);

  fireEvent.click(screen.getByRole("radio", { name: "Ping" }));
  expect(onChoose).toHaveBeenCalledWith("ping");

  rerender(<ToolDock active="ping" onChoose={onChoose} onPullHere={onPullHere} />);
  expect(screen.getByText(/Click to ping, or double-click anytime/i)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Pull here" }));
  expect(onPullHere).toHaveBeenCalledTimes(1);
});

test("fog tool is only shown when fogEnabled, and opens brush flyout", () => {
  const onChoose = vi.fn();
  const onFogRevealChange = vi.fn();
  const onFogRadiusChange = vi.fn();
  const onFogCoverAll = vi.fn();
  const onFogRevealAll = vi.fn();
  const { rerender } = render(<ToolDock active="move" onChoose={onChoose} />);
  expect(screen.queryByRole("radio", { name: "Fog" })).toBeNull();

  rerender(
    <ToolDock
      active="move"
      onChoose={onChoose}
      fogEnabled
      fogReveal={false}
      onFogRevealChange={onFogRevealChange}
      fogRadius={64}
      onFogRadiusChange={onFogRadiusChange}
      onFogCoverAll={onFogCoverAll}
      onFogRevealAll={onFogRevealAll}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: "Fog" }));
  expect(onChoose).toHaveBeenCalledWith("fog");

  rerender(
    <ToolDock
      active="fog"
      onChoose={onChoose}
      fogEnabled
      fogReveal={false}
      onFogRevealChange={onFogRevealChange}
      fogRadius={64}
      onFogRadiusChange={onFogRadiusChange}
      onFogCoverAll={onFogCoverAll}
      onFogRevealAll={onFogRevealAll}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  expect(onFogRevealChange).toHaveBeenCalledWith(true);

  fireEvent.change(screen.getByRole("slider", { name: "Fog brush size" }), { target: { value: "96" } });
  expect(onFogRadiusChange).toHaveBeenCalledWith(96);

  fireEvent.click(screen.getByRole("button", { name: "Cover all" }));
  expect(onFogCoverAll).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("radio", { name: "Fog" }));
  fireEvent.click(screen.getByRole("button", { name: "Reveal all" }));
  expect(onFogRevealAll).toHaveBeenCalledTimes(1);
});

test("clicking the active ping button toggles its popover, and switching away closes it", () => {
  const { rerender } = render(<ToolDock active="ping" onChoose={() => {}} />);
  expect(screen.getByRole("button", { name: "Pull here" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("radio", { name: "Ping" }));
  expect(screen.queryByRole("button", { name: "Pull here" })).toBeNull();

  fireEvent.click(screen.getByRole("radio", { name: "Ping" }));
  expect(screen.getByRole("button", { name: "Pull here" })).toBeInTheDocument();

  rerender(<ToolDock active="move" onChoose={() => {}} />);
  expect(screen.queryByRole("button", { name: "Pull here" })).toBeNull();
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
