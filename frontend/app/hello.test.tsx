import { render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { Hello } from "./hello";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("shows the greeting from the backend", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("Hello from the backend"));
  vi.stubGlobal("fetch", fetch);

  render(<Hello />);

  expect(screen.getByText("Loading…")).toBeInTheDocument();
  expect(await screen.findByText("Hello from the backend")).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith("/api/hello", expect.anything());
});

test("shows an error when the backend responds with a failure", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 500 })));

  render(<Hello />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the backend.");
});

test("shows an error when the backend is unreachable", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

  render(<Hello />);

  expect(await screen.findByRole("alert")).toBeInTheDocument();
});
