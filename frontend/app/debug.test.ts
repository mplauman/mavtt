import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  clearDebugState,
  getDebugReport,
  recordDebugError,
  recordDebugEvent,
  setDebugContext,
  useDebugDiagnostics,
} from "./debug";

beforeEach(() => {
  clearDebugState();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("records bounded state, events, and deduplicated errors", () => {
  setDebugContext("room", { view: "gm", peeking: true });
  for (let i = 0; i < 60; i++) {
    recordDebugEvent("tick", { i });
  }

  recordDebugError(new Error("boom"), "window.error");
  recordDebugError(new Error("boom"), "window.error");
  recordDebugError("other", "webgl");

  const report = getDebugReport();
  expect(report.state).toEqual({ room: { view: "gm", peeking: true } });
  expect(report.events).toHaveLength(50);
  expect(report.events[0].detail).toEqual({ i: 10 });
  expect(report.errors).toHaveLength(2);
  expect(report.errors[0]).toMatchObject({ source: "window.error", message: "boom", count: 2 });
  expect(report.errors[1]).toMatchObject({ source: "webgl", message: "other", count: 1 });
});

test("useDebugDiagnostics exposes window.__mavttDebug, captures window errors, copies, and dismisses", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });

  const { result, unmount } = renderHook(() => useDebugDiagnostics());
  expect(typeof window.__mavttDebug).toBe("function");
  expect(result.current.hasError).toBe(false);

  act(() => {
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("pixi crash"), message: "pixi crash" }));
  });

  expect(result.current.hasError).toBe(true);
  expect(window.__mavttDebug?.().errors[0].message).toBe("pixi crash");

  await act(async () => {
    await result.current.copyReport();
  });
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(JSON.parse(writeText.mock.calls[0][0]).errors[0].message).toBe("pixi crash");
  expect(result.current.copied).toBe(true);

  act(() => {
    result.current.dismissError();
  });
  expect(result.current.hasError).toBe(false);
  expect(result.current.copied).toBe(false);

  unmount();
  expect(window.__mavttDebug).toBeUndefined();
});
