"use client";

import { useState } from "react";
import { History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useTraceabilityMovements } from "@/hooks/use-traceability";
import {
  MOVEMENT_EVENT_META,
  fmtDateTime,
} from "@/components/traceability/traceability-format";

interface MovementTimelineProps {
  batchId: number;
}

/**
 * The append-only movement trail behind a batch's quantities, newest first.
 * Each entry is labelled by the explicit reason it was written (the movement
 * `source`), never inferred from a reference prefix.
 */
export function MovementTimeline({ batchId }: MovementTimelineProps) {
  const [page, setPage] = useState(1);
  const { data, isLoading, isError } = useTraceabilityMovements(batchId, {
    page,
    pageSize: 10,
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <History size={14} className="text-muted-foreground" />
        <h3 className="text-sm font-semibold">Movement trail</h3>
        {data && (
          <span className="text-xs text-muted-foreground ml-auto">
            {data.meta.total} record{data.meta.total !== 1 ? "s" : ""}
          </span>
        )}
      </div>

      {isError && (
        <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive">
          Couldn&apos;t load the movement trail.
        </div>
      )}

      {isLoading && (
        <div className="space-y-2">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-12 bg-muted rounded animate-pulse" />
          ))}
        </div>
      )}

      {!isLoading && !isError && data?.data.length === 0 && (
        <div className="rounded-lg border border-dashed py-6 text-center text-sm text-muted-foreground">
          No movements recorded for this batch.
        </div>
      )}

      {!isLoading && !isError && data && data.data.length > 0 && (
        <ol className="space-y-2">
          {data.data.map((m) => {
            const meta = MOVEMENT_EVENT_META[m.event];
            return (
              <li key={m.id} className="rounded-md border px-3 py-2 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant={meta.variant}>{meta.label}</Badge>
                  <span
                    className={
                      m.direction === "IN"
                        ? "text-emerald-600 dark:text-emerald-400 text-sm font-medium"
                        : "text-destructive text-sm font-medium"
                    }
                  >
                    {m.delta > 0 ? `+${m.delta}` : m.delta}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {m.quantityBefore} → {m.quantityAfter}
                  </span>
                  <span className="text-xs text-muted-foreground ml-auto">
                    {fmtDateTime(m.at)}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3">
                  {m.referenceLabel && (
                    <span className="font-mono">Ref {m.referenceLabel}</span>
                  )}
                  {m.performedBy && <span>By {m.performedBy}</span>}
                  {m.notes && <span>{m.notes}</span>}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {data && data.meta.totalPages > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            Page {data.meta.page} of {data.meta.totalPages}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => p + 1)}
              disabled={page >= data.meta.totalPages}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
