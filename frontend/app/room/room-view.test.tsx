import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import type { RoomEvents } from "./room";
import { RoomView } from "./room-view";

// The map has its own tests; show which map it was given.
vi.mock("../map/map-view", () => ({
  MapView: ({ mapId }: { mapId: string | null | undefined }) => (
    <div data-testid="map" data-id={String(mapId)} />
  ),
}));

// Stand in for the WebSocket: tests play the room's part through `room`.
const room = vi.hoisted(() => ({
  events: null as RoomEvents | null,
  join: (() => {}) as (name: string) => void,
  stop: () => {},
}));
vi.mock("./room", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./room")>()),
  connectRoom: (_url: string, events: RoomEvents) => {
    room.events = events;
    room.join = vi.fn();
    room.stop = vi.fn();
    return { join: room.join, stop: room.stop };
  },
}));

const roomSays = (say: (events: RoomEvents) => void) => act(() => say(room.events!));

beforeEach(() => {
  room.events = null;
  localStorage.clear();
  sessionStorage.clear();
});

test("shows the room's map", () => {
  render(<RoomView />);
  expect(screen.getByTestId("map")).toHaveAttribute("data-id", "undefined");
  roomSays((r) => r.onMap("ab12"));
  expect(screen.getByTestId("map")).toHaveAttribute("data-id", "ab12");
});

test("joins with the name from the prompt", () => {
  render(<RoomView />);
  expect(room.join).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pike" } });
  fireEvent.submit(screen.getByLabelText("Name"));

  expect(room.join).toHaveBeenCalledWith("Pike");
});

test("the Party Pill counts the room's players", () => {
  render(<RoomView />);
  roomSays((r) =>
    r.onPlayers([
      { id: "1", name: "Vex" },
      { id: "2", name: "Grog" },
    ]),
  );
  expect(screen.getByRole("button", { name: "Party: 2", hidden: true })).toBeInTheDocument();
});

test("shows when it is reconnecting", () => {
  render(<RoomView />);
  roomSays((r) => r.onStatus("reconnecting"));
  expect(screen.getByText("Reconnecting…")).toBeInTheDocument();

  roomSays((r) => r.onStatus("connected"));
  expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
});

test("disconnects when unmounted", () => {
  const { unmount } = render(<RoomView />);
  unmount();
  expect(room.stop).toHaveBeenCalled();
});

test("reloads once on a protocol mismatch, then asks for a refresh", () => {
  const reload = vi.fn();
  const first = render(<RoomView reload={reload} />);
  roomSays((r) => r.onIncompatible(2));
  expect(reload).toHaveBeenCalledTimes(1);
  first.unmount();

  // The reloaded page still disagrees with the server: don't loop.
  render(<RoomView reload={reload} />);
  roomSays((r) => r.onIncompatible(2));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert", { hidden: true })).toHaveTextContent(/out of date/i);
});
