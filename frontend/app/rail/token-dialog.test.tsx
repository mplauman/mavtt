import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { type Camera } from "../map/camera";
import { TokenDialog } from "./token-dialog";
import { PREVIEW_PX, PREVIEW_SQUARE_PX } from "./token-size";

const PREVIEW_CAMERA: Camera = { x: 100, y: 120, scale: 0.25 };

vi.mock("../map/map-canvas", async () => {
  const { useEffect } = await import("react");
  return {
    MapCanvas: ({ onCameraChange }: { onCameraChange?: (camera: Camera) => void }) => {
      useEffect(() => {
        onCameraChange?.(PREVIEW_CAMERA);
      }, [onCameraChange]);
      return <div data-testid="preview" />;
    },
  };
});

const img = (name: string) => new File(["x"], name, { type: "image/png" });

test("shares selected collections across a dropped batch, keeps per-token names, and hides pickers for fixed-size variants", () => {
  const onConfirm = vi.fn();
  render(
    <TokenDialog
      images={[img("a.png"), img("b.png")]}
      initialNames={["Goblin Archer", "Orc Brute"]}
      initialCollections={["Monsters"]}
      suggestions={["Monsters", "NPCs"]}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );

  const nameInput = screen.getByRole("textbox", { name: "Token name" });
  expect(nameInput).toHaveValue("Goblin Archer");
  fireEvent.change(nameInput, { target: { value: "Sneaky Goblin" } });

  expect(screen.getByRole("button", { name: "Remove Monsters" })).toBeInTheDocument();
  const input = screen.getByRole("textbox", { name: "Collections" });
  fireEvent.focus(input);
  fireEvent.click(screen.getByRole("button", { name: "NPCs" }));

  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("textbox", { name: "Token name" })).toHaveValue("Orc Brute");
  expect(screen.getByRole("button", { name: "Remove Monsters" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove NPCs" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(onConfirm).toHaveBeenCalledWith(expect.any(Array), ["Monsters", "NPCs"], ["Sneaky Goblin", "Orc Brute"]);
});

test("hides collection and name inputs when adding fixed-size variants", () => {
  render(
    <TokenDialog
      images={[img("a.png")]}
      squares={2}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.queryByRole("textbox", { name: "Collections" })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "Token name" })).not.toBeInTheDocument();
});

test("uses preview square size for the sizing grid and fills the view for the biggest size", () => {
  render(<TokenDialog images={[img("a.png")]} squares={4} onConfirm={vi.fn()} onCancel={vi.fn()} />);

  expect(screen.getByTestId("sizing-grid")).toHaveStyle({
    backgroundSize: `${PREVIEW_SQUARE_PX}px ${PREVIEW_SQUARE_PX}px`,
  });
  expect(screen.getByTestId("footprint")).toHaveStyle({
    left: "0px",
    top: "0px",
    width: `${PREVIEW_PX}px`,
    height: `${PREVIEW_PX}px`,
  });
});
