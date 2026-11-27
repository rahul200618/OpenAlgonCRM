import { sanitizeCsvCell } from "@/lib/security";
import type { ChartDataPoint } from "./types";

export function generateCSV(data: ChartDataPoint[], headers: string[]): string {
  const headerRow = headers.map((header) => sanitizeCsvCell(header)).join(",");
  if (data.length === 0) return headerRow;
  const rows = data.map((row) =>
    [sanitizeCsvCell(row.name), sanitizeCsvCell(row.Number)].join(",")
  );
  return [headerRow, ...rows].join("\n");
}
