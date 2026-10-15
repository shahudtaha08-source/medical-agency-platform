"use client";

import { ColumnDef } from "@tanstack/react-table";
import { Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Medicine } from "@/types/medicine";

const fmtINR = (value: string) =>
  "₹" + Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });

export function getMedicineColumns(onView: (medicine: Medicine) => void): ColumnDef<Medicine>[] {
  return [
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
    },
    {
      accessorKey: "manufacturer.name",
      header: "Manufacturer",
      cell: ({ row }) => row.original.manufacturer?.name ?? "—",
    },
    {
      accessorKey: "packForm",
      header: "Form",
      cell: ({ row }) => row.original.packForm ?? "—",
    },
    {
      accessorKey: "mrp",
      header: "MRP",
      cell: ({ row }) =>
        row.original.priceOnRequest ? <Badge variant="secondary">On request</Badge> : fmtINR(row.original.mrp),
    },
    {
      accessorKey: "isDiscontinued",
      header: "Status",
      cell: ({ row }) =>
        row.original.isDiscontinued ? (
          <Badge variant="destructive">Discontinued</Badge>
        ) : (
          <Badge variant="success">Active</Badge>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          className="gap-1"
          onClick={(e) => {
            e.stopPropagation();
            onView(row.original);
          }}
        >
          <Eye size={14} /> View
        </Button>
      ),
    },
  ];
}
