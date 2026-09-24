"use client";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { useMedicine, useMedicineAlternatives, useMedicineVariants } from "@/hooks/use-medicines";
import { MedicineTaxClassificationSection } from "@/components/medicine-tax-classification/medicine-tax-classification";
import { useAuthStore } from "@/store/auth-store";
import type { Medicine } from "@/types/medicine";

const fmtINR = (value: string) =>
  "₹" + Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });

interface MedicineDetailDrawerProps {
  medicineId: number | null;
  onOpenChange: (open: boolean) => void;
}

function RelatedMedicineList({
  title,
  items,
  isLoading,
  note,
}: {
  title: string;
  items: Medicine[] | undefined;
  isLoading: boolean;
  note?: string;
}) {
  return (
    <div>
      <h4 className="text-sm font-semibold mb-2">{title}</h4>
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : note ? (
        <p className="text-xs text-muted-foreground">{note}</p>
      ) : !items || items.length === 0 ? (
        <p className="text-xs text-muted-foreground">None found.</p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.id} className="flex items-center justify-between text-sm border rounded-md px-3 py-2">
              <div>
                <div className="font-medium">{item.name}</div>
                <div className="text-xs text-muted-foreground">{item.manufacturer?.name}</div>
              </div>
              <span className="text-xs text-muted-foreground">
                {item.priceOnRequest ? "On request" : fmtINR(item.mrp)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MedicineDetailDrawer({ medicineId, onOpenChange }: MedicineDetailDrawerProps) {
  const { data: medicine, isLoading } = useMedicine(medicineId);
  const { data: alternatives, isLoading: alternativesLoading } = useMedicineAlternatives(medicineId);
  const { data: variants, isLoading: variantsLoading } = useMedicineVariants(medicineId);
  const role = useAuthStore((s) => s.user?.role);
  const canManageTax = role === "STAFF" || role === "ADMIN";

  return (
    <Sheet open={medicineId !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        {isLoading || !medicine ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <SheetHeader>
              <SheetTitle>{medicine.name}</SheetTitle>
              <SheetDescription>
                {medicine.manufacturer?.name} · {medicine.packForm ?? "—"}
              </SheetDescription>
            </SheetHeader>

            <div className="flex gap-2 mb-6">
              {medicine.isDiscontinued ? (
                <Badge variant="destructive">Discontinued</Badge>
              ) : (
                <Badge variant="success">Active</Badge>
              )}
              {medicine.priceOnRequest && <Badge variant="secondary">Price on request</Badge>}
            </div>

            <div className="grid grid-cols-2 gap-4 mb-6">
              <div>
                <div className="text-xs text-muted-foreground">MRP</div>
                <div className="text-lg font-semibold">
                  {medicine.priceOnRequest ? "—" : fmtINR(medicine.mrp)}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Pack size</div>
                <div className="text-lg font-semibold">{medicine.packSizeRaw}</div>
              </div>
            </div>

            <div className="space-y-3 text-sm mb-6">
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Manufacturer</span>
                <span className="font-medium">{medicine.manufacturer?.name}</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Pack container</span>
                <span className="font-medium">{medicine.packContainer ?? "—"}</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Pack quantity</span>
                <span className="font-medium">
                  {medicine.packQuantity ? `${medicine.packQuantity} ${medicine.packUnit ?? ""}` : "—"}
                </span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Composition</span>
                <span className="font-medium text-right">{medicine.composition1 ?? "—"}</span>
              </div>
              {medicine.composition2 && (
                <div className="flex justify-between border-b pb-2">
                  <span className="text-muted-foreground">Composition (2)</span>
                  <span className="font-medium text-right">{medicine.composition2}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Medicine ID</span>
                <span className="font-medium">#{medicine.id}</span>
              </div>
            </div>

            <div className="space-y-6">
              {canManageTax && <MedicineTaxClassificationSection medicineId={medicine.id} />}
              <RelatedMedicineList
                title="Alternatives (same ingredient + strength, other manufacturers)"
                items={alternatives?.data}
                isLoading={alternativesLoading}
                note={alternatives?.note}
              />
              <RelatedMedicineList
                title="Same-company variants"
                items={variants?.data}
                isLoading={variantsLoading}
                note={variants?.note}
              />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
