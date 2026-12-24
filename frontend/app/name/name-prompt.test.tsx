import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { loadView, saveView } from "../room/view";
import { loadName, saveName } from "./name";
import { NamePrompt } from "./name-prompt";

beforeEach(() => localStorage.clear());

const nameInput = () => screen.getByLabelText("Name");
const gmCheckbox = () => screen.getByRole("checkbox", { name: "GM" });
const ok = () => screen.getByRole("button", { name: "OK" });

test("asks for a name on a first visit", () => {
  render(<NamePrompt />);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(nameInput()).toHaveValue("");
  expect(gmCheckbox()).not.toBeChecked();
  expect(ok()).toBeDisabled();
});

test("fills in the name and GM view from the last visit", () => {
  saveName("Grog");
  saveView("gm");
  render(<NamePrompt />);
  expect(nameInput()).toHaveValue("Grog");
  expect(gmCheckbox()).toBeChecked();
  expect(ok()).toBeEnabled();
});

test("saves the trimmed name and view, reports them and closes", () => {
  const onName = vi.fn();
  render(<NamePrompt onName={onName} />);
  fireEvent.change(nameInput(), { target: { value: "  Pike  " } });
  fireEvent.submit(nameInput());
  expect(loadName()).toBe("Pike");
  expect(loadView()).toBe("player");
  expect(onName).toHaveBeenCalledWith("Pike", "player");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("lets the user pick GM view", () => {
  const onName = vi.fn();
  render(<NamePrompt onName={onName} />);
  fireEvent.change(nameInput(), { target: { value: "Matt" } });
  fireEvent.click(gmCheckbox());
  expect(gmCheckbox()).toBeChecked();
  fireEvent.submit(nameInput());
  expect(loadView()).toBe("gm");
  expect(onName).toHaveBeenCalledWith("Matt", "gm");
});

test("won't take a blank name", () => {
  const onName = vi.fn();
  render(<NamePrompt onName={onName} />);
  fireEvent.change(nameInput(), { target: { value: "   " } });
  expect(ok()).toBeDisabled();
  fireEvent.submit(nameInput());
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(loadName()).toBe("");
  expect(onName).not.toHaveBeenCalled();
});

test("can't be dismissed without a name", () => {
  saveName("Grog");
  render(<NamePrompt />);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.pointerDown(document.body);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});
