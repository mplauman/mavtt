import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { hasFiles, useFileDrag } from "./file-drag";

function Probe({ enabled = true }: { enabled?: boolean }) {
  return <p data-testid="probe">{String(useFileDrag(enabled))}</p>;
}

const files = { dataTransfer: { types: ["Files"] } };

test("is on while files are dragged over the window", () => {
  render(<Probe />);
  expect(screen.getByTestId("probe")).toHaveTextContent("false");

  fireEvent.dragEnter(window, files);
  fireEvent.dragEnter(window, files);
  fireEvent.dragLeave(window, files);
  expect(screen.getByTestId("probe")).toHaveTextContent("true");

  fireEvent.dragLeave(window, files);
  expect(screen.getByTestId("probe")).toHaveTextContent("false");
});

test("turns off on drop, and ignores drags without files", () => {
  render(<Probe />);
  fireEvent.dragEnter(window, { dataTransfer: { types: ["text/plain"] } });
  expect(screen.getByTestId("probe")).toHaveTextContent("false");

  fireEvent.dragEnter(window, files);
  fireEvent.drop(window, files);
  expect(screen.getByTestId("probe")).toHaveTextContent("false");
});

test("ignores drags when disabled", () => {
  render(<Probe enabled={false} />);
  fireEvent.dragEnter(window, files);
  expect(screen.getByTestId("probe")).toHaveTextContent("false");
});

test("hasFiles detects file drags and handles missing dataTransfer", () => {
  expect(hasFiles(files)).toBe(true);
  expect(hasFiles({ dataTransfer: { types: ["text/plain"] } })).toBe(false);
  expect(hasFiles({ dataTransfer: null })).toBe(false);
  expect(hasFiles({})).toBe(false);
});
