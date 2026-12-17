import { useEffect, useState } from "react";

/** What a drag on the map does: pan and move tokens, or measure. */
export type Tool = "move" | "ruler";

/** The tool everyone starts with. */
export const DEFAULT_TOOL: Tool = "move";

/** Key that measures while held, whatever tool is chosen. */
export const RULER_KEY = "r";

/** Key that goes back to the default tool. */
export const DEFAULT_TOOL_KEY = "Escape";

/** Whether a key press is meant for a text field rather than a shortcut. */
export const typing = (event: KeyboardEvent) =>
  event.target instanceof HTMLElement &&
  (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName));

const modified = (event: KeyboardEvent) => event.ctrlKey || event.metaKey || event.altKey;

/**
 * The tool chosen in the Tool Dock, and the one in use: the ruler while
 * `RULER_KEY` is held, else the chosen one. `DEFAULT_TOOL_KEY` chooses the
 * default tool again.
 */
export function useTool(): { chosen: Tool; active: Tool; choose: (tool: Tool) => void } {
  const [chosen, choose] = useState<Tool>(DEFAULT_TOOL);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (typing(event) || modified(event)) return;
      if (event.key.toLowerCase() === RULER_KEY) setHeld(true);
      else if (event.key === DEFAULT_TOOL_KEY) choose(DEFAULT_TOOL);
    };
    // Released even with a modifier down, or it could stick.
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === RULER_KEY) setHeld(false);
    };
    // The key's release goes unseen once the window loses focus.
    const onBlur = () => setHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  return { chosen, active: held ? "ruler" : chosen, choose };
}
