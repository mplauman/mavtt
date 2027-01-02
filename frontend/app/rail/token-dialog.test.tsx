import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { makePng } from "@/test/fixtures";
import type { Matrix } from "../map/grid";
import { type BorderSummary, toHex } from "../room/room";
import * as bordersMod from "./borders";
import { TokenDialog } from "./token-dialog";
import { PREVIEW_PX, PREVIEW_SQUARE_PX, footprintRect } from "./token-size";

vi.mock("../map/map-canvas", async () => {
  const { PreviewMapCanvas } = await import("@/test/map-canvas-stub");
  return { MapCanvas: PreviewMapCanvas };
});

const img = makePng;

const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const OVERHANG_TRANSFORM: Matrix = [100, 0, 50, 0, 100, 50, 0, 0, 1];

const BORDER_A: BorderSummary = {
  id: "border-a",
  name: "Gold Ring",
  imageId: "aa01",
  maskImageId: "aa02",
  transform: OVERHANG_TRANSFORM,
  sourceImageId: "aa03",
  sourceTransform: IDENTITY,
  maskMode: "flood",
};

const BORDER_B: BorderSummary = {
  id: "border-b",
  name: "Silver Hex",
  imageId: "bb01",
  maskImageId: "bb02",
  transform: OVERHANG_TRANSFORM,
  sourceImageId: "bb03",
  sourceTransform: IDENTITY,
  maskMode: "circle",
};

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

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

  fireEvent.click(screen.getByRole("button", { name: "Import" }));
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

test("uses preview square size for the sizing grid, enables zoom controls, and fills the view for the biggest size", () => {
  render(<TokenDialog images={[img("a.png")]} squares={4} onConfirm={vi.fn()} onCancel={vi.fn()} />);

  expect(screen.getByTestId("preview")).toHaveAttribute("data-zoom-controls", "true");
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

test("defaults border from MRU, falls back to first border, and switching to None persists null MRU", () => {
  const { unmount } = render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[BORDER_A, BORDER_B]}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: "Token border" })).toHaveTextContent("Gold Ring");
  unmount();

  bordersMod.setMruBorderId(BORDER_B.id);
  const second = render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[BORDER_A, BORDER_B]}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: "Token border" })).toHaveTextContent("Silver Hex");

  fireEvent.click(screen.getByRole("button", { name: "Token border" }));
  fireEvent.click(screen.getByRole("button", { name: "None" }));
  expect(screen.getByRole("button", { name: "Token border" })).toHaveTextContent("No border");
  expect(bordersMod.getMruBorderId()).toBeNull();
  second.unmount();

  render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[BORDER_A, BORDER_B]}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: "Token border" })).toHaveTextContent("No border");
});

test("renders live border preview overlay with arbitrary overhang after image loads", async () => {
  render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[BORDER_A]}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  const preview = screen.getByTestId("border-preview") as HTMLImageElement;
  expect(preview).toHaveAttribute("src", "/api/border/aa01");
  expect(preview).toHaveClass("pointer-events-none");

  const rect = footprintRect(1);
  Object.defineProperty(preview, "naturalWidth", { value: 200, configurable: true });
  Object.defineProperty(preview, "naturalHeight", { value: 200, configurable: true });
  await act(async () => {
    fireEvent.load(preview);
  });

  expect(preview).toHaveStyle({
    left: `${rect.x - 0.5 * rect.width}px`,
    top: `${rect.y - 0.5 * rect.height}px`,
    width: `${2 * rect.width}px`,
    height: `${2 * rect.height}px`,
  });
});

test("bakes token with active border on confirm and attaches baked result", async () => {
  const overlayBlob = new Blob(["overlay"]);
  const maskBlob = new Blob(["mask"]);
  const bakedBlob = new Blob(["baked"]);
  const bakedTransform: Matrix = [200, 0, 0, 0, 200, 0, 0, 0, 1];

  vi.spyOn(bordersMod, "fetchBorderImage")
    .mockResolvedValueOnce(overlayBlob)
    .mockResolvedValueOnce(maskBlob);
  const bakeSpy = vi
    .spyOn(bordersMod, "bakeToken")
    .mockResolvedValueOnce({ image: bakedBlob, transform: bakedTransform, width: 200, height: 200 });

  const onConfirm = vi.fn();
  render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[BORDER_A]}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
  });

  expect(bakeSpy).toHaveBeenCalledWith(
    expect.any(File),
    expect.any(Array),
    overlayBlob,
    maskBlob,
    OVERHANG_TRANSFORM,
    1,
  );
  expect(onConfirm).toHaveBeenCalledWith(
    [expect.objectContaining({ borderId: BORDER_A.id, baked: { image: bakedBlob, transform: bakedTransform } })],
    [],
    [""],
  );
});

test("shows inline alert if baking fails", async () => {
  vi.spyOn(bordersMod, "fetchBorderImage").mockRejectedValueOnce(new Error("Network failure"));
  const onConfirm = vi.fn();
  render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[BORDER_A]}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
  });

  expect(screen.getByRole("alert")).toHaveTextContent("Network failure");
  expect(onConfirm).not.toHaveBeenCalled();
});

test("creates a border inline via BorderDialog and auto-selects it when borders update", async () => {
  const sourceId = new Uint8Array([10]);
  const overlayId = new Uint8Array([11]);
  const maskId = new Uint8Array([12]);
  const overlayHex = toHex(overlayId);
  const maskHex = toHex(maskId);

  vi.spyOn(bordersMod, "uploadBorder")
    .mockResolvedValueOnce({ ok: true, id: sourceId, hasBorder: false })
    .mockResolvedValueOnce({ ok: true, id: overlayId, hasBorder: false })
    .mockResolvedValueOnce({ ok: true, id: maskId, hasBorder: false });

  vi.spyOn(bordersMod, "bakeBorder").mockResolvedValueOnce({
    overlay: new Blob(["ov"]),
    mask: new Blob(["mk"]),
    transform: OVERHANG_TRANSFORM,
    width: 200,
    height: 200,
  });

  const onCreateBorder = vi.fn();
  const { rerender } = render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[BORDER_A]}
      onCreateBorder={onCreateBorder}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Token border" }));
  fireEvent.click(screen.getByRole("button", { name: "Add border" }));

  const fileInput = screen.getByLabelText("Upload border image") as HTMLInputElement;
  await act(async () => {
    fireEvent.change(fileInput, { target: { files: [img("NewRing.png")] } });
  });

  const borderDialog = screen.getByRole("dialog", { name: "Align border" });
  expect(borderDialog).toBeInTheDocument();

  await act(async () => {
    fireEvent.click(within(borderDialog).getByRole("button", { name: "Import" }));
  });

  expect(onCreateBorder).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "New Ring",
      imageId: overlayId,
      maskImageId: maskId,
      sourceImageId: sourceId,
      transform: OVERHANG_TRANSFORM,
    }),
  );

  const createdBorder: BorderSummary = {
    id: "border-new",
    name: "New Ring",
    imageId: overlayHex,
    maskImageId: maskHex,
    transform: OVERHANG_TRANSFORM,
    sourceImageId: toHex(sourceId),
    sourceTransform: IDENTITY,
    maskMode: "flood",
  };

  rerender(
    <TokenDialog
      images={[img("a.png")]}
      borders={[BORDER_A, createdBorder]}
      onCreateBorder={onCreateBorder}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByRole("button", { name: "Token border" })).toHaveTextContent("New Ring");
  expect(bordersMod.getMruBorderId()).toBe("border-new");
});

test("does not persist none MRU when confirming with no borders and hides border picker without onCreateBorder", () => {
  const onConfirm = vi.fn();
  const first = render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[]}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.queryByRole("button", { name: "Token border" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(bordersMod.getMruBorderId()).toBeUndefined();
  first.unmount();

  const withCreate = render(
    <TokenDialog
      images={[img("a.png")]}
      borders={[]}
      onCreateBorder={vi.fn()}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Token border" }));
  fireEvent.click(screen.getByRole("button", { name: "None" }));
  expect(bordersMod.getMruBorderId()).toBeUndefined();
  withCreate.unmount();

  render(
    <TokenDialog
      images={[img("b.png")]}
      borders={[BORDER_A]}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: "Token border" })).toHaveTextContent("Gold Ring");
});
