import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  clearDebugState,
  getDebugReport,
  recordDebugError,
  recordDebugEvent,
  setDebugContext,
  submitBugReport,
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

test("submitBugReport posts the debug snapshot to /api/report", async () => {
  setDebugContext("room", { view: "player" });
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "1735390000000-abcd1234" }), { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);

  const ok = await submitBugReport("fog looked wrong");
  expect(ok).toEqual({ ok: true, id: "1735390000000-abcd1234" });
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/report",
    expect.objectContaining({
      method: "POST",
      headers: { "Content-Type": "application/json" },
    }),
  );
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body.note).toBe("fog looked wrong");
  expect(body.report.state.room).toEqual({ view: "player" });

  fetchMock.mockResolvedValueOnce(new Response("bad", { status: 500 }));
  const err = await submitBugReport("");
  expect(err).toEqual({ ok: false, error: "HTTP 500" });

  vi.unstubAllGlobals();
});
