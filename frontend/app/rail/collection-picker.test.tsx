import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";

import { CollectionPicker, MAX_COLLECTION_LENGTH } from "./collection-picker";

function Harness({ initial = [], suggestions = ["Monsters", "NPCs", "Boss"] }: { initial?: string[]; suggestions?: string[] }) {
  const [value, setValue] = useState(initial);
  return <CollectionPicker value={value} suggestions={suggestions} onChange={setValue} />;
}

test("picks suggestions case-insensitively and removes chips", () => {
  render(<Harness />);
  const input = screen.getByRole("textbox", { name: "Collections" });

  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "mon" } });
  expect(screen.queryByRole("button", { name: "NPCs" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Monsters" }));
  expect(screen.getByRole("button", { name: "Remove Monsters" })).toBeInTheDocument();
  expect(input).toHaveValue("");

  // Pressing Enter on a case-variant uses the canonical suggestion and avoids duplicates
  fireEvent.change(input, { target: { value: "boss" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByRole("button", { name: "Remove Boss" })).toBeInTheDocument();

  fireEvent.change(input, { target: { value: "monsters" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getAllByRole("button", { name: /Remove/i })).toHaveLength(2);

  fireEvent.click(screen.getByRole("button", { name: "Remove Monsters" }));
  expect(screen.queryByRole("button", { name: "Remove Monsters" })).not.toBeInTheDocument();
});

test("creates new tags on Enter or click up to 64 characters", () => {
  const onChange = vi.fn();
  render(<CollectionPicker value={[]} suggestions={["Monsters"]} onChange={onChange} />);
  const input = screen.getByRole("textbox", { name: "Collections" });

  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Undead" } });
  fireEvent.click(screen.getByRole("button", { name: /Create “Undead”/i }));
  expect(onChange).toHaveBeenCalledWith(["Undead"]);

  const tooLong = "a".repeat(MAX_COLLECTION_LENGTH + 1);
  fireEvent.change(input, { target: { value: tooLong } });
  expect(screen.getByText(/at most 64 characters/i)).toBeInTheDocument();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChange).toHaveBeenCalledTimes(1);
});
