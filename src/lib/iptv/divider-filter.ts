const DIVIDER_PATTERNS: RegExp[] = [
  /^[#=\-~*_+]{3,}\s*\S.*?\S\s*[#=\-~*_+]{3,}$/,
  /^[<>]{2,}.+?[<>]{2,}$/,
  /^[▶◀▸◂►◄]+.+?[▶◀▸◂►◄]+$/,
  /^[─━═]{3,}.+?[─━═]{3,}$/,
  /^\.{3,}.+?\.{3,}$/,
  /^[#=\-~*_+.]{4,}$/,
];

export function isDividerChannel(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return true;
  for (const re of DIVIDER_PATTERNS) {
    if (re.test(trimmed)) return true;
  }
  const symbolRatio = countSymbols(trimmed) / trimmed.length;
  if (symbolRatio > 0.55 && trimmed.length >= 5) return true;
  return false;
}

const NON_ASCII_RE = /[^\x00-\x7f]/;
const SYMBOL_RE = /[^\p{L}\p{M}\p{N}\s]/gu;

function countSymbols(s: string): number {
  if (!NON_ASCII_RE.test(s)) {
    let count = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      const isAlnumOrSpace =
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        (c >= 48 && c <= 57) ||
        c === 32 ||
        c === 9 ||
        c === 10 ||
        c === 13;
      if (!isAlnumOrSpace) count++;
    }
    return count;
  }
  const matches = s.match(SYMBOL_RE);
  return matches ? matches.length : 0;
}

export function filterChannelsForDisplay<T extends { name: string }>(channels: T[]): T[] {
  return channels.filter((c) => !isDividerChannel(c.name));
}
