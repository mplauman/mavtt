import { fireEvent, act, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { makeFileDropTransfer, makePng, tokenUploadedResponse } from "@/test/fixtures";
import { DEFAULT_PREVIEW_CAMERA } from "@/test/map-canvas-stub";
import { alignedTransform } from "../map/align";
import { DEFAULT_GRID } from "../map/grid";
import { type BorderSummary, fromHex } from "../room/room";
import { AssetRail } from "./asset-rail";
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE } from "./assets";
import * as bordersMod from "./borders";
import { fittedTransform, footprintRect } from "./token-size";

const SQUARES = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const PREVIEW_CAMERA = DEFAULT_PREVIEW_CAMERA;

const preview = vi.hoisted(() => ({ loads: true }));

vi.mock("../map/map-canvas", async () => {
  const { PreviewMapCanvas: Stub } = await import("@/test/map-canvas-stub");
  return {
    MapCanvas: (props: { fitInside?: { width: number }; startCamera?: import("../map/camera").Camera | null; onCameraChange?: (camera: import("../map/camera").Camera) => void }) => (
      <Stub {...props} loads={preview.loads} />
    ),
  };
});

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  preview.loads = true;
});

const openSection = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const SCENES = [
  { id: "1", name: "Town", mapId: "aa", collections: ["Towns"] },
  { id: "2", name: "", mapId: "bb", collections: [] },
];

test("provides a link to open the asset manager in a new tab on a single header row", () => {
  render(<AssetRail scenes={SCENES} current={null} />);
  const rail = screen.getByRole("complementary", { name: "Asset Rail" });
  expect(rail).toHaveClass("w-32");
  const link = screen.getByRole("link", { name: "Open Asset Manager" });
  expect(link).toHaveAttribute("href", "/assets/");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(link.parentElement?.parentElement).not.toHaveClass("flex-wrap");
});

test("lists the scenes with their maps, marking the current one", () => {
  render(<AssetRail scenes={SCENES} current="2" />);
  openSection("Scenes");
  const list = screen.getByRole("list", { name: "Scenes" });

  const [town, untitled] = within(list).getAllByRole("listitem");
  expect(town).toHaveAccessibleName("Town");
  expect(town).not.toHaveAttribute("aria-current");
  expect(town.querySelector("img")).toHaveAttribute("src", "/api/map/aa/thumb");
  expect(untitled).toHaveAccessibleName("Untitled scene");
  expect(untitled).toHaveAttribute("aria-current", "true");
});

test("expanded rail shows a four-column grid of thumbnails, with names only on mouseover", async () => {
  render(<AssetRail scenes={SCENES} current={null} />);
  openSection("Scenes");
  const list = screen.getByRole("list", { name: "Scenes" });
  expect(list).toHaveClass("grid-cols-2");
  expect(screen.queryByText("Town")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  expect(list).toHaveClass("grid-cols-4");
  expect(screen.queryByText("Town")).not.toBeInTheDocument();

  fireEvent.focus(screen.getByRole("listitem", { name: "Town" }));
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Town");

  fireEvent.click(screen.getByRole("button", { name: "Collapse Asset Rail" }));
  expect(list).toHaveClass("grid-cols-2");
});

test("dragging a scene carries its id, and collapses the rail once it ends", () => {
  render(<AssetRail scenes={SCENES} current={null} />);
  openSection("Scenes");
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  const data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => data.set(type, value), effectAllowed: "" };
  const town = screen.getByRole("listitem", { name: "Town" });

  fireEvent.dragStart(town, { dataTransfer });
  expect(data.get(SCENE_DRAG_TYPE)).toBe("1");
  expect(dataTransfer.effectAllowed).toBe("move");

  fireEvent.dragEnd(town, { dataTransfer });
  expect(screen.getByRole("button", { name: "Expand Asset Rail" })).toBeInTheDocument();
});

test("lists the tokens with their images, and shows name on mouseover", async () => {
  render(<AssetRail scenes={[]} current={null} tokens={[{ id: "1", name: "", width: 2, height: 2, variants: [{ id: "1", imageId: "cc", transform: SQUARES }], collections: [] }]} />);
  const token = within(screen.getByRole("list", { name: "Tokens" })).getByRole("listitem");
  expect(token).toHaveAccessibleName("Untitled token");
  expect(token.querySelector("img")).toHaveAttribute("src", "/api/token/cc/thumb");
  expect(within(token).queryByText("2×2")).not.toBeInTheDocument();
  fireEvent.focus(token);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(/^Untitled token$/);
});

test("dragging a token carries its id as a copy, and collapses the rail once it ends", () => {
  render(<AssetRail scenes={[]} current={null} tokens={[{ id: "4", name: "Goblin", width: 1, height: 1, variants: [{ id: "4", imageId: "cc", transform: SQUARES }], collections: [] }]} />);
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  const data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => data.set(type, value), effectAllowed: "" };
  const goblin = screen.getByRole("listitem", { name: "Goblin" });

  fireEvent.dragStart(goblin, { dataTransfer });
  expect(data.get(TOKEN_DRAG_TYPE)).toBe("4");
  expect(dataTransfer.effectAllowed).toBe("copy");

  fireEvent.dragEnd(goblin, { dataTransfer });
  expect(screen.getByRole("button", { name: "Expand Asset Rail" })).toBeInTheDocument();
});

const files = makeFileDropTransfer;

test("expands while files are dragged in, inviting them as tokens", () => {
  render(<AssetRail scenes={SCENES} current={null} />);
  openSection("Scenes");

  fireEvent.dragEnter(window, { dataTransfer: files([]) });
  expect(screen.getByText("Drop images here to add tokens")).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "Scenes" })).toHaveClass("grid-cols-4");

  fireEvent.dragLeave(window, { dataTransfer: files([]) });
  expect(screen.queryByText("Drop images here to add tokens")).not.toBeInTheDocument();
  expect(screen.getByRole("list", { name: "Scenes" })).toHaveClass("grid-cols-2");
});

const uploaded = tokenUploadedResponse;

const png = makePng;

async function dropOnRail(list: File[]) {
  const rail = screen.getByRole("complementary", { name: "Asset Rail" });
  await act(async () => fireEvent.drop(rail, { dataTransfer: files(list) }));
}

test("images dropped on the rail are claimed, sized, then made tokens", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(uploaded(5)));
  const onCreateToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} onCreateToken={onCreateToken} />);
  const rail = screen.getByRole("complementary", { name: "Asset Rail" });
  const dataTransfer = files([png("Goblin.png")]);

  expect(fireEvent.dragOver(rail, { dataTransfer })).toBe(false);
  expect(dataTransfer.dropEffect).toBe("copy");
  let claimed = false;
  window.addEventListener("drop", (event) => (claimed = event.defaultPrevented), { once: true });
  await act(async () => fireEvent.drop(rail, { dataTransfer }));
  expect(claimed).toBe(true);

  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Size token")).toBeInTheDocument();
  expect(within(dialog).getByRole("combobox", { name: "Token size" })).toHaveTextContent("1×1");
  expect(within(dialog).getByTestId("preview")).toHaveAttribute("data-fit", String(footprintRect(1).width));
  expect(onCreateToken).not.toHaveBeenCalled();

  fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

  expect(onCreateToken).toHaveBeenCalledWith({
    imageId: new Uint8Array([5]),
    name: "Goblin",
    estimatedName: "Goblin",
    width: 1,
    height: 1,
    transform: fittedTransform(PREVIEW_CAMERA, 1),
    framingEdited: true,
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("a token's size can be picked from a list", async () => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(uploaded(5)));
  const onCreateToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} onCreateToken={onCreateToken} />);
  await dropOnRail([png("Owlbear.png")]);

  fireEvent.keyDown(screen.getByRole("combobox", { name: "Token size" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "2×2" }));
  expect(screen.getByTestId("preview")).toHaveAttribute("data-fit", String(footprintRect(2).width));
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(onCreateToken).toHaveBeenCalledWith(
    expect.objectContaining({ width: 2, height: 2, transform: fittedTransform(PREVIEW_CAMERA, 2) }),
  );
});

test("steps through several new images, leaving skipped and known ones out", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(uploaded(1)).mockResolvedValueOnce(uploaded(2, true)).mockResolvedValueOnce(uploaded(3)),
  );
  const onCreateToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} onCreateToken={onCreateToken} />);
  await dropOnRail([png("a.png"), png("known.png"), png("c.png")]);

  expect(screen.getByText("Size token 1 of 2")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(onCreateToken).toHaveBeenCalledTimes(1);
  expect(onCreateToken).toHaveBeenCalledWith(
    expect.objectContaining({ imageId: new Uint8Array([3]), name: "C", estimatedName: "C" }),
  );
});

test("a token can't be confirmed until its preview has loaded", async () => {
  preview.loads = false;
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => uploaded(1)));
  const onCreateToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} onCreateToken={onCreateToken} />);
  await dropOnRail([png("a.png")]);

  const confirm = screen.getByRole("button", { name: "Import" });
  expect(confirm).toBeDisabled();
  fireEvent.click(confirm);

  expect(onCreateToken).not.toHaveBeenCalled();
  preview.loads = true;
});

test("cancelling sizing makes no tokens, and the next drop works again", async () => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => uploaded(1)));
  const onCreateToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} onCreateToken={onCreateToken} />);
  await dropOnRail([png("a.png")]);

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onCreateToken).not.toHaveBeenCalled();
  await dropOnRail([png("b.png")]);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

test("explains a failed token upload", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 413 })));
  render(<AssetRail scenes={[]} current={null} />);
  const rail = screen.getByRole("complementary", { name: "Asset Rail" });

  await act(async () =>
    fireEvent.drop(rail, { dataTransfer: files([new File(["png"], "big.png", { type: "image/png" })]) }),
  );

  expect(screen.getByRole("alert")).toHaveTextContent(/larger than 10 mib/i);
});

const image = () => new Response(new Blob(["img"]), { status: 200 });

test("editing a scene realigns its map from where its grid was", async () => {
  const fetch = vi.fn().mockResolvedValue(image());
  vi.stubGlobal("fetch", fetch);
  const grid = { ...DEFAULT_GRID, transform: alignedTransform({ x: 10, y: 20, scale: 2 }), show: true };
  const onSetGrid = vi.fn();
  render(<AssetRail scenes={SCENES} current={null} sceneGrid={() => grid} onSetGrid={onSetGrid} />);
  openSection("Scenes");

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Town" })));
  expect(fetch).toHaveBeenCalledWith("/api/map/aa", expect.anything());
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Align map")).toBeInTheDocument();
  expect(within(dialog).queryByText("Make current")).not.toBeInTheDocument();
  expect(JSON.parse(within(dialog).getByTestId("preview").getAttribute("data-start")!)).toMatchObject({ scale: 2 });

  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(onSetGrid).toHaveBeenCalledWith("1", { ...grid, transform: alignedTransform(PREVIEW_CAMERA) });
  expect(within(dialog).queryByRole("button", { name: "Reset to map grid" })).not.toBeInTheDocument();
});

test("editing a scene with a grid override lets you reset it to the map grid", async () => {
  const fetch = vi.fn().mockResolvedValue(image());
  vi.stubGlobal("fetch", fetch);
  const grid = { ...DEFAULT_GRID, transform: alignedTransform({ x: 10, y: 20, scale: 2 }), show: true };
  const onResetGrid = vi.fn();
  render(
    <AssetRail
      scenes={[{ id: "1", name: "Town", mapId: "aa", gridOverride: true, collections: [] }, SCENES[1]]}
      current={null}
      sceneGrid={() => grid}
      onSetGrid={vi.fn()}
      onResetGrid={onResetGrid}
    />,
  );
  openSection("Scenes");

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Town" })));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Reset to map grid" }));

  expect(onResetGrid).toHaveBeenCalledWith("1");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("editing a token resizes it", async () => {
  const fetch = vi.fn().mockResolvedValue(image());
  vi.stubGlobal("fetch", fetch);
  const onSizeToken = vi.fn();
  render(
    <AssetRail
      scenes={[]}
      current={null}
      tokens={[{ id: "4", name: "Goblin", width: 2, height: 2, variants: [{ id: "4", imageId: "cc", transform: fittedTransform(PREVIEW_CAMERA, 2) }], collections: [] }]}
      onSizeToken={onSizeToken}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Goblin" })));
  expect(fetch).toHaveBeenCalledWith("/api/token/cc");
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("combobox", { name: "Token size" })).toHaveTextContent("2×2");
  const start = JSON.parse(within(dialog).getByTestId("preview").getAttribute("data-start")!);
  expect(start.scale).toBeCloseTo(PREVIEW_CAMERA.scale);

  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(onSizeToken).toHaveBeenCalledWith("4", {
    width: 2,
    height: 2,
    fits: [
      {
        variantId: "4",
        transform: fittedTransform(PREVIEW_CAMERA, 2),
        sourceTransform: fittedTransform(PREVIEW_CAMERA, 2),
        framingEdited: true,
      },
    ],
  });
});

test("explains an asset image that won't load", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
  render(<AssetRail scenes={SCENES} current={null} sceneGrid={() => DEFAULT_GRID} onSetGrid={vi.fn()} />);
  openSection("Scenes");
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Town" })));
  expect(screen.getByText("Could not load the image.")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("a token with no placements is deleted without counting them", () => {
  const onDeleteToken = vi.fn();
  render(
    <AssetRail
      scenes={[]}
      current={null}
      tokens={[{ id: "4", name: "Goblin", width: 1, height: 1, variants: [{ id: "4", imageId: "cc", transform: SQUARES }], collections: [] }]}
      tokenUsage={() => ({ placements: 0, scenes: 0 })}
      onDeleteToken={onDeleteToken}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete Goblin" }));

  expect(screen.getByRole("dialog")).not.toHaveTextContent("placed");
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(onDeleteToken).toHaveBeenCalledWith("4");
});

const TWO_FACED = {
  id: "4",
  name: "Goblin",
  width: 2,
  height: 2,
  variants: [
    { id: "1", imageId: "cc", transform: SQUARES },
    { id: "2", imageId: "dd", transform: fittedTransform(PREVIEW_CAMERA, 2) },
  ],
  collections: [],
};

test("images dropped on a token are fitted at its size, then added as its variants", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(uploaded(1)).mockResolvedValueOnce(uploaded(2)));
  const onAddVariants = vi.fn();
  const onCreateToken = vi.fn();
  render(
    <AssetRail scenes={[]} current={null} tokens={[TWO_FACED]} onAddVariants={onAddVariants} onCreateToken={onCreateToken} />,
  );
  const goblin = screen.getByRole("listitem", { name: "Goblin" });
  fireEvent.dragEnter(window, { dataTransfer: files([]) });
  fireEvent.dragOver(goblin.querySelector("img")!, { dataTransfer: files([png("a.png")]) });
  expect(screen.getByText("Drop to add variants to this token")).toBeInTheDocument();

  await act(async () => fireEvent.drop(goblin.querySelector("img")!, { dataTransfer: files([png("a.png"), png("b.png")]) }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Fit variant 1 of 2")).toBeInTheDocument();
  expect(within(dialog).getByRole("combobox", { name: "Token size" })).toBeDisabled();
  expect(within(dialog).getByRole("combobox", { name: "Token size" })).toHaveTextContent("2×2");
  fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

  expect(onCreateToken).not.toHaveBeenCalled();
  expect(onAddVariants).toHaveBeenCalledWith("4", [
    { imageId: new Uint8Array([1]), transform: fittedTransform(PREVIEW_CAMERA, 2), framingEdited: true },
    { imageId: new Uint8Array([2]), transform: fittedTransform(PREVIEW_CAMERA, 2), framingEdited: true },
  ]);
});

test("a token's variants are listed in a flyout, and removing one asks first", () => {
  const onRemoveVariant = vi.fn();
  const tokenUsage = vi.fn().mockReturnValue({ placements: 2, scenes: 1 });
  render(
    <AssetRail scenes={[]} current={null} tokens={[TWO_FACED]} onRemoveVariant={onRemoveVariant} tokenUsage={tokenUsage} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  fireEvent.click(screen.getByRole("button", { name: "Variants of Goblin" }));
  const variants = screen.getByRole("list", { name: "Variants of Goblin" });
  expect(within(variants).getAllByRole("listitem").map((v) => v.querySelector("img")?.getAttribute("src"))).toEqual([
    "/api/token/cc/thumb",
    "/api/token/dd/thumb",
  ]);

  fireEvent.click(within(variants).getByRole("button", { name: "Remove variant 2" }));
  expect(tokenUsage).toHaveBeenCalledWith("4", "2");
  const dialog = screen.getByRole("dialog", { name: "Remove a variant of Goblin?" });
  expect(dialog).toHaveTextContent("placed 2 times on 1 scene");
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
  expect(onRemoveVariant).toHaveBeenCalledWith("4", "2");
});

test("a token with one variant has no variants flyout", () => {
  render(<AssetRail scenes={[]} current={null} tokens={[{ ...TWO_FACED, variants: TWO_FACED.variants.slice(0, 1) }]} />);
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  expect(screen.queryByRole("button", { name: "Variants of Goblin" })).not.toBeInTheDocument();
});

test("editing a token steps through every variant at one size", async () => {
  const fetch = vi.fn().mockImplementation(async () => image());
  vi.stubGlobal("fetch", fetch);
  const onSizeToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} tokens={[TWO_FACED]} onSizeToken={onSizeToken} />);
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Goblin" })));
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/token/cc", "/api/token/dd"]);
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Size token 1 of 2")).toBeInTheDocument();
  expect(within(dialog).queryByRole("button", { name: "Skip" })).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
  const start = JSON.parse(within(dialog).getByTestId("preview").getAttribute("data-start")!);
  expect(start.scale).toBeCloseTo(PREVIEW_CAMERA.scale);
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

  expect(onSizeToken).toHaveBeenCalledWith("4", {
    width: 2,
    height: 2,
    fits: [
      {
        variantId: "1",
        transform: fittedTransform(PREVIEW_CAMERA, 2),
        sourceTransform: fittedTransform(PREVIEW_CAMERA, 2),
        framingEdited: true,
      },
      {
        variantId: "2",
        transform: fittedTransform(PREVIEW_CAMERA, 2),
        sourceTransform: fittedTransform(PREVIEW_CAMERA, 2),
        framingEdited: true,
      },
    ],
  });
});

const MAPS = [
  { id: "aa", name: "Town map", grid: DEFAULT_GRID, collections: ["Towns"] },
  { id: "ee", name: "", grid: DEFAULT_GRID, collections: [] },
];

const GOBLIN = { id: "4", name: "Goblin", width: 1, height: 1, variants: [{ id: "4", imageId: "cc", transform: SQUARES }], collections: [] };

test("scenes, maps and tokens sit under headings, with only tokens open at first", () => {
  render(<AssetRail scenes={SCENES} current={null} maps={MAPS} tokens={[GOBLIN]} />);
  expect(screen.getByText("Scenes")).toBeInTheDocument();
  expect(screen.getByText("Maps")).toBeInTheDocument();
  expect(screen.getByText("Tokens")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Scenes" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: "Maps" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: "Tokens" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.queryByRole("list", { name: "Scenes" })).not.toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Maps" })).not.toBeInTheDocument();
  expect(screen.getByRole("list", { name: "Tokens" })).toBeInTheDocument();

  openSection("Tokens");
  expect(screen.queryByRole("list", { name: "Tokens" })).not.toBeInTheDocument();
});

test("headings stay open or closed the way they were left", () => {
  const { unmount } = render(<AssetRail scenes={SCENES} current={null} maps={MAPS} tokens={[GOBLIN]} />);
  openSection("Maps");
  openSection("Tokens");
  unmount();

  render(<AssetRail scenes={SCENES} current={null} maps={MAPS} tokens={[GOBLIN]} />);
  expect(screen.getByRole("list", { name: "Maps" })).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Tokens" })).not.toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Scenes" })).not.toBeInTheDocument();
});

test("headings of empty sections are left out", () => {
  render(<AssetRail scenes={[]} current={null} tokens={[GOBLIN]} />);
  expect(screen.queryByRole("button", { name: "Scenes" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Maps" })).not.toBeInTheDocument();
});

test("closed tokens open while files are dragged in", () => {
  render(<AssetRail scenes={[]} current={null} tokens={[GOBLIN]} />);
  openSection("Tokens");

  fireEvent.dragEnter(window, { dataTransfer: files([]) });
  expect(screen.getByRole("list", { name: "Tokens" })).toBeInTheDocument();

  fireEvent.dragLeave(window, { dataTransfer: files([]) });
  expect(screen.queryByRole("list", { name: "Tokens" })).not.toBeInTheDocument();
});

test("lists the maps with their images", () => {
  render(<AssetRail scenes={[]} current={null} maps={MAPS} />);
  openSection("Maps");
  const [town, untitled] = within(screen.getByRole("list", { name: "Maps" })).getAllByRole("listitem");
  expect(town).toHaveAccessibleName("Town map");
  expect(town.querySelector("img")).toHaveAttribute("src", "/api/map/aa/thumb");
  expect(untitled).toHaveAccessibleName("Untitled map");
});

test("dragging a map carries its id as a copy, and collapses the rail once it ends", () => {
  render(<AssetRail scenes={[]} current={null} maps={MAPS} />);
  openSection("Maps");
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  const data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => data.set(type, value), effectAllowed: "" };
  const town = screen.getByRole("listitem", { name: "Town map" });

  fireEvent.dragStart(town, { dataTransfer });
  expect(data.get(MAP_DRAG_TYPE)).toBe("aa");
  expect(dataTransfer.effectAllowed).toBe("copy");

  fireEvent.dragEnd(town, { dataTransfer });
  expect(screen.getByRole("button", { name: "Expand Asset Rail" })).toBeInTheDocument();
});

test("editing a map realigns it from its grid", async () => {
  const fetch = vi.fn().mockResolvedValue(image());
  vi.stubGlobal("fetch", fetch);
  const grid = { ...DEFAULT_GRID, transform: alignedTransform({ x: 10, y: 20, scale: 2 }) };
  const onSetMapGrid = vi.fn();
  render(<AssetRail scenes={[]} current={null} maps={[{ id: "aa", name: "Town map", grid, collections: [] }]} onSetMapGrid={onSetMapGrid} />);
  openSection("Maps");
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Town map" })));
  expect(fetch).toHaveBeenCalledWith("/api/map/aa", expect.anything());
  const dialog = screen.getByRole("dialog");
  expect(JSON.parse(within(dialog).getByTestId("preview").getAttribute("data-start")!)).toMatchObject({ scale: 2 });

  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(onSetMapGrid).toHaveBeenCalledWith("aa", { ...grid, transform: alignedTransform(PREVIEW_CAMERA) });
});

test("deleting a map says how many scenes go with it", () => {
  const onDeleteMap = vi.fn();
  const scenes = [...SCENES, { id: "3", name: "Town again", mapId: "aa", collections: [] }];
  render(<AssetRail scenes={scenes} current={null} maps={MAPS} onDeleteMap={onDeleteMap} />);
  openSection("Maps");
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  fireEvent.click(screen.getByRole("button", { name: "Delete Town map" }));
  expect(screen.getByRole("dialog", { name: "Delete Town map?" })).toHaveTextContent("used by 2 scenes");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onDeleteMap).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Delete Untitled map" }));
  expect(screen.getByRole("dialog")).not.toHaveTextContent("scene");
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(onDeleteMap).toHaveBeenCalledWith("ee");
});

const COLLECTION_TOKENS = [
  { id: "t1", name: "Goblin", width: 1, height: 1, variants: [{ id: "v1", imageId: "i1", transform: SQUARES }], collections: ["Monsters"] },
  { id: "t2", name: "Guard", width: 1, height: 1, variants: [{ id: "v2", imageId: "i2", transform: SQUARES }], collections: ["NPCs"] },
  { id: "t3", name: "Dragon", width: 2, height: 2, variants: [{ id: "v3", imageId: "i3", transform: SQUARES }], collections: ["Monsters", "Boss"] },
];

test("focus popover filters tokens, scenes, and maps by collection while keeping scenes and maps visible for in-scene", () => {
  render(
    <AssetRail
      scenes={SCENES}
      current={null}
      maps={MAPS}
      tokens={COLLECTION_TOKENS}
      inSceneTokenIds={new Set(["t2"])}
    />,
  );
  openSection("Scenes");
  openSection("Maps");

  // Works in collapsed state
  fireEvent.click(screen.getByRole("button", { name: /Focus tokens/i }));
  expect(screen.getByRole("button", { name: /All\s*7/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /In Scene\s*1/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Monsters\s*2/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Towns\s*2/i })).toBeInTheDocument();

  // Filter input narrows options
  fireEvent.change(screen.getByLabelText("Filter focus"), { target: { value: "mon" } });
  expect(screen.queryByRole("button", { name: /NPCs/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Monsters\s*2/i }));

  const tokenList = screen.getByRole("list", { name: "Tokens" });
  expect(within(tokenList).getAllByRole("listitem").map((el) => el.getAttribute("aria-label"))).toEqual(["Goblin", "Dragon"]);
  expect(screen.queryByRole("list", { name: "Scenes" })).not.toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Maps" })).not.toBeInTheDocument();

  // Collection shared by scene and map filters both alongside tokens
  fireEvent.click(screen.getByRole("button", { name: /Focus tokens/i }));
  fireEvent.click(screen.getByRole("button", { name: /Towns\s*2/i }));
  expect(within(screen.getByRole("list", { name: "Scenes" })).getAllByRole("listitem").map((el) => el.getAttribute("aria-label"))).toEqual(["Town"]);
  expect(within(screen.getByRole("list", { name: "Maps" })).getAllByRole("listitem").map((el) => el.getAttribute("aria-label"))).toEqual(["Town map"]);
  expect(screen.queryByRole("list", { name: "Tokens" })).not.toBeInTheDocument();

  // Works in expanded state and switches to In Scene
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  const trigger = screen.getByRole("button", { name: "Focus tokens: Towns" });
  expect(trigger).toHaveTextContent("Towns");
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: /In Scene\s*1/i }));
  expect(within(screen.getByRole("list", { name: "Tokens" })).getAllByRole("listitem").map((el) => el.getAttribute("aria-label"))).toEqual(["Guard"]);
  expect(within(screen.getByRole("list", { name: "Scenes" })).getAllByRole("listitem")).toHaveLength(2);
  expect(within(screen.getByRole("list", { name: "Maps" })).getAllByRole("listitem")).toHaveLength(2);
});

test("empty focused tokens offers Show all reset", () => {
  render(<AssetRail scenes={[]} current={null} tokens={COLLECTION_TOKENS} inSceneTokenIds={new Set()} />);

  fireEvent.click(screen.getByRole("button", { name: /Focus tokens/i }));
  fireEvent.click(screen.getByRole("button", { name: /In Scene/i }));

  expect(screen.queryByRole("list", { name: "Tokens" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show all" }));
  expect(within(screen.getByRole("list", { name: "Tokens" })).getAllByRole("listitem")).toHaveLength(3);
});

test("restores saved focus and falls back to All when a saved collection disappears", () => {
  localStorage.setItem("mavtt:rail-focus", JSON.stringify({ kind: "collection", name: "Missing" }));
  render(<AssetRail scenes={[]} current={null} tokens={COLLECTION_TOKENS} />);
  expect(screen.getByRole("button", { name: "Focus tokens: All" })).toBeInTheDocument();
  expect(within(screen.getByRole("list", { name: "Tokens" })).getAllByRole("listitem")).toHaveLength(3);
});

test("new token drop pre-fills active collection focus and sends collections on confirm", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(uploaded(7)));
  const onCreateToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} tokens={COLLECTION_TOKENS} onCreateToken={onCreateToken} />);

  fireEvent.click(screen.getByRole("button", { name: /Focus tokens/i }));
  fireEvent.click(screen.getByRole("button", { name: /Monsters\s*2/i }));

  await dropOnRail([png("Orc.png")]);
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Remove Monsters" })).toBeInTheDocument();

  fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
  expect(onCreateToken).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Orc",
      collections: ["Monsters"],
    }),
  );
});

test("editing a token sends onSetTokenCollections only when collections change", async () => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(image())));
  const onSizeToken = vi.fn();
  const onSetTokenCollections = vi.fn();
  render(
    <AssetRail
      scenes={[]}
      current={null}
      tokens={COLLECTION_TOKENS}
      onSizeToken={onSizeToken}
      onSetTokenCollections={onSetTokenCollections}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  // Unchanged collections -> only onSizeToken
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Goblin" })));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  expect(onSizeToken).toHaveBeenCalledTimes(1);
  expect(onSetTokenCollections).not.toHaveBeenCalled();

  // Changed collections -> both onSizeToken and onSetTokenCollections
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Goblin" })));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove Monsters" }));
  const input = within(dialog).getByRole("textbox", { name: "Collections" });
  fireEvent.focus(input);
  fireEvent.click(screen.getByRole("button", { name: "NPCs" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

  expect(onSizeToken).toHaveBeenCalledTimes(2);
  expect(onSetTokenCollections).toHaveBeenCalledWith(["t1"], ["NPCs"]);
});

test("expanded token tile collections popover updates collections without fetching images", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const onSetTokenCollections = vi.fn();
  render(
    <AssetRail
      scenes={[]}
      current={null}
      tokens={COLLECTION_TOKENS}
      onSetTokenCollections={onSetTokenCollections}
    />,
  );

  expect(screen.queryByRole("button", { name: "Collections for Goblin" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  fireEvent.click(screen.getByRole("button", { name: "Collections for Goblin" }));

  const input = screen.getByRole("textbox", { name: "Collections" });
  fireEvent.focus(input);
  fireEvent.click(screen.getByRole("button", { name: "NPCs" }));

  expect(onSetTokenCollections).toHaveBeenCalledWith(["t1"], ["Monsters", "NPCs"]);
  expect(fetch).not.toHaveBeenCalled();
});

test("expanded scene and map tiles expose collections popovers", () => {
  const onSetSceneCollections = vi.fn();
  const onSetMapCollections = vi.fn();
  render(
    <AssetRail
      scenes={SCENES}
      current={null}
      maps={MAPS}
      tokens={COLLECTION_TOKENS}
      onSetSceneCollections={onSetSceneCollections}
      onSetMapCollections={onSetMapCollections}
    />,
  );
  openSection("Scenes");
  openSection("Maps");
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  fireEvent.click(screen.getByRole("button", { name: "Collections for Town" }));
  fireEvent.focus(screen.getByRole("textbox", { name: "Collections" }));
  fireEvent.click(screen.getByRole("button", { name: "Monsters" }));
  expect(onSetSceneCollections).toHaveBeenCalledWith("1", ["Towns", "Monsters"]);

  fireEvent.click(screen.getByRole("button", { name: "Collections for Town map" }));
  fireEvent.focus(screen.getByRole("textbox", { name: "Collections" }));
  fireEvent.click(screen.getByRole("button", { name: "NPCs" }));
  expect(onSetMapCollections).toHaveBeenCalledWith("aa", ["Towns", "NPCs"]);
});

test("editing a token sends onRenameToken only when the name changes", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Blob(["token"], { type: "image/png" }), { status: 200 })),
  );
  const onSizeToken = vi.fn();
  const onRenameToken = vi.fn();
  render(
    <AssetRail
      scenes={[]}
      current={null}
      tokens={COLLECTION_TOKENS}
      onSizeToken={onSizeToken}
      onRenameToken={onRenameToken}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  // Unchanged name -> only onSizeToken
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Goblin" })));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  expect(onSizeToken).toHaveBeenCalledTimes(1);
  expect(onRenameToken).not.toHaveBeenCalled();

  // Changed name -> both onSizeToken and onRenameToken
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Goblin" })));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Token name" }), { target: { value: "Goblin Boss" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(onSizeToken).toHaveBeenCalledTimes(2);
  expect(onRenameToken).toHaveBeenCalledWith("t1", "Goblin Boss");
});

const SAMPLE_BORDER: BorderSummary = {
  id: "b1",
  name: "Gold Ring",
  imageId: "aa01",
  maskImageId: "aa02",
  transform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
  sourceImageId: "aa03",
  sourceTransform: SQUARES,
  maskMode: "flood",
};

test("editing a bordered token loads sourceImageId, sourceTransform, and borderId, and removing the border restores sourceImageId", async () => {
  const fetch = vi.fn().mockResolvedValue(image());
  vi.stubGlobal("fetch", fetch);
  const onSizeToken = vi.fn();
  const sourceTransform = fittedTransform(PREVIEW_CAMERA, 2);
  render(
    <AssetRail
      scenes={[]}
      current={null}
      borders={[SAMPLE_BORDER]}
      tokens={[
        {
          id: "4",
          name: "Goblin",
          width: 2,
          height: 2,
          variants: [
            {
              id: "v1",
              imageId: "cc",
              transform: SQUARES,
              sourceImageId: "aa",
              sourceTransform,
              borderId: "b1",
            },
          ],
          collections: [],
        },
      ]}
      onSizeToken={onSizeToken}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit Goblin" })));
  expect(fetch).toHaveBeenCalledWith("/api/token/aa");

  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Token border" })).toHaveTextContent("Gold Ring");
  const start = JSON.parse(within(dialog).getByTestId("preview").getAttribute("data-start")!);
  expect(start.scale).toBeCloseTo(PREVIEW_CAMERA.scale);

  fireEvent.click(within(dialog).getByRole("button", { name: "Token border" }));
  fireEvent.click(screen.getByRole("button", { name: "None" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

  expect(onSizeToken).toHaveBeenCalledWith("4", {
    width: 2,
    height: 2,
    fits: [
      {
        variantId: "v1",
        imageId: fromHex("aa"),
        transform: sourceTransform,
        sourceTransform,
        borderId: null,
        framingEdited: true,
      },
    ],
  });
});

test("dropping a token with an active border bakes and uploads it, passing source metadata to onCreateToken", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(uploaded(5)).mockResolvedValueOnce(uploaded(9));
  vi.stubGlobal("fetch", fetch);
  const bakedTransform = [200, 0, 0, 0, 200, 0, 0, 0, 1] as const;
  vi.spyOn(bordersMod, "fetchBorderImage")
    .mockResolvedValueOnce(new Blob(["ov"]))
    .mockResolvedValueOnce(new Blob(["mk"]));
  vi.spyOn(bordersMod, "bakeToken").mockResolvedValueOnce({
    image: new Blob(["baked"]),
    transform: bakedTransform,
    width: 200,
    height: 200,
  });

  const onCreateToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} borders={[SAMPLE_BORDER]} onCreateToken={onCreateToken} />);
  await dropOnRail([png("Goblin.png")]);

  const dialog = screen.getByRole("dialog");
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
  });

  expect(onCreateToken).toHaveBeenCalledWith({
    imageId: new Uint8Array([9]),
    name: "Goblin",
    estimatedName: "Goblin",
    width: 1,
    height: 1,
    transform: bakedTransform,
    sourceImageId: new Uint8Array([5]),
    sourceTransform: fittedTransform(PREVIEW_CAMERA, 1),
    borderId: "b1",
    framingEdited: true,
  });
});
