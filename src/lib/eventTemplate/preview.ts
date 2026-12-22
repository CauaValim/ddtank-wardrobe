import { NS, SheetGeometry, XlsxPackage, childrenByName, descendants, firstChild, parseRange, parseRef } from "./ooxml";

/**
 * Pré-visualização: lê a planilha gerada pela exportação e descreve cada aba como ela aparece no
 * Excel (larguras, alturas, mesclagens, cores, bordas, textos e imagens), para desenhar na tela.
 */

const EMU_PER_PX = 9525;
const PX_PER_PT = 96 / 72;
/** Limites para abas com estilos aplicados em linhas/colunas inteiras. */
const MAX_ROWS = 400;
const MAX_COLS = 80;

export interface PreviewRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  sizePx?: number;
  font?: string;
}

export interface PreviewBorder {
  style: string;
  color: string;
}

export interface PreviewCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  runs: PreviewRun[];
  fill?: string;
  font: Required<Pick<PreviewRun, "sizePx" | "font" | "color">> & Pick<PreviewRun, "bold" | "italic" | "underline" | "strike">;
  hAlign: "left" | "center" | "right" | "justify";
  vAlign: "top" | "center" | "bottom";
  wrap: boolean;
  rotate?: number;
  indent?: number;
  border: { top?: PreviewBorder; right?: PreviewBorder; bottom?: PreviewBorder; left?: PreviewBorder };
}

export interface PreviewImage {
  /** Caminho da imagem dentro do pacote (xl/media/...). */
  media: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PreviewSheet {
  name: string;
  /** Largura (px) de cada coluna, a partir da coluna 1 (0 = oculta). */
  colWidths: number[];
  rowHeights: number[];
  cells: PreviewCell[];
  images: PreviewImage[];
  gridLines: boolean;
  zoom: number;
  tabColor?: string;
}

export interface WorkbookPreview {
  sheets: PreviewSheet[];
  /** Bytes das imagens usadas, por caminho no pacote. */
  media: Map<string, { data: Uint8Array; type: string }>;
}

// ------------------------------------------------------------------ cores

const INDEXED = [
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
  "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080",
  "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
  "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF",
  "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99",
  "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
  "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
];

function hexToHsl(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (p: number, q: number, t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  let r = l;
  let g = l;
  let b = l;
  if (s !== 0) {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = f(p, q, h + 1 / 3);
    g = f(p, q, h);
    b = f(p, q, h - 1 / 3);
  }
  return [r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Clareia/escurece como o Excel faz com o atributo tint. */
export function applyTint(hex: string, tint: number): string {
  if (!tint) return hex;
  const [h, s, l] = hexToHsl(hex);
  const nl = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  return hslToHex(h, s, Math.min(1, Math.max(0, nl)));
}

function themeColors(theme: Document | null): string[] {
  if (!theme) return ["000000", "FFFFFF", "44546A", "E7E6E6", "4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47", "0563C1", "954F72"];
  const scheme = descendants(theme, "clrScheme")[0];
  const pick = (name: string) => {
    const el = scheme ? firstChild(scheme, name) : null;
    const srgb = el ? firstChild(el, "srgbClr") : null;
    const sys = el ? firstChild(el, "sysClr") : null;
    return (srgb?.getAttribute("val") ?? sys?.getAttribute("lastClr") ?? "000000").toUpperCase();
  };
  // Ordem dos índices "theme" das células: lt1, dk1, lt2, dk2, accent1..6, hlink, folHlink.
  return ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].map(pick);
}

function colorOf(el: Element | null, theme: string[]): string | undefined {
  if (!el || el.getAttribute("auto") === "1") return undefined;
  let hex: string | undefined;
  const rgb = el.getAttribute("rgb");
  const th = el.getAttribute("theme");
  const idx = el.getAttribute("indexed");
  if (rgb) hex = rgb.slice(-6).toUpperCase();
  else if (th != null) hex = theme[Number(th)];
  else if (idx != null) hex = INDEXED[Number(idx)];
  if (!hex) return undefined;
  return `#${applyTint(hex, Number(el.getAttribute("tint") ?? 0))}`;
}

// ------------------------------------------------------------------ estilos

interface FontStyle {
  sizePx: number;
  font: string;
  color: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}

interface CellStyle {
  font: FontStyle;
  fill?: string;
  border: PreviewCell["border"];
  hAlign?: PreviewCell["hAlign"];
  vAlign: PreviewCell["vAlign"];
  wrap: boolean;
  rotate?: number;
  indent?: number;
  numFmt: string;
}

const BUILTIN_FORMATS: Record<number, string> = {
  0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%",
  14: "dd/mm/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM",
  20: "h:mm", 21: "h:mm:ss", 22: "dd/mm/yyyy hh:mm", 49: "@",
};

function fontOf(el: Element | null, theme: string[], base?: FontStyle): FontStyle {
  const val = (name: string) => (el ? firstChild(el, name) : null);
  const flag = (name: string) => {
    const f = val(name);
    return f ? f.getAttribute("val") !== "0" && f.getAttribute("val") !== "false" : undefined;
  };
  const sz = val("sz")?.getAttribute("val");
  const u = val("u");
  return {
    sizePx: sz ? Number(sz) * PX_PER_PT : base?.sizePx ?? 11 * PX_PER_PT,
    font: val("name")?.getAttribute("val") ?? val("rFont")?.getAttribute("val") ?? base?.font ?? "Calibri",
    color: colorOf(val("color"), theme) ?? base?.color ?? "#000000",
    bold: flag("b") ?? base?.bold,
    italic: flag("i") ?? base?.italic,
    underline: u ? u.getAttribute("val") !== "none" : base?.underline,
    strike: flag("strike") ?? base?.strike,
  };
}

const BORDER_CSS: Record<string, string> = {
  thin: "1px solid", hair: "1px dotted", dotted: "1px dotted", dashed: "1px dashed", dashDot: "1px dashed", dashDotDot: "1px dashed",
  medium: "2px solid", mediumDashed: "2px dashed", mediumDashDot: "2px dashed", mediumDashDotDot: "2px dashed", slantDashDot: "2px dashed",
  thick: "3px solid", double: "3px double",
};

function borderSide(el: Element | null, theme: string[]): PreviewBorder | undefined {
  const style = el?.getAttribute("style");
  if (!el || !style || style === "none") return undefined;
  return { style: BORDER_CSS[style] ?? "1px solid", color: colorOf(firstChild(el, "color"), theme) ?? "#000000" };
}

function fillOf(el: Element | null, theme: string[]): string | undefined {
  if (!el) return undefined;
  const pattern = firstChild(el, "patternFill");
  if (pattern) {
    const type = pattern.getAttribute("patternType");
    if (!type || type === "none") return undefined;
    const fg = colorOf(firstChild(pattern, "fgColor"), theme);
    const bg = colorOf(firstChild(pattern, "bgColor"), theme);
    return type === "solid" ? fg ?? bg : fg ?? bg;
  }
  const gradient = firstChild(el, "gradientFill");
  if (gradient) {
    const stops = childrenByName(gradient, "stop").map((s) => colorOf(firstChild(s, "color"), theme)).filter(Boolean) as string[];
    if (stops.length >= 2) return `linear-gradient(${Number(gradient.getAttribute("degree") ?? 0) + 90}deg, ${stops.join(", ")})`;
    return stops[0];
  }
  return undefined;
}

function readStyles(styles: Document | null, theme: string[]): CellStyle[] {
  const fallback: CellStyle = { font: fontOf(null, theme), border: {}, vAlign: "bottom", wrap: false, numFmt: "General" };
  if (!styles) return [fallback];
  const section = (name: string) => descendants(styles, name)[0] ?? null;
  const numFmts = new Map<number, string>();
  for (const n of section("numFmts") ? childrenByName(section("numFmts")!, "numFmt") : []) {
    numFmts.set(Number(n.getAttribute("numFmtId")), n.getAttribute("formatCode") ?? "General");
  }
  const fontEls = section("fonts") ? childrenByName(section("fonts")!, "font") : [];
  const baseFont = fontOf(fontEls[0] ?? null, theme);
  const fonts = fontEls.map((f) => fontOf(f, theme, baseFont));
  const fills = section("fills") ? childrenByName(section("fills")!, "fill").map((f) => fillOf(f, theme)) : [];
  const borders = section("borders")
    ? childrenByName(section("borders")!, "border").map((b) => ({
      top: borderSide(firstChild(b, "top"), theme),
      right: borderSide(firstChild(b, "right") ?? firstChild(b, "end"), theme),
      bottom: borderSide(firstChild(b, "bottom"), theme),
      left: borderSide(firstChild(b, "left") ?? firstChild(b, "start"), theme),
    }))
    : [];
  const xfs = section("cellXfs") ? childrenByName(section("cellXfs")!, "xf") : [];
  if (xfs.length === 0) return [fallback];
  return xfs.map((xf) => {
    const align = firstChild(xf, "alignment");
    const h = align?.getAttribute("horizontal");
    const v = align?.getAttribute("vertical");
    const rot = Number(align?.getAttribute("textRotation") ?? 0);
    const fmtId = Number(xf.getAttribute("numFmtId") ?? 0);
    return {
      font: fonts[Number(xf.getAttribute("fontId") ?? 0)] ?? baseFont,
      fill: fills[Number(xf.getAttribute("fillId") ?? 0)],
      border: borders[Number(xf.getAttribute("borderId") ?? 0)] ?? {},
      hAlign: h === "center" || h === "centerContinuous" || h === "distributed" ? "center" : h === "right" ? "right" : h === "justify" ? "justify" : h === "left" ? "left" : undefined,
      vAlign: v === "center" || v === "distributed" || v === "justify" ? "center" : v === "top" ? "top" : "bottom",
      wrap: align?.getAttribute("wrapText") === "1" || align?.getAttribute("wrapText") === "true" || h === "justify" || v === "justify",
      rotate: rot ? (rot <= 90 ? rot : 90 - rot) : undefined,
      indent: Number(align?.getAttribute("indent") ?? 0) || undefined,
      numFmt: numFmts.get(fmtId) ?? BUILTIN_FORMATS[fmtId] ?? "General",
    } satisfies CellStyle;
  });
}

// ------------------------------------------------------------------ textos e números

function runsOf(si: Element, theme: string[]): PreviewRun[] {
  const rs = childrenByName(si, "r");
  if (rs.length === 0) {
    const t = childrenByName(si, "t").map((x) => x.textContent ?? "").join("");
    return t ? [{ text: t }] : [];
  }
  return rs.map((r) => {
    const rPr = firstChild(r, "rPr");
    const text = childrenByName(r, "t").map((x) => x.textContent ?? "").join("");
    if (!rPr) return { text };
    const f = fontOf(rPr, theme, { sizePx: NaN, font: "", color: "" });
    return {
      text,
      bold: f.bold,
      italic: f.italic,
      underline: f.underline,
      strike: f.strike,
      color: f.color || undefined,
      sizePx: Number.isNaN(f.sizePx) ? undefined : f.sizePx,
      font: f.font || undefined,
    };
  });
}

const pad = (n: number, len = 2) => String(n).padStart(len, "0");

function formatDate(serial: number, code: string): string {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const Y = d.getUTCFullYear();
  const M = d.getUTCMonth() + 1;
  const D = d.getUTCDate();
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const s = d.getUTCSeconds();
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ampm = /AM\/PM/i.test(code);
  return code
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\\(.)/g, "$1")
    .replace(/"([^"]*)"/g, "$1")
    .replace(/yyyy|yy|mmmm|mmm|mm|m|dd|d|hh|h|ss|s|AM\/PM/gi, (tok, offset: number, all: string) => {
      const t = tok.toLowerCase();
      // "m" logo depois de h ou antes de s é minuto.
      const minute = (t === "m" || t === "mm") && (/h+[^a-z]*$/i.test(all.slice(0, offset)) || /^[^a-z]*s/i.test(all.slice(offset + tok.length)));
      if (t === "yyyy") return String(Y);
      if (t === "yy") return pad(Y % 100);
      if (minute) return t === "mm" ? pad(m) : String(m);
      if (t === "mmmm" || t === "mmm") return months[M - 1];
      if (t === "mm") return pad(M);
      if (t === "m") return String(M);
      if (t === "dd") return pad(D);
      if (t === "d") return String(D);
      if (t === "hh" || t === "h") {
        const hour = ampm ? (h % 12 || 12) : h;
        return t === "hh" ? pad(hour) : String(hour);
      }
      if (t === "ss") return pad(s);
      if (t === "s") return String(s);
      return h < 12 ? "AM" : "PM";
    });
}

/** Número como o Excel mostraria com o formato da célula (casos usados nos modelos). */
export function formatNumber(value: number, code: string): string {
  const fmt = (code.split(";")[value < 0 ? 1 : 0] ?? code.split(";")[0]).trim();
  if (!fmt || /^general$/i.test(fmt) || fmt === "@") {
    return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(11)));
  }
  if (/[dmyhs]/i.test(fmt.replace(/"[^"]*"|\[[^\]]*\]/g, "")) && !/[#0]/.test(fmt)) return formatDate(value, fmt);
  const percent = fmt.includes("%");
  const v = Math.abs(percent ? value * 100 : value);
  const decimals = (/\.([0#]+)/.exec(fmt)?.[1].length) ?? 0;
  const grouped = fmt.includes(",");
  const body = v.toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped });
  const literal = (s: string) => s.replace(/"([^"]*)"/g, "$1").replace(/\\(.)/g, "$1").replace(/[_*]./g, "").replace(/\[[^\]]*\]/g, "").replace("%", "");
  const number = /[#0][#0.,]*/.exec(fmt);
  const prefix = number ? literal(fmt.slice(0, number.index)) : "";
  const suffix = number ? literal(fmt.slice(number.index + number[0].length)) : "";
  return `${value < 0 && !code.includes(";") ? "-" : ""}${prefix}${body}${percent ? "%" : ""}${suffix}`;
}

// ------------------------------------------------------------------ desenho (imagens)

interface Xfrm { x: number; y: number; w: number; h: number; chX: number; chY: number; chW: number; chH: number }

function xfrmOf(el: Element | null): Xfrm | null {
  if (!el) return null;
  const off = firstChild(el, "off");
  const ext = firstChild(el, "ext");
  const chOff = firstChild(el, "chOff");
  const chExt = firstChild(el, "chExt");
  const n = (e: Element | null, a: string) => Number(e?.getAttribute(a) ?? 0);
  return {
    x: n(off, "x"), y: n(off, "y"), w: n(ext, "cx"), h: n(ext, "cy"),
    chX: n(chOff, "x"), chY: n(chOff, "y"), chW: n(chExt, "cx") || n(ext, "cx"), chH: n(chExt, "cy") || n(ext, "cy"),
  };
}

const intText = (parent: Element | null, name: string) => Number((parent ? firstChild(parent, name) : null)?.textContent ?? "0");

async function sheetImages(pkg: XlsxPackage, sheetPath: string, sheetDoc: Document, geometry: SheetGeometry): Promise<PreviewImage[]> {
  const drawingEl = descendants(sheetDoc, "drawing")[0];
  if (!drawingEl) return [];
  const rid = drawingEl.getAttributeNS(NS.rel, "id") ?? drawingEl.getAttribute("r:id");
  const drawingPath = (await pkg.rels(sheetPath)).find((r) => r.id === rid)?.path;
  if (!drawingPath || !pkg.has(drawingPath)) return [];
  const doc = await pkg.xml(drawingPath);
  const media = new Map((await pkg.rels(drawingPath)).filter((r) => r.path).map((r) => [r.id, r.path as string]));
  const position = (marker: Element | null) => ({
    x: geometry.x(intText(marker, "col") + 1) + intText(marker, "colOff"),
    y: geometry.y(intText(marker, "row") + 1) + intText(marker, "rowOff"),
  });
  const out: PreviewImage[] = [];

  const visit = (el: Element, box: { x: number; y: number; w: number; h: number }, frame: Xfrm | null) => {
    // Converte coordenadas do filho para a área ocupada pelo grupo/âncora.
    const place = (xf: Xfrm | null) => {
      if (!xf || !frame) return box;
      const sx = frame.chW ? box.w / frame.chW : 1;
      const sy = frame.chH ? box.h / frame.chH : 1;
      return { x: box.x + (xf.x - frame.chX) * sx, y: box.y + (xf.y - frame.chY) * sy, w: xf.w * sx, h: xf.h * sy };
    };
    for (const child of Array.from(el.children)) {
      const name = child.localName;
      if (name === "pic") {
        const blip = descendants(child, "blip")[0];
        const embed = blip?.getAttributeNS(NS.rel, "embed") ?? blip?.getAttribute("r:embed");
        const path = embed ? media.get(embed) : undefined;
        if (!path) continue;
        const spPr = firstChild(child, "spPr");
        const r = place(xfrmOf(spPr ? firstChild(spPr, "xfrm") : null));
        out.push({ media: path, x: r.x / EMU_PER_PX, y: r.y / EMU_PER_PX, w: r.w / EMU_PER_PX, h: r.h / EMU_PER_PX });
      } else if (name === "grpSp") {
        const grpSpPr = firstChild(child, "grpSpPr");
        const xf = xfrmOf(grpSpPr ? firstChild(grpSpPr, "xfrm") : null);
        visit(child, place(xf), xf);
      } else if (name === "AlternateContent") {
        const choice = firstChild(child, "Choice") ?? firstChild(child, "Fallback");
        if (choice) visit(choice, box, frame);
      }
    }
  };

  for (const top of Array.from(doc.documentElement.children)) {
    const anchor = top.localName === "AlternateContent"
      ? descendants(top, "twoCellAnchor")[0] ?? descendants(top, "oneCellAnchor")[0] ?? descendants(top, "absoluteAnchor")[0]
      : top;
    if (!anchor) continue;
    let box: { x: number; y: number; w: number; h: number };
    if (anchor.localName === "absoluteAnchor") {
      const pos = firstChild(anchor, "pos");
      const ext = firstChild(anchor, "ext");
      box = { x: Number(pos?.getAttribute("x") ?? 0), y: Number(pos?.getAttribute("y") ?? 0), w: Number(ext?.getAttribute("cx") ?? 0), h: Number(ext?.getAttribute("cy") ?? 0) };
    } else if (anchor.localName === "twoCellAnchor" || anchor.localName === "oneCellAnchor") {
      const from = position(firstChild(anchor, "from"));
      if (anchor.localName === "twoCellAnchor") {
        const to = position(firstChild(anchor, "to"));
        box = { x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y };
      } else {
        const ext = firstChild(anchor, "ext");
        box = { x: from.x, y: from.y, w: Number(ext?.getAttribute("cx") ?? 0), h: Number(ext?.getAttribute("cy") ?? 0) };
      }
    } else continue;
    if (box.w <= 0 || box.h <= 0) continue;
    visit(anchor, box, null);
  }
  return out;
}

// ------------------------------------------------------------------ abas

/**
 * Imagens EMF (coladas do Windows) não abrem no navegador. Quase sempre elas guardam um bitmap
 * comum dentro de um registro EMR_STRETCHDIBITS: ele é extraído e vira um arquivo BMP.
 */
export function emfToBmp(data: Uint8Array): Uint8Array | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let best: { bmi: Uint8Array; bits: Uint8Array } | null = null;
  let offset = 0;
  while (offset + 8 <= data.length) {
    const type = view.getUint32(offset, true);
    const size = view.getUint32(offset + 4, true);
    if (size < 8 || offset + size > data.length) break;
    if (type === 81 && size >= 80) {
      const offBmi = view.getUint32(offset + 48, true);
      const cbBmi = view.getUint32(offset + 52, true);
      const offBits = view.getUint32(offset + 56, true);
      const cbBits = view.getUint32(offset + 60, true);
      if (cbBmi >= 40 && cbBits > 0 && offBmi + cbBmi <= size && offBits + cbBits <= size && (!best || cbBits > best.bits.length)) {
        best = { bmi: data.subarray(offset + offBmi, offset + offBmi + cbBmi), bits: data.subarray(offset + offBits, offset + offBits + cbBits) };
      }
    }
    if (type === 14) break; // EMR_EOF
    offset += size;
  }
  if (!best) return null;
  const out = new Uint8Array(14 + best.bmi.length + best.bits.length);
  const header = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  header.setUint32(2, out.length, true);
  header.setUint32(10, 14 + best.bmi.length, true);
  out.set(best.bmi, 14);
  out.set(best.bits, 14 + best.bmi.length);
  return out;
}

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml" };

async function readSheet(pkg: XlsxPackage, name: string, path: string, styles: CellStyle[], shared: PreviewRun[][], theme: string[]): Promise<PreviewSheet> {
  const doc = await pkg.xml(path);
  const geometry = new SheetGeometry(doc);
  const view = descendants(doc, "sheetView")[0];
  const tab = descendants(doc, "tabColor")[0] ?? null;

  const merges = descendants(doc, "mergeCell").map((m) => parseRange(m.getAttribute("ref") ?? "A1"));
  const raw = new Map<string, { style: CellStyle; runs: PreviewRun[] }>();
  let lastRow = 1;
  let lastCol = 1;
  const rowStyle = new Map<number, number>();
  for (const row of descendants(doc, "row")) {
    if (row.getAttribute("customFormat") === "1") rowStyle.set(Number(row.getAttribute("r")), Number(row.getAttribute("s") ?? 0));
    for (const c of childrenByName(row, "c")) {
      const pos = parseRef(c.getAttribute("r") ?? "A1");
      if (pos.row > MAX_ROWS || pos.col > MAX_COLS) continue;
      const style = styles[Number(c.getAttribute("s") ?? 0)] ?? styles[0];
      const t = c.getAttribute("t");
      const v = firstChild(c, "v")?.textContent ?? "";
      let runs: PreviewRun[] = [];
      if (t === "s") runs = shared[Number(v)] ?? [];
      else if (t === "inlineStr") {
        const is = firstChild(c, "is");
        runs = is ? runsOf(is, theme) : [];
      } else if (t === "b") runs = v ? [{ text: v === "1" ? "TRUE" : "FALSE" }] : [];
      else if (t === "str" || t === "e") runs = v ? [{ text: v }] : [];
      else if (v !== "") runs = [{ text: formatNumber(Number(v), style.numFmt) }];
      const visible = runs.some((r) => r.text) || style.fill || Object.values(style.border).some(Boolean);
      if (!visible) continue;
      raw.set(`${pos.row}:${pos.col}`, { style, runs });
      lastRow = Math.max(lastRow, pos.row);
      lastCol = Math.max(lastCol, pos.col);
    }
  }
  for (const m of merges) {
    if (m.r1 > MAX_ROWS || m.c1 > MAX_COLS) continue;
    lastRow = Math.max(lastRow, Math.min(m.r2, MAX_ROWS));
    lastCol = Math.max(lastCol, Math.min(m.c2, MAX_COLS));
  }
  const images = await sheetImages(pkg, path, doc, geometry);
  for (const img of images) {
    const at = geometry.cellAt((img.x + img.w) * EMU_PER_PX, (img.y + img.h) * EMU_PER_PX);
    lastRow = Math.max(lastRow, Math.min(at.row, MAX_ROWS));
    lastCol = Math.max(lastCol, Math.min(at.col, MAX_COLS));
  }
  // Uma linha e uma coluna de folga, como a margem que se vê no Excel.
  lastRow = Math.min(lastRow + 1, MAX_ROWS);
  lastCol = Math.min(lastCol + 1, MAX_COLS);

  const colWidths = Array.from({ length: lastCol }, (_, i) => geometry.colEmu(i + 1) / EMU_PER_PX);
  const rowHeights = Array.from({ length: lastRow }, (_, i) => geometry.rowEmu(i + 1) / EMU_PER_PX);

  const covered = new Set<string>();
  const cells: PreviewCell[] = [];
  const toCell = (row: number, col: number, rowSpan: number, colSpan: number, style: CellStyle, runs: PreviewRun[], edges: PreviewCell["border"]): PreviewCell => ({
    row, col, rowSpan, colSpan, runs,
    fill: style.fill,
    font: style.font,
    hAlign: style.hAlign ?? (runs.length && /^-?[\d.,%\s]+$/.test(runs.map((r) => r.text).join("")) ? "right" : "left"),
    vAlign: style.vAlign,
    wrap: style.wrap,
    rotate: style.rotate,
    indent: style.indent,
    border: edges,
  });

  for (const m of merges) {
    if (m.r1 > lastRow || m.c1 > lastCol) continue;
    const r2 = Math.min(m.r2, lastRow);
    const c2 = Math.min(m.c2, lastCol);
    for (let r = m.r1; r <= r2; r += 1) for (let c = m.c1; c <= c2; c += 1) covered.add(`${r}:${c}`);
    const origin = raw.get(`${m.r1}:${m.c1}`);
    const style = origin?.style ?? styles[0];
    const edge = (r: number, c: number, side: keyof PreviewCell["border"]) => raw.get(`${r}:${c}`)?.style.border[side];
    cells.push(toCell(m.r1, m.c1, r2 - m.r1 + 1, c2 - m.c1 + 1, style, origin?.runs ?? [], {
      top: edge(m.r1, m.c1, "top") ?? style.border.top,
      left: edge(m.r1, m.c1, "left") ?? style.border.left,
      right: edge(m.r1, c2, "right") ?? style.border.right,
      bottom: edge(r2, m.c1, "bottom") ?? style.border.bottom,
    }));
  }
  for (const [key, value] of raw) {
    if (covered.has(key)) continue;
    const [row, col] = key.split(":").map(Number);
    if (row > lastRow || col > lastCol) continue;
    cells.push(toCell(row, col, 1, 1, value.style, value.runs, value.style.border));
  }
  // Linhas formatadas inteiras (ex.: faixa colorida) sem células gravadas.
  for (const [row, s] of rowStyle) {
    const style = styles[s];
    if (!style?.fill || row > lastRow) continue;
    for (let col = 1; col <= lastCol; col += 1) {
      const key = `${row}:${col}`;
      if (covered.has(key) || raw.has(key)) continue;
      cells.push(toCell(row, col, 1, 1, style, [], {}));
    }
  }

  return {
    name,
    colWidths,
    rowHeights,
    cells,
    images,
    gridLines: view?.getAttribute("showGridLines") !== "0",
    zoom: Number(view?.getAttribute("zoomScale") ?? 100) / 100,
    tabColor: colorOf(tab, theme),
  };
}

/** Lê todas as abas visíveis do arquivo .xlsx. */
export async function buildPreview(data: ArrayBuffer | Uint8Array): Promise<WorkbookPreview> {
  const pkg = await XlsxPackage.load(data);
  const optional = async (path: string) => (pkg.has(path) ? pkg.xml(path) : null);
  const theme = themeColors(await optional("xl/theme/theme1.xml"));
  const styles = readStyles(await optional("xl/styles.xml"), theme);
  const sst = await optional("xl/sharedStrings.xml");
  const shared = sst ? descendants(sst, "si").map((si) => runsOf(si, theme)) : [];
  const sheets: PreviewSheet[] = [];
  for (const entry of await pkg.sheets()) {
    const state = entry.element.getAttribute("state");
    if (state === "hidden" || state === "veryHidden") continue;
    sheets.push(await readSheet(pkg, entry.name, entry.path, styles, shared, theme));
  }
  const media = new Map<string, { data: Uint8Array; type: string }>();
  for (const path of new Set(sheets.flatMap((s) => s.images.map((i) => i.media)))) {
    const file = pkg.zip.file(path);
    if (!file) continue;
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    const data = await file.async("uint8array");
    if (MIME[ext]) media.set(path, { data, type: MIME[ext] });
    else if (ext === "emf") {
      const bmp = emfToBmp(data);
      if (bmp) media.set(path, { data: bmp, type: "image/bmp" });
    }
  }
  // Imagens sem versão que o navegador consiga mostrar ficam de fora.
  for (const sheet of sheets) sheet.images = sheet.images.filter((i) => media.has(i.media));
  return { sheets, media };
}
