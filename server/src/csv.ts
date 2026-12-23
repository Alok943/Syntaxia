/**
 * Safe RFC 4180 CSV serializer with spreadsheet formula neutralisation.
 * Neutralises cells starting with optional whitespace followed by =, +, -, @, tab, or CR.
 */
const FORMULA_PATTERN = /^[\s\uFEFF]*[=+\-@\t\r]/;

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (FORMULA_PATTERN.test(text)) {
    text = "'" + text;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
