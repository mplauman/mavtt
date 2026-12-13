import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { Notice } from "./notice";

test("is a polite status by default", () => {
  render(<Notice>Uploading…</Notice>);
  expect(screen.getByRole("status")).toHaveTextContent("Uploading…");
});

test("announces errors as alerts", () => {
  render(<Notice alert>Could not load the map.</Notice>);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load the map.");
});
