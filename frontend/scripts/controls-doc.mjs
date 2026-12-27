/**
 * Parses `docs/controls.md` into structured data for the in-app controls dialog.
 * Fails loudly if the `## Keyboard` cheatsheet section or its table is missing.
 */

/** @param {string} line */
function splitTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;
  return trimmed
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

/** @param {string[]} cells */
function isSeparatorRow(cells) {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

/** @param {string[]} lines */
function parseTable(lines) {
  const tableLines = lines.map((line) => line.trim()).filter((line) => line.startsWith("|"));
  if (tableLines.length < 3) return [];
  const header = splitTableRow(tableLines[0]);
  const separator = splitTableRow(tableLines[1]);
  if (!header || !separator || header.length < 2 || !isSeparatorRow(separator)) return [];
  const rows = [];
  for (const line of tableLines.slice(2)) {
    const cells = splitTableRow(line);
    if (!cells || cells.length < 2) continue;
    rows.push({ key: cells[0], action: cells[1] });
  }
  return rows;
}

/** @param {string[]} lines */
function parseBullets(lines) {
  const items = [];
  for (const raw of lines) {
    const match = raw.trim().match(/^-\s+\*\*(.+?)\*\*\s*(?:[—–-]|:\s*)\s*(.+)$/);
    if (match) {
      items.push({ label: match[1].trim(), action: match[2].trim() });
      continue;
    }
    const plain = raw.trim().match(/^-\s+(.+)$/);
    if (plain) items.push({ label: plain[1].trim(), action: "" });
  }
  return items;
}

/** @param {string} markdown */
export function parseControlsDoc(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let title = "Controls";
  /** @type {Map<string, string[]>} */
  const sections = new Map();
  let current = null;

  for (const line of lines) {
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && sections.size === 0 && current === null) {
      title = h1[1].trim();
      continue;
    }
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      current = h2[1].trim();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (current !== null) sections.get(current).push(line);
  }

  const keyboardLines = sections.get("Keyboard");
  if (!keyboardLines) {
    throw new Error('docs/controls.md is missing a "## Keyboard" section');
  }
  const keyboard = parseTable(keyboardLines);
  if (keyboard.length === 0) {
    throw new Error('docs/controls.md "## Keyboard" section must contain a non-empty markdown table');
  }

  const otherLines = sections.get("Other") ?? [];
  const other = parseBullets(otherLines);

  return { title, keyboard, other };
}
