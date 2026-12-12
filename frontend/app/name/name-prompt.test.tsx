import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";

import { loadName, saveName } from "./name";
import { NamePrompt } from "./name-prompt";

beforeEach(() => localStorage.clear());

const nameInput = () => screen.getByLabelText("Name");
const ok = () => screen.getByRole("button", { name: "OK" });

test("asks for a name on a first visit", () => {
  render(<NamePrompt />);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(nameInput()).toHaveValue("");
  expect(ok()).toBeDisabled();
});

test("fills in the name from the last visit", () => {
  saveName("Grog");
  render(<NamePrompt />);
  expect(nameInput()).toHaveValue("Grog");
  expect(ok()).toBeEnabled();
});

test("saves the trimmed name and closes", () => {
  render(<NamePrompt />);
  fireEvent.change(nameInput(), { target: { value: "  Pike  " } });
  fireEvent.submit(nameInput());
  expect(loadName()).toBe("Pike");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("won't take a blank name", () => {
  render(<NamePrompt />);
  fireEvent.change(nameInput(), { target: { value: "   " } });
  expect(ok()).toBeDisabled();
  fireEvent.submit(nameInput());
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(loadName()).toBe("");
});

test("can't be dismissed without a name", () => {
  saveName("Grog");
  render(<NamePrompt />);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});
