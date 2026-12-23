/**
 * @fileoverview Shared RFC 4180 CSV serializer with spreadsheet formula neutralisation.
 */

const FORMULA_PATTERN = /^[\s\uFEFF]*[=+\-@\t\r]/;

/**
 * @param {unknown} value
 * @returns {string}
 */
export function escapeCsvCell(value) {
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

/**
 * @param {string[]} headers
 * @param {Array<Array<unknown>>} rows
 * @returns {string}
 */
export function buildCsv(headers, rows) {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
