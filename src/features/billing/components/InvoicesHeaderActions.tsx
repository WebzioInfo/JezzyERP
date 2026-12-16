"use client";

import React, { useState } from "react";
import { useToast } from "@/context/ToastContext";
import { configureBills, supportsFolders } from "../utils/billDownloads";
import { Plus, Download, FolderDown } from "lucide-react";
import Link from "next/link";
import { Button } from "@/ui/core/Button";
import { BulkExportModal } from "./BulkExportModal";

export function InvoicesHeaderActions() {
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  const menu = React.useRef<HTMLDetailsElement>(null);
  const { success, error } = useToast();
  const available = React.useSyncExternalStore(() => () => {}, supportsFolders, () => false);
  async function configure(browserOnly: boolean) {
    try {
      success(await configureBills(browserOnly));
      if (menu.current) menu.current.open = false;
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        error("Could not open Bills. Choose a writable folder or use browser downloads.");
      }
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        {available && (
          <details ref={menu} className="relative" onKeyDown={e => { if (e.key === "Escape") e.currentTarget.open = false; }}>
            <summary className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <FolderDown size={16} /> Download folder
            </summary>
            <div className="absolute left-0 sm:left-auto sm:right-0 z-30 mt-2 w-64 rounded-xl border bg-white p-3 text-sm shadow-lg">
              <p className="mb-2 text-slate-600">Choose a location for invoice PDFs and ZIPs. We’ll create Bills inside it if needed.</p>
              <button type="button" className="w-full rounded-lg bg-slate-900 p-2 text-white" onClick={() => configure(false)}>Choose location</button>
              <button type="button" className="mt-1 w-full rounded-lg p-2 hover:bg-slate-100" onClick={() => configure(true)}>Browser downloads</button>
            </div>
          </details>
        )}
        <Button
          variant="outline"
          size="md"
          onClick={() => setIsExportModalOpen(true)}
        >
          <Download className="w-4 h-4 mr-1.5 text-slate-500" />
          Bulk Export
        </Button>

        <Link href="/invoices/new">
          <Button variant="primary" size="md">
            <Plus className="w-4 h-4 mr-1" />
            New Invoice
          </Button>
        </Link>
      </div>

      <BulkExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
      />
    </>
  );
}
