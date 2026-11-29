const SOURCE_ID = "[A-Za-z]+_[0-9]+";
const KEEP_UPPER = new Set([
  "DTC",
  "RPM",
  "GPS",
  "VIN",
  "ID",
  "OK",
  "UTC",
  "CSV",
  "JSON",
]);

function formatWord(word: string, first: boolean): string {
  // Received asset IDs and known technical acronyms must not be rewritten.
  if (/[_-]/.test(word) && new RegExp(`^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)+$`).test(word)) {
    return word;
  }
  if (KEEP_UPPER.has(word.toUpperCase())) return word.toUpperCase();
  if (/^[A-Z]{2,}$/.test(word)) {
    const lower = word.toLowerCase();
    return first ? `${lower.charAt(0).toUpperCase()}${lower.slice(1)}` : lower;
  }
  return first ? `${word.charAt(0).toUpperCase()}${word.slice(1)}` : word;
}

/** Convert display text to sentence case without changing received IDs. */
export function sentenceCase(value: string): string {
  const text = value.trim();
  if (!text) return "";
  let first = true;
  return text
    .split(/(\s+)/)
    .map((part) => {
      if (!/\S/.test(part)) return part;
      const formatted = formatWord(part, first);
      first = false;
      return formatted;
    })
    .join("");
}

/**
 * Older context alerts embedded the source asset in the message. The audit UI
 * always renders source in its own row, so remove the inline duplicate.
 */
export function cleanHistoryMessage(
  message: string | null | undefined,
  sourceAssetId?: string | null,
): string {
  let text = String(message ?? "").trim();
  if (!text) return "";

  const id = sourceAssetId
    ? sourceAssetId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    : SOURCE_ID;
  text = text
    .replace(new RegExp(`\\s*·\\s*source\\s+${id}\\s*$`, "i"), "")
    .replace(new RegExp(`\\s*Source asset\\s+${id}\\s*[;.]?`, "gi"), " ")
    .replace(new RegExp(`\\s*source\\s+${id}\\s*`, "gi"), " ");

  return text
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/^[,;:]\s*/, "")
    .trim();
}
