import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyTint, buildPreview, formatNumber } from "./preview";

describe("formatNumber", () => {
  it("segue o formato da célula", () => {
    expect(formatNumber(2000, "General")).toBe("2000");
    expect(formatNumber(15000, "#,##0")).toBe("15.000");
    expect(formatNumber(0.25, "0%")).toBe("25%");
    expect(formatNumber(1.5, "0.00")).toBe("1,50");
    expect(formatNumber(46022, "dd/mm/yyyy")).toBe("31/12/2025");
    expect(formatNumber(46022.5, "dd/mm/yyyy hh:mm")).toBe("31/12/2025 12:00");
  });
});

describe("applyTint", () => {
  it("clareia e escurece como o Excel", () => {
    expect(applyTint("000000", 0.5)).toBe("808080");
    expect(applyTint("FFFFFF", -0.5)).toBe("808080");
    expect(applyTint("ED7D31", 0)).toBe("ED7D31");
  });
});

const sample = process.env.PREVIEW_SAMPLE;
describe.skipIf(!sample || !existsSync(sample))("planilha de exemplo", () => {
  it("lê todas as abas com células e imagens", async () => {
    const preview = await buildPreview(readFileSync(sample!));
    for (const s of preview.sheets) {
      console.log(s.name, s.colWidths.length, "col", s.rowHeights.length, "lin", s.cells.length, "células", s.images.length, "imagens");
      expect(s.cells.length).toBeGreaterThan(0);
    }
    const recharge = preview.sheets.find((s) => /Recharge s/.test(s.name))!;
    const text = recharge.cells.map((c) => c.runs.map((r) => r.text).join("")).join("|");
    expect(text).toContain("RECHARGE OF 500 COUPONS");
    expect(recharge.images.length).toBeGreaterThan(20);
  }, 60000);
});
