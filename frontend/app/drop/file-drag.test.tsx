import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { useFileDrag } from "./file-drag";

function Probe() {
  return <p data-testid="probe">{String(useFileDrag())}</p>;
}

const files = { dataTransfer: { types: ["Files"] } };

test("is on while files are dragged over the window", () => {
  render(<Probe />);
  expect(screen.getByTestId("probe")).toHaveTextContent("false");

  fireEvent.dragEnter(window, files);
  // Moving onto a child element enters it before leaving the last one.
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
