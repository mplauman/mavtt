import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";

import type { Grid } from "../map/grid";
import type { MapSummary, SceneSummary, TokenSummary } from "../room/room";
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE } from "./assets";
import { AssetSearch } from "./asset-search";

const GRID: Grid = { transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], show: false, distance: 5, unit: "ft" };
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

const TOKENS: TokenSummary[] = [
  {
    id: "1",
    name: "Goblin Scout",
    width: 1,
    height: 1,
    variants: [{ id: "v1", imageId: "a".repeat(64), transform: [...IDENTITY] }],
    collections: ["Monsters", "Forest"],
  },
];

const SCENES: SceneSummary[] = [{ id: "10", name: "Tavern", mapId: "b".repeat(64), collections: [] }];

const MAPS: MapSummary[] = [{ id: "b".repeat(64), name: "Cave", grid: GRID, collections: [] }];

function Harness({
  initialOpen = true,
  tokens = TOKENS,
  scenes = SCENES,
  maps = MAPS,
}: {
  initialOpen?: boolean;
  tokens?: TokenSummary[];
  scenes?: SceneSummary[];
  maps?: MapSummary[];
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <div>
      <div data-testid="outside">Outside</div>
      <AssetSearch open={open} onOpenChange={setOpen} tokens={tokens} scenes={scenes} maps={maps} currentSceneId="10">
        <button type="button">Search</button>
      </AssetSearch>
    </div>
  );
}

test("renders searchable tokens, scenes, and maps with names and metadata", () => {
  render(<Harness />);

  const input = screen.getByRole("textbox", { name: "Search assets" });
  expect(input).toHaveFocus();
  expect(screen.getByText("Goblin Scout")).toBeInTheDocument();
  expect(screen.getByText("Token · Monsters, Forest")).toBeInTheDocument();
  expect(screen.getByText("Tavern")).toBeInTheDocument();
  expect(screen.getByText("Scene")).toBeInTheDocument();
  expect(screen.getByText("Cave")).toBeInTheDocument();
  expect(screen.getByText("Map")).toBeInTheDocument();

  fireEvent.change(input, { target: { value: "forest" } });
  expect(screen.getByText("Goblin Scout")).toBeInTheDocument();
  expect(screen.queryByText("Tavern")).toBeNull();
  expect(screen.queryByText("Cave")).toBeNull();

  fireEvent.change(input, { target: { value: "zzzz" } });
  expect(screen.getByText("No matching assets.")).toBeInTheDocument();
});

test("displays and matches scene and map collections", () => {
  render(
    <Harness
      tokens={[]}
      scenes={[{ id: "10", name: "Tavern", mapId: "b".repeat(64), collections: ["Towns"] }]}
      maps={[{ id: "b".repeat(64), name: "Cave", grid: GRID, collections: ["Dungeons"] }]}
    />,
  );

  expect(screen.getByText("Scene · Towns")).toBeInTheDocument();
  expect(screen.getByText("Map · Dungeons")).toBeInTheDocument();

  fireEvent.change(screen.getByRole("textbox", { name: "Search assets" }), { target: { value: "dungeons" } });
  expect(screen.getByText("Cave")).toBeInTheDocument();
  expect(screen.queryByText("Tavern")).toBeNull();
});

test("sets drag payload for tokens, scenes, and maps and stays open across drops", () => {
  render(<Harness />);

  const makeTransfer = () => ({ setData: vi.fn(), effectAllowed: "" });

  const tokenRow = screen.getByText("Goblin Scout").closest("li")!;
  const tokenTransfer = makeTransfer();
  fireEvent.dragStart(tokenRow, { dataTransfer: tokenTransfer });
  expect(tokenTransfer.setData).toHaveBeenCalledWith(TOKEN_DRAG_TYPE, "1");
  expect(tokenTransfer.effectAllowed).toBe("copy");
  fireEvent.dragEnd(tokenRow);

  const sceneRow = screen.getByText("Tavern").closest("li")!;
  const sceneTransfer = makeTransfer();
  fireEvent.dragStart(sceneRow, { dataTransfer: sceneTransfer });
  expect(sceneTransfer.setData).toHaveBeenCalledWith(SCENE_DRAG_TYPE, "10");
  expect(sceneTransfer.effectAllowed).toBe("move");
  fireEvent.dragEnd(sceneRow);

  const mapRow = screen.getByText("Cave").closest("li")!;
  const mapTransfer = makeTransfer();
  fireEvent.dragStart(mapRow, { dataTransfer: mapTransfer });
  expect(mapTransfer.setData).toHaveBeenCalledWith(MAP_DRAG_TYPE, "b".repeat(64));
  expect(mapTransfer.effectAllowed).toBe("copy");
  fireEvent.dragEnd(mapRow);

  expect(screen.getByRole("textbox", { name: "Search assets" })).toBeInTheDocument();
});

test("closes on Escape and clicking outside, resetting the query", async () => {
  render(<Harness />);

  const input = screen.getByRole("textbox", { name: "Search assets" });
  fireEvent.change(input, { target: { value: "goblin" } });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("textbox", { name: "Search assets" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(screen.getByRole("textbox", { name: "Search assets" })).toHaveValue("");

  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const outside = screen.getByTestId("outside");
  fireEvent.pointerDown(outside, { button: 0 });
  fireEvent.click(outside);
  await act(() => Promise.resolve());
  expect(screen.queryByRole("textbox", { name: "Search assets" })).toBeNull();
});

test("shows empty state when the room has no assets", () => {
  render(<Harness tokens={[]} scenes={[]} maps={[]} />);
  expect(screen.getByText("No assets yet.")).toBeInTheDocument();
});
