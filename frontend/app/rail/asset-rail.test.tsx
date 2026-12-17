import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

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
