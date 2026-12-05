import { describe, expect, it } from "vitest";
import { buildXlsx, colName, crc32 } from "../src/lib/xlsx";

const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe("xlsx export", () => {
  it("column names", () => {
    expect([0, 25, 26, 27, 701, 702].map(colName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  });
  it("crc32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("is a ZIP with the workbook parts, escaped text and exact decimal cells", () => {
    const b = buildXlsx("Audit log", ["Name", "Amount"], [["A & <B>", { decimal: "1.337335" }], [null, 7]]);
    expect([...b.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const t = text(b);
    for (const part of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/styles.xml"]) expect(t).toContain(part);
    expect(t).toContain("A &amp; &lt;B&gt;");
    expect(t).toContain('<c r="B2"><v>1.337335</v></c>');
    expect(t).toContain('<c r="B3"><v>7</v></c>');
    expect(t).toContain('<autoFilter ref="A1:B3"/>');
  });
});
