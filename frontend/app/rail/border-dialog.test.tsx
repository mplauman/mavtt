import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { alignedTransform, cameraFor } from "@/app/map/align";
import { type Matrix } from "@/app/map/grid";
import { makePng } from "@/test/fixtures";
import { DEFAULT_PREVIEW_CAMERA } from "@/test/map-canvas-stub";
import { BORDER_FOOTPRINT_RECT, BORDER_PREVIEW_SQUARE_PX, BorderDialog } from "./border-dialog";
import { bakeBorder } from "./borders";
import { PREVIEW_PX } from "./token-size";

vi.mock("../map/map-canvas", async () => {
  const { PreviewMapCanvas } = await import("@/test/map-canvas-stub");
  return { MapCanvas: PreviewMapCanvas };
});

vi.mock("./borders", async () => {
  const actual = await vi.importActual<typeof import("./borders")>("./borders");
  return {
    ...actual,
    bakeBorder: vi.fn(),
  };
});

const mockBakeBorder = vi.mocked(bakeBorder);
const img = makePng;

beforeEach(() => {
  mockBakeBorder.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
});

test("renders footprint, sizing grid, and mask preview canvas", () => {
  render(<BorderDialog image={img("ring.png")} onConfirm={vi.fn()} onCancel={vi.fn()} />);

  expect(screen.getByRole("heading", { name: "Align border" })).toBeInTheDocument();
  expect(screen.getByTestId("preview")).toHaveAttribute("data-fit", String(BORDER_FOOTPRINT_RECT.width));
  expect(screen.getByTestId("preview")).toHaveAttribute("data-zoom-controls", "true");
  expect(screen.getByTestId("border-footprint")).toHaveStyle({
    left: `${BORDER_FOOTPRINT_RECT.x}px`,
    top: `${BORDER_FOOTPRINT_RECT.y}px`,
    width: `${BORDER_FOOTPRINT_RECT.width}px`,
    height: `${BORDER_FOOTPRINT_RECT.height}px`,
  });
  expect(screen.getByTestId("border-sizing-grid")).toHaveStyle({
    backgroundSize: `${BORDER_PREVIEW_SQUARE_PX}px ${BORDER_PREVIEW_SQUARE_PX}px`,
  });
  const maskCanvas = screen.getByTestId("mask-preview");
  expect(maskCanvas).toHaveAttribute("width", String(PREVIEW_PX));
  expect(maskCanvas).toHaveAttribute("height", String(PREVIEW_PX));
});

test("changes name and mask mode and confirms with baked blobs and transforms", async () => {
  const image = img("gold-ring.png");
  const bakedOverlay = new Blob(["overlay"], { type: "image/png" });
  const bakedMask = new Blob(["mask"], { type: "image/png" });
  const bakedTransform: Matrix = [200, 0, -10, 0, 200, -12, 0, 0, 1];
  mockBakeBorder.mockResolvedValue({
    overlay: bakedOverlay,
    mask: bakedMask,
    transform: bakedTransform,
    width: 200,
    height: 200,
  });

  const onConfirm = vi.fn();
  render(<BorderDialog image={image} initialName="Draft" onConfirm={onConfirm} onCancel={vi.fn()} />);

  const nameInput = screen.getByRole("textbox", { name: "Border name" });
  expect(nameInput).toHaveValue("Draft");
  fireEvent.change(nameInput, { target: { value: "  Gold Ring  " } });

  const maskSelect = screen.getByRole("combobox", { name: "Mask mode" });
  expect(maskSelect).toHaveTextContent("Auto mask");
  fireEvent.keyDown(maskSelect, { key: "Enter" });
  fireEvent.click(screen.getByRole("option", { name: "Circle mask" }));
  expect(maskSelect).toHaveTextContent("Circle mask");

  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  const expectedSourceTransform = alignedTransform(
    DEFAULT_PREVIEW_CAMERA,
    BORDER_PREVIEW_SQUARE_PX,
    BORDER_FOOTPRINT_RECT,
  );

  await waitFor(() => {
    expect(mockBakeBorder).toHaveBeenCalledWith(image, expectedSourceTransform, "circle");
    expect(onConfirm).toHaveBeenCalledWith({
      name: "Gold Ring",
      overlay: bakedOverlay,
      mask: bakedMask,
      transform: bakedTransform,
      sourceTransform: expectedSourceTransform,
      maskMode: "circle",
    });
  });
});

test("supports editing mode with initial transform, mask mode, and Save label", () => {
  const initialTransform: Matrix = [384, 0, 0, 0, 384, 0, 0, 0, 1];
  const expectedStartCamera = cameraFor(initialTransform, BORDER_PREVIEW_SQUARE_PX, BORDER_FOOTPRINT_RECT);

  render(
    <BorderDialog
      image={img("border.png")}
      initialName="Silver Frame"
      initialTransform={initialTransform}
      initialMaskMode="circle"
      editing
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByRole("heading", { name: "Edit border" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Border name" })).toHaveValue("Silver Frame");
  expect(screen.getByRole("combobox", { name: "Mask mode" })).toHaveTextContent("Circle mask");
  expect(screen.getByTestId("preview")).toHaveAttribute("data-start", JSON.stringify(expectedStartCamera));
});

test("falls back to Untitled border when name is blank and surfaces bake errors", async () => {
  mockBakeBorder.mockRejectedValueOnce(new Error("Decode failed"));
  const onConfirm = vi.fn();
  render(<BorderDialog image={img("broken.png")} initialName="   " onConfirm={onConfirm} onCancel={vi.fn()} />);

  const importBtn = screen.getByRole("button", { name: "Import" });
  fireEvent.click(importBtn);

  await waitFor(() => {
    expect(screen.getByRole("alert")).toHaveTextContent("Decode failed");
  });
  expect(onConfirm).not.toHaveBeenCalled();
  expect(importBtn).toBeEnabled();

  const bakedOverlay = new Blob(["o"], { type: "image/png" });
  const bakedMask = new Blob(["m"], { type: "image/png" });
  const bakedTransform: Matrix = [100, 0, 0, 0, 100, 0, 0, 0, 1];
  mockBakeBorder.mockResolvedValueOnce({
    overlay: bakedOverlay,
    mask: bakedMask,
    transform: bakedTransform,
    width: 100,
    height: 100,
  });

  fireEvent.click(importBtn);

  await waitFor(() => {
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Untitled border",
        maskMode: "flood",
      }),
    );
  });
});

test("disables confirm when busy and displays external error", () => {
  render(
    <BorderDialog
      image={img("ring.png")}
      busy
      error="Upload failed"
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("Upload failed");
});
