// Maps browser keyboard events to Windows virtual-key codes for the live
// desktop input channel.

const PUNCTUATION_KEYS: Record<string, number> = {
  ';': 186,
  '=': 187,
  ',': 188,
  '-': 189,
  '.': 190,
  '/': 191,
  '`': 192,
  '[': 219,
  '\\': 220,
  ']': 221,
  "'": 222,
};

const NAMED_KEYS: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Shift: 16,
  Control: 17,
  Alt: 18,
  Pause: 19,
  CapsLock: 20,
  Escape: 27,
  ' ': 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Insert: 45,
  Delete: 46,
  Meta: 91,
  OS: 91,
  ContextMenu: 93,
  NumLock: 144,
  ScrollLock: 145,
  PrintScreen: 44,
};

for (let i = 1; i <= 12; i += 1) {
  NAMED_KEYS[`F${i}`] = 111 + i;
}

export function virtualKeyForEvent(event: KeyboardEvent): number | null {
  const { key } = event;
  if (!key) return null;
  if (key in NAMED_KEYS) return NAMED_KEYS[key] ?? null;
  if (key.length === 1) {
    const upper = key.toUpperCase();
    if (upper >= 'A' && upper <= 'Z') return upper.charCodeAt(0);
    if (upper >= '0' && upper <= '9') return upper.charCodeAt(0);
    if (key in PUNCTUATION_KEYS) return PUNCTUATION_KEYS[key] ?? null;
  }
  // Legacy fallback for keys that are not in the tables above. The browser
  // keyCode values for printable keys match Windows virtual-key codes.
  if (typeof event.keyCode === 'number' && event.keyCode > 0 && event.keyCode <= 255) {
    return event.keyCode;
  }
  return null;
}
