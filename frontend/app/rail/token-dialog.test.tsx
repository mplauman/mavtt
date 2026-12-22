import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { type Camera } from "../map/camera";
import { TokenDialog } from "./token-dialog";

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

test("shares selected collections across a dropped batch and hides picker for fixed-size variants", () => {
  const onConfirm = vi.fn();
  render(
    <TokenDialog
      images={[img("a.png"), img("b.png")]}
      initialCollections={["Monsters"]}
      suggestions={["Monsters", "NPCs"]}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByRole("button", { name: "Remove Monsters" })).toBeInTheDocument();
  const input = screen.getByRole("textbox", { name: "Collections" });
  fireEvent.focus(input);
  fireEvent.click(screen.getByRole("button", { name: "NPCs" }));

  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("button", { name: "Remove Monsters" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove NPCs" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(onConfirm).toHaveBeenCalledWith(expect.any(Array), ["Monsters", "NPCs"]);
});

test("hides collection picker when adding fixed-size variants", () => {
  render(
    <TokenDialog
      images={[img("a.png")]}
      squares={2}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.queryByRole("textbox", { name: "Collections" })).not.toBeInTheDocument();
});
