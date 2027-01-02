import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { makePng } from "@/test/fixtures";
import { DEFAULT_PREVIEW_CAMERA } from "@/test/map-canvas-stub";
import { AlignmentDialog } from "./alignment-dialog";

vi.mock("./map-canvas", async () => {
  const { PreviewMapCanvas } = await import("@/test/map-canvas-stub");
  return { MapCanvas: PreviewMapCanvas };
});

test("enables confirm once canvas loads and passes the current camera on confirm", () => {
  const onConfirm = vi.fn();
  const { rerender } = render(
    <AlignmentDialog
      title="Align item"
      description="Line it up."
      image={makePng("a.png")}
      canvasKey={0}
      confirmLabel="Next"
      canConfirm={false}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByTestId("preview")).toHaveAttribute("data-zoom-controls", "true");
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

  rerender(
    <AlignmentDialog
      title="Align item"
      description="Line it up."
      image={makePng("a.png")}
      canvasKey={0}
      confirmLabel="Next"
      canConfirm
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );

  const next = screen.getByRole("button", { name: "Next" });
  expect(next).toBeEnabled();
  fireEvent.click(next);
  expect(onConfirm).toHaveBeenCalledWith(DEFAULT_PREVIEW_CAMERA);
});

test("resets loaded state when canvasKey advances to the next item", () => {
  const onConfirm = vi.fn();
  const { rerender } = render(
    <AlignmentDialog
      title="Align item"
      description="Line it up."
      image={makePng("a.png")}
      canvasKey={0}
      confirmLabel="Next"
      onSkip={vi.fn()}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();

  rerender(
    <AlignmentDialog
      title="Align item"
      description="Line it up."
      image={makePng("b.png")}
      canvasKey={1}
      confirmLabel="Import"
      onSkip={vi.fn()}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );
  // PreviewMapCanvas remounts for key 1 and immediately fires onCameraChange.
  const importBtn = screen.getByRole("button", { name: "Import" });
  expect(importBtn).toBeEnabled();
  fireEvent.click(importBtn);
  expect(onConfirm).toHaveBeenCalledWith(DEFAULT_PREVIEW_CAMERA);
});
