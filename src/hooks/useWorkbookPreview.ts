import { useCallback, useState } from "react";
import { buildPreview, type WorkbookPreview } from "@/lib/eventTemplate/preview";
import { downloadBlob } from "@/lib/eventTemplate/browserImages";

interface GeneratedWorkbook {
  data: ArrayBuffer;
  fileName: string;
  warnings: string[];
}

export interface WorkbookPreviewState {
  open: boolean;
  title: string;
  preview: WorkbookPreview | null;
  loading: boolean;
  error: string | null;
  warnings: string[];
  file: GeneratedWorkbook | null;
}

const CLOSED: WorkbookPreviewState = { open: false, title: "", preview: null, loading: false, error: null, warnings: [], file: null };

/** Gera a planilha (mesmo caminho da exportação) e guarda a pré-visualização das abas. */
export function useWorkbookPreview() {
  const [state, setState] = useState<WorkbookPreviewState>(CLOSED);

  const show = useCallback(async (title: string, generate: () => Promise<GeneratedWorkbook>, notes: string[] = []) => {
    setState({ ...CLOSED, open: true, title, loading: true });
    try {
      const file = await generate();
      const preview = await buildPreview(file.data);
      setState((s) => (s.open ? { ...s, loading: false, preview, file, warnings: [...notes, ...file.warnings] } : s));
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : "Falha ao gerar a pré-visualização" }));
    }
  }, []);

  const setOpen = useCallback((open: boolean) => setState((s) => (open ? { ...s, open } : CLOSED)), []);
  const download = useCallback(() => state.file && downloadBlob(state.file.data, state.file.fileName), [state.file]);

  return { state, show, setOpen, download };
}
