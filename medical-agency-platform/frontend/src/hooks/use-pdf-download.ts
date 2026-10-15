import { useCallback, useState } from "react";
import { downloadPdf, pdfDownloadError, type PdfDownloadRequest } from "@/services/pdf-download.service";

/**
 * Shared download state for the financial document sections. Keeps the
 * downloading flag and the sanitized human-safe error in ONE place so the
 * customer / staff / admin order pages cannot diverge in behavior.
 */
export function usePdfDownload() {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = useCallback(async (request: PdfDownloadRequest) => {
    setError(null);
    setDownloading(true);
    try {
      await downloadPdf(request);
    } catch (err) {
      // downloadPdf already throws a sanitized, human-safe Error; surface that
      // message verbatim. The fallback only guards against non-Error throws
      // (which downloadPdf never does) so the 401/403/404/5xx wording is kept.
      setError(err instanceof Error ? err.message : pdfDownloadError(err));
    } finally {
      setDownloading(false);
    }
  }, []);

  const dismissError = useCallback(() => setError(null), []);

  return { downloading, error, download, dismissError };
}