# Reporting bugs

If something breaks or looks wrong in a session, you can save a diagnostic
report straight to the server without opening DevTools:

- **If the map crashes or loses WebGL**: click **Report issue** in the alert
  at the top of the screen. If the server is unreachable, click **Copy debug
  info** and paste it to the host.
- **For visual glitches or stuck tools**: hover `?` in the Tool Dock and
  click **Report an issue** (or press `?` and click **Report an issue** at
  the bottom of the Controls dialog), add a short note on what you did, and
  click **Save report**.

## DevTools fallback

If the page won't respond or you want to inspect the report yourself:

1. Open DevTools (`F12`, or `Ctrl+Shift+I` / `Cmd+Option+I`) → **Console**.
2. Run `copy(__mavttDebug())` in Chrome/Edge/Brave (or
   `JSON.stringify(__mavttDebug(), null, 2)` in Firefox/Safari) and paste the
   output to the host.

Production builds include browser source maps, so console stack traces also
show the original TypeScript file and line numbers.

## Where reports are saved

The backend stores submitted reports as JSON files under `DATA_DIR/reports/`
(keeping the 100 most recent reports), each with the submission timestamp,
optional note, room/canvas state snapshot, recent client transitions, and any
uncaught errors.
