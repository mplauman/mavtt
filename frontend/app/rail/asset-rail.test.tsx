import { create, toBinary } from "@bufbuild/protobuf";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { TokenUploadedSchema } from "../../gen/mavtt/v1/room_pb";

import { AssetRail } from "./asset-rail";
import { SCENE_DRAG_TYPE } from "./scenes";

const SCENES = [
  { id: "1", name: "Town", mapId: "aa" },
  { id: "2", name: "", mapId: "bb" },
];

test("lists the scenes with their maps, marking the current one", () => {
  render(<AssetRail scenes={SCENES} current="2" />);
  const list = screen.getByRole("list", { name: "Scenes" });

  const [town, untitled] = within(list).getAllByRole("listitem");
  expect(town).toHaveAccessibleName("Town");
  expect(town).not.toHaveAttribute("aria-current");
  expect(town.querySelector("img")).toHaveAttribute("src", "/api/map/aa");
  expect(untitled).toHaveAccessibleName("Untitled scene");
  expect(untitled).toHaveAttribute("aria-current", "true");
});

test("shows names only once expanded", () => {
  render(<AssetRail scenes={SCENES} current={null} />);
  expect(screen.queryByText("Town")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  expect(screen.getByText("Town")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Collapse Asset Rail" }));
  expect(screen.queryByText("Town")).not.toBeInTheDocument();
});

test("dragging a scene carries its id, and collapses the rail once it ends", () => {
  render(<AssetRail scenes={SCENES} current={null} />);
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

test("lists the tokens with their images", () => {
  render(<AssetRail scenes={[]} current={null} tokens={[{ id: "1", name: "", imageId: "cc" }]} />);
  const token = within(screen.getByRole("list", { name: "Tokens" })).getByRole("listitem");
  expect(token).toHaveAccessibleName("Untitled token");
  expect(token.querySelector("img")).toHaveAttribute("src", "/api/token/cc");
});

const files = (list: File[]) => ({ types: ["Files"], files: list, dropEffect: "none" });

test("expands while files are dragged in, inviting them as tokens", () => {
  render(<AssetRail scenes={SCENES} current={null} />);

  fireEvent.dragEnter(window, { dataTransfer: files([]) });
  expect(screen.getByText("Drop images here to add tokens")).toBeInTheDocument();
  expect(screen.getByText("Town")).toBeInTheDocument();

  fireEvent.dragLeave(window, { dataTransfer: files([]) });
  expect(screen.queryByText("Drop images here to add tokens")).not.toBeInTheDocument();
  expect(screen.queryByText("Town")).not.toBeInTheDocument();
});

test("images dropped on the rail become tokens, and the drop is claimed", async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response(
      toBinary(TokenUploadedSchema, create(TokenUploadedSchema, { imageId: new Uint8Array([5]) })).slice(),
      { status: 200 },
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const onCreateToken = vi.fn();
  render(<AssetRail scenes={[]} current={null} onCreateToken={onCreateToken} />);
  const rail = screen.getByRole("complementary", { name: "Asset Rail" });
  const dataTransfer = files([new File(["png"], "Goblin.png", { type: "image/png" })]);

  expect(fireEvent.dragOver(rail, { dataTransfer })).toBe(false);
  expect(dataTransfer.dropEffect).toBe("copy");
  let claimed = false;
  window.addEventListener("drop", (event) => (claimed = event.defaultPrevented), { once: true });
  await act(async () => fireEvent.drop(rail, { dataTransfer }));

  expect(claimed).toBe(true);
  expect(onCreateToken).toHaveBeenCalledWith(new Uint8Array([5]), "Goblin");
  vi.unstubAllGlobals();
});

test("explains a failed token upload", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 413 })));
  render(<AssetRail scenes={[]} current={null} />);
  const rail = screen.getByRole("complementary", { name: "Asset Rail" });

  await act(async () =>
    fireEvent.drop(rail, { dataTransfer: files([new File(["png"], "big.png", { type: "image/png" })]) }),
  );

  expect(screen.getByRole("alert")).toHaveTextContent(/larger than 10 mib/i);
  vi.unstubAllGlobals();
});
