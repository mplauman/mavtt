"use client";

import { useEffect, useState } from "react";

type State =
  | { status: "loading" }
  | { status: "ok"; message: string }
  | { status: "error" };

/** Shows the greeting from the backend's `/api/hello`. */
export function Hello() {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/hello", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        setState({ status: "ok", message: await response.text() });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ status: "error" });
        }
      });
    return () => controller.abort();
  }, []);

  switch (state.status) {
    case "loading":
      return <p>Loading…</p>;
    case "ok":
      return <p>{state.message}</p>;
    case "error":
      return <p role="alert">Could not reach the backend.</p>;
  }
}
