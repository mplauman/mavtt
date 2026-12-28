# Reporting bugs

If something breaks or looks weird, you can send a report straight to the game
server in a couple of clicks.

## When something looks weird

1. Hover your mouse over the **`?`** button in the left toolbar and click
   **Report an issue**.
2. (Optional) Type a quick note about what you were doing.
3. Click **Save report**.

## When a red error bar pops up

1. Click **Report issue** in the bar at the top of the screen.
2. If that fails, click **Copy debug info** and send it to the host.

## If nothing on the page responds

1. Right-click anywhere on the page and click **Inspect** (or press **`F12`**),
   then click the **Console** tab.
2. In Chrome, Edge, or Brave, type `copy(__mavttDebug())` and press **Enter**,
   then paste it into chat for the host.
3. In Firefox or Safari, type `JSON.stringify(__mavttDebug(), null, 2)` and
   press **Enter**, then copy and paste the text it prints (Firefox may ask you
   to type `allow pasting` first).
4. If there is red error text in the Console tab, a screenshot or copy-paste of
   that helps too.

---

*For the host: saved reports are stored in `DATA_DIR/reports/` (keeping the 100
most recent).*
