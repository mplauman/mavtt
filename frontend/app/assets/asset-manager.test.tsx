import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { ProtocolVersion } from "@/gen/mavtt/v1/room_pb";
import {
  borderUploadedResponse,
  makeFileDropTransfer,
  makePng,
  mapUploadedResponse,
  tokenUploadedResponse,
} from "@/test/fixtures";
import { DEFAULT_PREVIEW_CAMERA } from "@/test/map-canvas-stub";
import { FakeSocket } from "@/test/room-socket";
import * as borders from "../rail/borders";
import { AssetManager } from "./asset-manager";

const PREVIEW_CAMERA = DEFAULT_PREVIEW_CAMERA;

vi.mock("../rail/borders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../rail/borders")>();
  return {
    ...actual,
    bakeToken: vi.fn(actual.bakeToken),
    bakeBorder: vi.fn(actual.bakeBorder),
    fetchBorderImage: vi.fn(actual.fetchBorderImage),
  };
});

vi.mock("../map/map-canvas", async () => {
  const { PreviewMapCanvas: Stub } = await import("@/test/map-canvas-stub");
  return {
    MapCanvas: (props: {
      fitInside?: { width: number };
      startCamera?: import("../map/camera").Camera | null;
      onCameraChange?: (camera: import("../map/camera").Camera) => void;
    }) => <Stub {...props} camera={PREVIEW_CAMERA} />,
  };
});

beforeEach(() => {
  FakeSocket.reset();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.stubGlobal("WebSocket", FakeSocket);
});

const MAP_BYTES = new Uint8Array(32).fill(0xaa);
const TOKEN_BYTES_A = new Uint8Array(32).fill(0xbb);
const TOKEN_BYTES_B = new Uint8Array(32).fill(0xcc);
const BORDER_IMG_BYTES = new Uint8Array(32).fill(0x11);
const BORDER_MASK_BYTES = new Uint8Array(32).fill(0x22);
const BORDER_SRC_BYTES = new Uint8Array(32).fill(0x33);

const DEFAULT_BORDERS = [
  {
    id: BigInt(7),
    name: "Gold Ring",
    imageId: BORDER_IMG_BYTES,
    maskImageId: BORDER_MASK_BYTES,
    transform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
    sourceImageId: BORDER_SRC_BYTES,
    sourceTransform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
    maskMode: "flood" as const,
  },
];

function connectSnapshot({
  borders: snapshotBorders = [],
}: {
  borders?: typeof DEFAULT_BORDERS;
} = {}) {
  const socket = FakeSocket.latest();
  act(() => {
    socket.receive({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT } });
    socket.receive(
      {
        case: "snapshot",
        value: {
          currentScene: BigInt(1),
          players: [],
          maps: [
            {
              id: MAP_BYTES,
              name: "Dungeon",
              grid: { transform: [50, 0, 0, 0, 50, 0, 0, 0, 1], show: false, distance: 5, unit: "ft" },
              collections: ["Crypt"],
            },
          ],
          borders: snapshotBorders,
          scenes: [
            {
              id: BigInt(1),
              name: "Crypt Level 1",
              map: { id: MAP_BYTES },
              grid: { transform: [50, 0, 0, 0, 50, 0, 0, 0, 1], show: false, distance: 5, unit: "ft" },
              gridOverride: false,
              collections: ["Crypt"],
              placed: [
                {
                  id: BigInt(99),
                  tokenId: BigInt(1),
                  variantId: BigInt(10),
                  x: 100,
                  y: 100,
                  hidden: false,
                },
              ],
            },
          ],
          tokens: [
            {
              id: BigInt(1),
              name: "Goblin",
              width: 1,
              height: 1,
              variants: [{ id: BigInt(10), imageId: TOKEN_BYTES_A, transform: [100, 0, 0, 0, 100, 0, 0, 0, 1] }],
              collections: ["Monsters"],
            },
            {
              id: BigInt(2),
              name: "Skeleton",
              width: 1,
              height: 1,
              variants: [{ id: BigInt(20), imageId: TOKEN_BYTES_B, transform: [100, 0, 0, 0, 100, 0, 0, 0, 1] }],
              collections: [],
            },
          ],
        },
      },
      BigInt(1),
    );
  });
  return socket;
}

test("connects without sending Join and displays tokens, maps, and scenes", () => {
  render(<AssetManager />);
  const socket = connectSnapshot();

  expect(socket.joins).toEqual([]);
  const gallery = screen.getByRole("list", { name: "Asset gallery" });
  expect(within(gallery).getByRole("listitem", { name: "Goblin" })).toBeInTheDocument();
  expect(within(gallery).getByRole("listitem", { name: "Skeleton" })).toBeInTheDocument();
  expect(within(gallery).getByRole("listitem", { name: "Dungeon" })).toBeInTheDocument();
  expect(within(gallery).getByRole("listitem", { name: "Crypt Level 1" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /table/i })).toHaveAttribute("href", "/");
});

test("uses Google Photos selection behavior: click opens detail when empty, checkbox enters selection mode", () => {
  render(<AssetManager />);
  connectSnapshot();

  // Clicking tile body with nothing selected opens detail dialog
  fireEvent.click(screen.getByRole("button", { name: /Goblin/i }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.getByLabelText("Name")).toHaveValue("Goblin");
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

  // Clicking checkbox enters selection mode
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Goblin" }));
  expect(screen.getByRole("region", { name: "Selection actions" })).toHaveTextContent("1 selected");

  // Once in selection mode, clicking another tile body selects it too
  fireEvent.click(screen.getByRole("button", { name: /Skeleton/i }));
  expect(screen.getByRole("region", { name: "Selection actions" })).toHaveTextContent("2 selected");

  // Shift-click range selects from Goblin to Crypt Level 1
  fireEvent.click(screen.getByRole("button", { name: /Crypt Level 1/i }), { shiftKey: true });
  expect(screen.getByRole("region", { name: "Selection actions" })).toHaveTextContent("4 selected");

  // Escape clears selection
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Selection actions" })).not.toBeInTheDocument();
});

test("bulk adds and removes collections without wiping existing tags", () => {
  render(<AssetManager />);
  const socket = connectSnapshot();

  fireEvent.click(screen.getByRole("checkbox", { name: "Select Goblin" }));
  fireEvent.click(screen.getByRole("button", { name: /Skeleton/i }));

  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  fireEvent.change(screen.getByLabelText("Add collection to selected"), { target: { value: "Session 5" } });
  fireEvent.keyDown(screen.getByLabelText("Add collection to selected"), { key: "Enter" });

  expect(socket.library).toContainEqual({
    case: "setTokenCollections",
    tokenIds: [BigInt(1)],
    collections: ["Monsters", "Session 5"],
  });
  expect(socket.library).toContainEqual({
    case: "setTokenCollections",
    tokenIds: [BigInt(2)],
    collections: ["Session 5"],
  });

  // Remove existing tag "Monsters" from selection
  fireEvent.click(screen.getByRole("button", { name: "Remove collection Monsters from selected" }));
  expect(socket.library).toContainEqual({
    case: "setTokenCollections",
    tokenIds: [BigInt(1)],
    collections: [],
  });
});

test("bulk resizes selected tokens and bulk deletes with summary confirmation", () => {
  render(<AssetManager />);
  const socket = connectSnapshot();

  fireEvent.click(screen.getByRole("checkbox", { name: "Select Goblin" }));
  fireEvent.click(screen.getByRole("button", { name: /Skeleton/i }));

  fireEvent.click(screen.getByRole("button", { name: "Resize (2)" }));
  fireEvent.click(screen.getByRole("button", { name: "2×2" }));

  expect(socket.library).toContainEqual({
    case: "sizeToken",
    tokenId: BigInt(1),
    width: 2,
    height: 2,
    fits: [expect.objectContaining({ variantId: BigInt(10), transform: [50, 0, 0, 0, 50, 0, 0, 0, 1] })],
  });
  expect(socket.library).toContainEqual({
    case: "sizeToken",
    tokenId: BigInt(2),
    width: 2,
    height: 2,
    fits: [expect.objectContaining({ variantId: BigInt(20), transform: [50, 0, 0, 0, 50, 0, 0, 0, 1] })],
  });

  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Delete 2 selected assets?");
  expect(dialog).toHaveTextContent("2 tokens");
  expect(dialog).toHaveTextContent("1 placement");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

  expect(socket.library).toContainEqual({ case: "deleteToken", tokenId: BigInt(1) });
  expect(socket.library).toContainEqual({ case: "deleteToken", tokenId: BigInt(2) });
});

test("bulk applies and removes token borders independently from bulk resize", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "/api/token" && fetchMock.mock.calls.filter(([u]) => u === "/api/token").length === 1) {
      return tokenUploadedResponse(0xe1, false);
    }
    if (url === "/api/token") {
      return tokenUploadedResponse(0xe2, false);
    }
    return new Response(new Blob(["portrait"], { type: "image/png" }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);

  vi.mocked(borders.fetchBorderImage)
    .mockResolvedValueOnce(new Blob(["overlay"], { type: "image/png" }))
    .mockResolvedValueOnce(new Blob(["mask"], { type: "image/png" }));
  const bakedTransformA: import("../map/grid").Matrix = [200, 0, 4, 0, 200, 4, 0, 0, 1];
  const bakedTransformB: import("../map/grid").Matrix = [200, 0, 8, 0, 200, 8, 0, 0, 1];
  vi.mocked(borders.bakeToken)
    .mockResolvedValueOnce({ image: new Blob(["baked-a"], { type: "image/png" }), transform: bakedTransformA, width: 100, height: 100 })
    .mockResolvedValueOnce({ image: new Blob(["baked-b"], { type: "image/png" }), transform: bakedTransformB, width: 100, height: 100 });

  render(<AssetManager />);
  const socket = connectSnapshot({ borders: DEFAULT_BORDERS });

  fireEvent.click(screen.getByRole("checkbox", { name: "Select Goblin" }));
  fireEvent.click(screen.getByRole("button", { name: /Skeleton/i }));

  // Resize and Border are separate actions
  expect(screen.getByRole("button", { name: "Resize (2)" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Border (2)" }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Gold Ring" }));
  });

  expect(borders.fetchBorderImage).toHaveBeenCalledTimes(2);
  expect(borders.bakeToken).toHaveBeenCalledTimes(2);
  expect(socket.library).toContainEqual({
    case: "sizeToken",
    tokenId: BigInt(1),
    width: 1,
    height: 1,
    fits: [
      expect.objectContaining({
        variantId: BigInt(10),
        imageId: new Uint8Array([0xe1]),
        transform: bakedTransformA,
        sourceTransform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
        borderId: BigInt(7),
      }),
    ],
  });
  expect(socket.library).toContainEqual({
    case: "sizeToken",
    tokenId: BigInt(2),
    width: 1,
    height: 1,
    fits: [
      expect.objectContaining({
        variantId: BigInt(20),
        imageId: new Uint8Array([0xe2]),
        transform: bakedTransformB,
        sourceTransform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
        borderId: BigInt(7),
      }),
    ],
  });
  expect(screen.getByRole("status")).toHaveTextContent("Applied border to 2 tokens.");

  // Server broadcasts updated bordered tokens; selecting None strips the border back to sourceImageId
  act(() => {
    socket.receive(
      {
        case: "tokenChanged",
        value: {
          token: {
            id: BigInt(1),
            name: "Goblin",
            width: 1,
            height: 1,
            variants: [
              {
                id: BigInt(10),
                imageId: new Uint8Array(32).fill(0xe1),
                transform: [...bakedTransformA],
                sourceImageId: TOKEN_BYTES_A,
                sourceTransform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
                borderId: BigInt(7),
              },
            ],
            collections: ["Monsters"],
          },
        },
      },
      BigInt(2),
    );
    socket.receive(
      {
        case: "tokenChanged",
        value: {
          token: {
            id: BigInt(2),
            name: "Skeleton",
            width: 1,
            height: 1,
            variants: [
              {
                id: BigInt(20),
                imageId: new Uint8Array(32).fill(0xe2),
                transform: [...bakedTransformB],
                sourceImageId: TOKEN_BYTES_B,
                sourceTransform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
                borderId: BigInt(7),
              },
            ],
            collections: [],
          },
        },
      },
      BigInt(3),
    );
  });

  fireEvent.click(screen.getByRole("button", { name: "Border (2)" }));
  fireEvent.click(screen.getByRole("button", { name: "None" }));

  expect(socket.library).toContainEqual({
    case: "sizeToken",
    tokenId: BigInt(1),
    width: 1,
    height: 1,
    fits: [
      expect.objectContaining({
        variantId: BigInt(10),
        imageId: TOKEN_BYTES_A,
        transform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
        sourceTransform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
        borderId: BigInt(0),
      }),
    ],
  });
  expect(socket.library).toContainEqual({
    case: "sizeToken",
    tokenId: BigInt(2),
    width: 1,
    height: 1,
    fits: [
      expect.objectContaining({
        variantId: BigInt(20),
        imageId: TOKEN_BYTES_B,
        transform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
        sourceTransform: [100, 0, 0, 0, 100, 0, 0, 0, 1],
        borderId: BigInt(0),
      }),
    ],
  });
});

test("bulk border change reports an alert if loading the border fails", async () => {
  vi.mocked(borders.fetchBorderImage).mockRejectedValueOnce(new Error("HTTP 500"));

  render(<AssetManager />);
  const socket = connectSnapshot({ borders: DEFAULT_BORDERS });

  fireEvent.click(screen.getByRole("checkbox", { name: "Select Goblin" }));
  fireEvent.click(screen.getByRole("button", { name: /Skeleton/i }));
  fireEvent.click(screen.getByRole("button", { name: "Border (2)" }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Gold Ring" }));
  });

  expect(screen.getByRole("alert")).toHaveTextContent("Could not load the border image.");
  expect(socket.library).toEqual([]);
});

test("filters by type, untagged, unused, collection, and search", () => {
  render(<AssetManager />);
  connectSnapshot();

  fireEvent.click(screen.getByRole("tab", { name: /Maps/ }));
  const gallery = screen.getByRole("list", { name: "Asset gallery" });
  expect(within(gallery).getAllByRole("listitem")).toHaveLength(1);
  expect(within(gallery).getByRole("listitem", { name: "Dungeon" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: /All/ }));
  fireEvent.click(screen.getByRole("button", { name: "Untagged" }));
  expect(within(gallery).getAllByRole("listitem").map((el) => el.getAttribute("aria-label"))).toEqual(["Skeleton"]);

  fireEvent.click(screen.getByRole("button", { name: "Untagged" }));
  fireEvent.click(screen.getByRole("button", { name: "Unused" }));
  expect(within(gallery).getAllByRole("listitem").map((el) => el.getAttribute("aria-label"))).toEqual(["Skeleton"]);

  fireEvent.click(screen.getByRole("button", { name: "Unused" }));
  fireEvent.change(screen.getByLabelText("Search assets"), { target: { value: "crypt" } });
  expect(within(gallery).getAllByRole("listitem").map((el) => el.getAttribute("aria-label"))).toEqual([
    "Crypt Level 1",
    "Dungeon",
  ]);
});

test("bulk uploads tokens directly with guessed names and active collection filter", async () => {
  const fetchMock = vi.fn().mockResolvedValue(tokenUploadedResponse(0xdd, false));
  vi.stubGlobal("fetch", fetchMock);

  render(<AssetManager />);
  const socket = connectSnapshot();

  // Select the "Monsters" collection filter first
  fireEvent.click(within(screen.getByLabelText("Collections filter")).getByRole("button", { name: /Monsters/ }));

  // Filter to Tokens tab so dropping files imports directly as tokens
  fireEvent.click(screen.getByRole("tab", { name: /Tokens/ }));
  await act(async () => {
    fireEvent.drop(screen.getByRole("list", { name: "Asset gallery" }), {
      dataTransfer: makeFileDropTransfer([makePng("dire-wolf.png")]),
    });
  });

  expect(fetchMock).toHaveBeenCalledWith("/api/token", expect.objectContaining({ method: "PUT" }));
  expect(socket.tokens).toHaveLength(1);
  expect(socket.tokens[0]).toMatchObject({
    name: "Dire Wolf",
    width: 1,
    height: 1,
    collections: ["Monsters"],
  });
});

test("bulk uploads maps via drop target on All tab", async () => {
  const fetchMock = vi.fn().mockResolvedValue(mapUploadedResponse(0xee, false));
  vi.stubGlobal("fetch", fetchMock);

  render(<AssetManager />);
  connectSnapshot();

  fireEvent.dragEnter(window, { dataTransfer: makeFileDropTransfer([]) });
  const mapTarget = screen.getByText("Drop as maps").closest("div");
  expect(mapTarget).not.toBeNull();

  await act(async () => {
    fireEvent.drop(mapTarget!, {
      dataTransfer: makeFileDropTransfer([makePng("castle-courtyard.png")]),
    });
  });

  expect(fetchMock).toHaveBeenCalledWith(
    "/api/map?name=castle-courtyard",
    expect.objectContaining({ method: "PUT" }),
  );
  expect(screen.getByRole("status")).toHaveTextContent("Imported 1 map.");
});

test("detail dialog renames token and opens framing editor", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(new Blob(["png"], { type: "image/png" }), { status: 200 })),
  );

  render(<AssetManager />);
  const socket = connectSnapshot();

  fireEvent.click(screen.getByRole("button", { name: /Goblin/i }));
  const nameInput = screen.getByLabelText("Name");
  fireEvent.change(nameInput, { target: { value: "Goblin Archer" } });
  fireEvent.keyDown(nameInput, { key: "Enter" });

  expect(socket.library).toContainEqual({
    case: "renameToken",
    tokenId: BigInt(1),
    name: "Goblin Archer",
  });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Edit size & framing/i }));
  });

  expect(screen.getByRole("heading", { name: "Size token" })).toBeInTheDocument();
});

test("bulk token upload auto-bakes with MRU/default border and records source metadata", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(tokenUploadedResponse(0xdd, false))
    .mockResolvedValueOnce(tokenUploadedResponse(0xee, false));
  vi.stubGlobal("fetch", fetchMock);

  vi.mocked(borders.fetchBorderImage)
    .mockResolvedValueOnce(new Blob(["overlay"], { type: "image/png" }))
    .mockResolvedValueOnce(new Blob(["mask"], { type: "image/png" }));
  const bakedTransform: import("../map/grid").Matrix = [200, 0, 5, 0, 200, 5, 0, 0, 1];
  vi.mocked(borders.bakeToken).mockResolvedValueOnce({
    image: new Blob(["baked"], { type: "image/png" }),
    transform: bakedTransform,
    width: 100,
    height: 100,
  });

  render(<AssetManager />);
  const socket = connectSnapshot({ borders: DEFAULT_BORDERS });

  fireEvent.click(screen.getByRole("tab", { name: /Tokens/ }));
  await act(async () => {
    fireEvent.drop(screen.getByRole("list", { name: "Asset gallery" }), {
      dataTransfer: makeFileDropTransfer([makePng("owlbear.png")]),
    });
  });

  expect(borders.fetchBorderImage).toHaveBeenCalledTimes(2);
  expect(borders.bakeToken).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(socket.tokens).toHaveLength(1);
  expect(socket.tokens[0]).toMatchObject({
    name: "Owlbear",
    imageId: new Uint8Array([0xee]),
    transform: bakedTransform,
    sourceImageId: new Uint8Array([0xdd]),
    sourceTransform: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    borderId: BigInt(7),
    framingEdited: false,
  });
});

test("filters Borders tab and uploads, edits, and deletes a border", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/border/") && !url.endsWith("/thumb")) {
      return new Response(new Blob(["border-src"], { type: "image/png" }), { status: 200 });
    }
    return borderUploadedResponse(0x44, false);
  });
  vi.stubGlobal("fetch", fetchMock);

  vi.mocked(borders.bakeBorder).mockResolvedValue({
    overlay: new Blob(["overlay"], { type: "image/png" }),
    mask: new Blob(["mask"], { type: "image/png" }),
    transform: [150, 0, -10, 0, 150, -10, 0, 0, 1],
    width: 120,
    height: 120,
  });

  render(<AssetManager />);
  const socket = connectSnapshot({ borders: DEFAULT_BORDERS });

  // Filter to Borders tab
  fireEvent.click(screen.getByRole("tab", { name: /Borders/ }));
  const gallery = screen.getByRole("list", { name: "Asset gallery" });
  expect(within(gallery).getAllByRole("listitem")).toHaveLength(1);
  expect(within(gallery).getByRole("listitem", { name: "Gold Ring" })).toBeInTheDocument();

  // Upload a new border via BorderDialog
  await act(async () => {
    fireEvent.drop(gallery, {
      dataTransfer: makeFileDropTransfer([makePng("iron-frame.png")]),
    });
  });

  const uploadDialog = screen.getByRole("dialog");
  expect(within(uploadDialog).getByRole("heading", { name: "Align border" })).toBeInTheDocument();
  expect(within(uploadDialog).getByLabelText("Border name")).toHaveValue("Iron Frame");

  await act(async () => {
    fireEvent.click(within(uploadDialog).getByRole("button", { name: "Import" }));
  });

  expect(socket.library).toContainEqual(
    expect.objectContaining({
      case: "createBorder",
      name: "Iron Frame",
      maskMode: "flood",
    }),
  );

  // Open existing border detail, then edit alignment & mask
  fireEvent.click(screen.getByRole("button", { name: /Gold Ring/i }));
  const detailDialog = screen.getByRole("dialog");
  expect(within(detailDialog).getByText("Auto mask")).toBeInTheDocument();

  await act(async () => {
    fireEvent.click(within(detailDialog).getByRole("button", { name: /Edit alignment & mask/i }));
  });

  const editDialog = screen.getByRole("dialog");
  expect(within(editDialog).getByRole("heading", { name: "Edit border" })).toBeInTheDocument();
  fireEvent.change(within(editDialog).getByLabelText("Border name"), { target: { value: "Ornate Gold" } });

  await act(async () => {
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save" }));
  });

  expect(socket.library).toContainEqual(
    expect.objectContaining({
      case: "updateBorder",
      borderId: BigInt(7),
      name: "Ornate Gold",
    }),
  );

  // Delete border from detail dialog
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete border" }));
  const confirmDialog = screen.getByRole("dialog");
  expect(confirmDialog).toHaveTextContent("Delete Gold Ring?");
  expect(confirmDialog).toHaveTextContent("1 border");
  fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

  expect(socket.library).toContainEqual({
    case: "deleteBorder",
    borderId: BigInt(7),
  });
});

test("combines upload buttons into a split dropdown with tokens as default", () => {
  const clickSpy = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  render(<AssetManager />);
  connectSnapshot();

  // Primary button uploads tokens by default without opening a menu
  fireEvent.click(screen.getByRole("button", { name: "Upload tokens" }));
  expect(clickSpy).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Upload maps" })).not.toBeInTheDocument();

  // Dropdown chevron reveals Upload tokens, Upload maps, and Upload borders
  fireEvent.click(screen.getByRole("button", { name: "More upload options" }));
  expect(screen.getByRole("button", { name: "Upload maps" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Upload borders" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Upload borders" }));
  expect(clickSpy).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: "Upload maps" })).not.toBeInTheDocument();
  clickSpy.mockRestore();
});

test("shows an idle notice with a reload button when closed for inactivity", () => {
  const reload = vi.fn();
  render(<AssetManager reload={reload} />);
  const socket = connectSnapshot();

  act(() => {
    socket.closeIdle();
  });

  expect(screen.getByRole("alert")).toHaveTextContent(/inactivity/i);
  expect(screen.queryByText("Reconnecting to room…")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  expect(reload).toHaveBeenCalledTimes(1);
});
