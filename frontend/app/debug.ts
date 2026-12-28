"use client";

import { useCallback, useEffect, useState } from "react";

import { reportUrl } from "./api";

const MAX_EVENTS = 50;
const MAX_ERRORS = 10;

export type DebugEvent = {
  at: string;
  kind: string;
  detail?: Record<string, unknown>;
};

export type DebugError = {
  at: string;
  source: string;
  message: string;
  stack?: string;
  count: number;
};

export type DebugReport = {
  timestamp: string;
  url: string | null;
  userAgent: string | null;
  state: Record<string, unknown>;
  events: DebugEvent[];
  errors: DebugError[];
};

const context: Record<string, unknown> = {};
const events: DebugEvent[] = [];
const errors: DebugError[] = [];
const listeners = new Set<() => void>();

declare global {
  interface Window {
    __mavttDebug?: () => DebugReport;
  }
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function setDebugContext(section: string, value: unknown): void {
  context[section] = value;
}

export function recordDebugEvent(kind: string, detail?: Record<string, unknown>): void {
  events.push({
    at: new Date().toISOString(),
    kind,
    ...(detail ? { detail } : {}),
  });
  if (events.length > MAX_EVENTS) {
    events.splice(0, events.length - MAX_EVENTS);
  }
}

function normalizeError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message || error.name, stack: error.stack };
  }
  if (typeof error === "string") {
    return { message: error };
  }
  try {
    return { message: JSON.stringify(error) };
  } catch {
    return { message: String(error) };
  }
}

export function recordDebugError(error: unknown, source: string = "runtime"): void {
  const { message, stack } = normalizeError(error);
  const last = errors[errors.length - 1];
  if (last && last.source === source && last.message === message) {
    last.count += 1;
    last.at = new Date().toISOString();
    return;
  }
  const entry: DebugError = {
    at: new Date().toISOString(),
    source,
    message,
    ...(stack ? { stack } : {}),
    count: 1,
  };
  errors.push(entry);
  if (errors.length > MAX_ERRORS) {
    errors.splice(0, errors.length - MAX_ERRORS);
  }
  console.error("[mavtt] debug snapshot", entry, getDebugReport());
  notify();
}

export function getDebugReport(): DebugReport {
  return {
    timestamp: new Date().toISOString(),
    url: typeof window !== "undefined" ? window.location.href : null,
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
    state: { ...context },
    events: [...events],
    errors: [...errors],
  };
}

export function clearDebugState(): void {
  for (const key of Object.keys(context)) delete context[key];
  events.length = 0;
  errors.length = 0;
  notify();
}

export type ReportStatus = "idle" | "sending" | { savedId: string } | { error: string };

export async function submitBugReport(
  note = "",
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const response = await fetch(reportUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note, report: getDebugReport() }),
    });
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }
    const data = (await response.json()) as { id?: unknown };
    if (typeof data?.id !== "string" || !data.id) {
      return { ok: false, error: "Invalid server response" };
    }
    return { ok: true, id: data.id };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Exposes `window.__mavttDebug()` and listens for uncaught window errors /
 * unhandled rejections so users can save or copy a diagnostic report when rendering fails.
 */
export function useDebugDiagnostics() {
  const [errorCount, setErrorCount] = useState(0);
  const [dismissedAt, setDismissedAt] = useState(0);
  const [copied, setCopied] = useState(false);
  const [reportStatus, setReportStatus] = useState<ReportStatus>("idle");

  useEffect(() => {
    window.__mavttDebug = getDebugReport;

    const onError = () => {
      setErrorCount(errors.length);
      setReportStatus("idle");
    };
    listeners.add(onError);

    const onWindowError = (event: ErrorEvent) => {
      recordDebugError(event.error ?? event.message, "window.error");
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      recordDebugError(event.reason, "unhandledrejection");
    };
    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);

    return () => {
      listeners.delete(onError);
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
      if (window.__mavttDebug === getDebugReport) {
        delete window.__mavttDebug;
      }
    };
  }, []);

  const copyReport = useCallback(async () => {
    const json = JSON.stringify(getDebugReport(), null, 2);
    try {
      await navigator.clipboard?.writeText(json);
      setCopied(true);
    } catch {
      console.info("[mavtt] debug report:\n" + json);
    }
  }, []);

  const submitReport = useCallback(async (note = "") => {
    setReportStatus("sending");
    const res = await submitBugReport(note);
    setReportStatus(res.ok ? { savedId: res.id } : { error: res.error });
    return res;
  }, []);

  const dismissError = useCallback(() => {
    setDismissedAt(errorCount);
    setCopied(false);
    setReportStatus("idle");
  }, [errorCount]);

  return {
    hasError: errorCount > dismissedAt,
    copied,
    reportStatus,
    copyReport,
    submitReport,
    dismissError,
  };
}
