import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Download, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PreviewCell, PreviewRun, PreviewSheet, WorkbookPreview } from "@/lib/eventTemplate/preview";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  preview: WorkbookPreview | null;
  loading?: boolean;
  error?: string | null;
  warnings?: string[];
  onDownload?: () => void;
}

const prefix = (sizes: number[]) => sizes.reduce<number[]>((acc, s) => [...acc, acc[acc.length - 1] + s], [0]);

const FONT_FALLBACK = ", Cambria, 'Times New Roman', serif";

function runStyle(run: PreviewRun, base: PreviewCell["font"]): CSSProperties {
  const decoration = [run.underline ?? base.underline ? "underline" : "", run.strike ?? base.strike ? "line-through" : ""].filter(Boolean).join(" ");
  return {
    fontWeight: run.bold ?? base.bold ? 700 : 400,
    fontStyle: run.italic ?? base.italic ? "italic" : undefined,
    textDecoration: decoration || undefined,
    color: run.color ?? base.color,
    fontSize: run.sizePx ?? base.sizePx,
    fontFamily: run.font ? `'${run.font}'${FONT_FALLBACK}` : undefined,
  };
}

function SheetCell({ cell, x, y, w, h }: { cell: PreviewCell; x: number; y: number; w: number; h: number }) {
  const border = (b?: { style: string; color: string }) => (b ? `${b.style} ${b.color}` : undefined);
  const hasText = cell.runs.some((r) => r.text);
  const overflow = hasText && !cell.wrap && cell.colSpan === 1 && cell.rowSpan === 1 && !cell.rotate;
  const justify = cell.hAlign === "center" ? "center" : cell.hAlign === "right" ? "flex-end" : "flex-start";
  const outer: CSSProperties = {
    position: "absolute",
    left: x,
    top: y,
    width: w,
    height: h,
    background: cell.fill,
    borderTop: border(cell.border.top),
    borderRight: border(cell.border.right),
    borderBottom: border(cell.border.bottom),
    borderLeft: border(cell.border.left),
    boxSizing: "border-box",
    display: "flex",
    alignItems: cell.vAlign === "center" ? "center" : cell.vAlign === "top" ? "flex-start" : "flex-end",
    justifyContent: justify,
    overflow: overflow ? "visible" : "hidden",
    zIndex: hasText ? 2 : 1,
    fontFamily: `'${cell.font.font}'${FONT_FALLBACK}`,
    fontSize: cell.font.sizePx,
    color: cell.font.color,
    lineHeight: 1.2,
    paddingLeft: 2 + (cell.indent ?? 0) * 9,
    paddingRight: 2,
  };
  const text: CSSProperties = {
    whiteSpace: cell.wrap ? "pre-wrap" : "pre",
    textAlign: cell.hAlign,
    wordBreak: cell.wrap ? "break-word" : undefined,
    width: cell.wrap ? "100%" : undefined,
    transform: cell.rotate ? `rotate(${-cell.rotate}deg)` : undefined,
    flexShrink: 0,
  };
  return (
    <div style={outer}>
      {hasText && (
        <span style={text}>
          {cell.runs.map((run, i) => <span key={i} style={runStyle(run, cell.font)}>{run.text}</span>)}
        </span>
      )}
    </div>
  );
}

function SheetView({ sheet, urls, zoom }: { sheet: PreviewSheet; urls: Map<string, string>; zoom: number }) {
  const xs = useMemo(() => prefix(sheet.colWidths), [sheet]);
  const ys = useMemo(() => prefix(sheet.rowHeights), [sheet]);
  const width = xs[xs.length - 1];
  const height = ys[ys.length - 1];
  return (
    <div style={{ width: width * zoom, height: height * zoom }}>
      <div style={{ position: "relative", width, height, transform: `scale(${zoom})`, transformOrigin: "0 0", background: "#fff" }}>
        {sheet.gridLines && (
          <svg width={width} height={height} style={{ position: "absolute", inset: 0 }} aria-hidden>
            {xs.slice(1).map((x, i) => sheet.colWidths[i] > 0 && <line key={`c${i}`} x1={x - 0.5} x2={x - 0.5} y1={0} y2={height} stroke="#e2e2e2" />)}
            {ys.slice(1).map((y, i) => sheet.rowHeights[i] > 0 && <line key={`r${i}`} y1={y - 0.5} y2={y - 0.5} x1={0} x2={width} stroke="#e2e2e2" />)}
          </svg>
        )}
        {sheet.cells.map((cell) => {
          const x = xs[cell.col - 1];
          const y = ys[cell.row - 1];
          const w = xs[cell.col - 1 + cell.colSpan] - x;
          const h = ys[cell.row - 1 + cell.rowSpan] - y;
          if (w <= 0 || h <= 0) return null;
          return <SheetCell key={`${cell.row}:${cell.col}`} cell={cell} x={x} y={y} w={w} h={h} />;
        })}
        {sheet.images.map((img, i) => {
          const src = urls.get(img.media);
          return src ? (
            <img key={i} src={src} alt="" draggable={false} style={{ position: "absolute", left: img.x, top: img.y, width: img.w, height: img.h, zIndex: 3, pointerEvents: "none" }} />
          ) : null;
        })}
      </div>
    </div>
  );
}

/** Mostra o documento como ele sai no Excel, com uma aba por seção (abas embaixo, como na planilha). */
export function WorkbookPreviewDialog({ open, onOpenChange, title, preview, loading, error, warnings, onDownload }: Props) {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(0.8);

  const urls = useMemo(() => {
    const map = new Map<string, string>();
    for (const [path, m] of preview?.media ?? []) map.set(path, URL.createObjectURL(new Blob([m.data], { type: m.type })));
    return map;
  }, [preview]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  useEffect(() => setActive(0), [preview]);

  const sheet = preview?.sheets[active];
  const step = (d: number) => setZoom((z) => Math.min(2, Math.max(0.3, Math.round((z + d) * 10) / 10)));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[92vh] max-w-[96vw] flex-col gap-2 p-3">
        <DialogHeader className="flex-row items-center gap-3 space-y-0 pr-8">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-base">Pré-visualização · {title}</DialogTitle>
            <DialogDescription className="text-xs">
              {loading ? "Gerando a planilha..." : preview ? `${preview.sheets.length} aba(s), como no arquivo exportado.` : " "}
              {warnings && warnings.length > 0 && ` ${warnings.length} aviso(s): ${warnings.slice(0, 2).join("; ")}`}
            </DialogDescription>
          </div>
          <div className="flex items-center gap-1">
            <Button size="icon" variant="ghost" className="h-7 w-7" title="Diminuir" onClick={() => step(-0.1)}><Minus className="h-4 w-4" /></Button>
            <span className="w-12 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
            <Button size="icon" variant="ghost" className="h-7 w-7" title="Aumentar" onClick={() => step(0.1)}><Plus className="h-4 w-4" /></Button>
            {onDownload && <Button size="sm" variant="outline" className="ml-2 gap-1" disabled={!preview} onClick={onDownload}><Download className="h-4 w-4" /> Exportar .xlsx</Button>}
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto rounded border bg-white">
          {loading && <p className="p-6 text-sm text-muted-foreground">Gerando a pré-visualização...</p>}
          {error && <p className="p-6 text-sm text-destructive">{error}</p>}
          {!loading && !error && sheet && <SheetView sheet={sheet} urls={urls} zoom={zoom} />}
        </div>
        {preview && preview.sheets.length > 0 && (
          <div className="flex gap-0.5 overflow-x-auto border-t pt-1" role="tablist">
            {preview.sheets.map((s, i) => (
              <button
                key={s.name}
                role="tab"
                aria-selected={i === active}
                onClick={() => setActive(i)}
                className={`shrink-0 whitespace-nowrap rounded-b px-3 py-1 text-xs ${i === active ? "bg-background font-semibold text-green-700 shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-muted"}`}
                style={s.tabColor ? { borderBottom: `3px solid ${s.tabColor}` } : undefined}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
