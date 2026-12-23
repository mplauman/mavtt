import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { PartyPill } from "./party-pill";

const pill = () => screen.getByRole("button", { name: /party/i });

test("shows how many are here", () => {
  render(
    <PartyPill
      players={[
        { id: "1", name: "Vex" },
        { id: "2", name: "Grog" },
      ]}
    />,
  );
  expect(pill()).toHaveAccessibleName("Party: 2");
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
});

test("lists everyone by name, duplicates included", () => {
  render(
    <PartyPill
      players={[
        { id: "1", name: "Matt" },
        { id: "2", name: "Matt" },
        { id: "3", name: "Pike" },
      ]}
    />,
  );
  fireEvent.click(pill());

  const items = within(screen.getByRole("list", { name: "Players" })).getAllByRole("listitem");
  expect(items.map((item) => item.textContent)).toEqual(["Matt", "Matt", "Pike"]);
});

test("says so when nobody is here", () => {
  render(<PartyPill players={[]} />);
  fireEvent.click(pill());
  expect(screen.getByText("Nobody yet.")).toBeInTheDocument();
});

test("lists names alphabetically, ignoring case", () => {
  render(
    <PartyPill
      players={[
        { id: "1", name: "vex" },
        { id: "2", name: "Grog" },
        { id: "3", name: "Pike" },
        { id: "4", name: "allura" },
      ]}
    />,
  );
  fireEvent.click(pill());

  const items = within(screen.getByRole("list", { name: "Players" })).getAllByRole("listitem");
  expect(items.map((item) => item.textContent)).toEqual(["allura", "Grog", "Pike", "vex"]);
});

test("per-player pull button calls onPullPlayer with the player id", () => {
  const onPullPlayer = vi.fn();
  render(
    <PartyPill
      players={[
        { id: "1", name: "Vex" },
        { id: "2", name: "Grog" },
      ]}
      onPullPlayer={onPullPlayer}
    />,
  );
  fireEvent.click(pill());
  fireEvent.click(screen.getByRole("button", { name: "Pull Grog" }));
  expect(onPullPlayer).toHaveBeenCalledWith("2");
});
