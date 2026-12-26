import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { ProtocolVersion } from "@/gen/mavtt/v1/room_pb";
import { makeFileDropTransfer, makePng, mapUploadedResponse, tokenUploadedResponse } from "@/test/fixtures";
import { DEFAULT_PREVIEW_CAMERA } from "@/test/map-canvas-stub";
import { FakeSocket } from "@/test/room-socket";
import { AssetManager } from "./asset-manager";

const PREVIEW_CAMERA = DEFAULT_PREVIEW_CAMERA;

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
  vi.stubGlobal("WebSocket", FakeSocket);
});

const MAP_BYTES = new Uint8Array(32).fill(0xaa);
const TOKEN_BYTES_A = new Uint8Array(32).fill(0xbb);
const TOKEN_BYTES_B = new Uint8Array(32).fill(0xcc);

function connectSnapshot() {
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
