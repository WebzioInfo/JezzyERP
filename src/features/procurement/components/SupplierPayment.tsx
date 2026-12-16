"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { businessDate } from "@/features/billing/utils/exportDates";
import { formatCurrency } from "@/utils/financials";
import { useToast } from "@/context/ToastContext";

export function SupplierPayment({ vendorId, purchaseId, due }: {
    vendorId: string; purchaseId: string; due: number;
}) {
    const [busy, setBusy] = useState(false);
    const router = useRouter();
    const { success, error } = useToast();
    return (
        <details className="rounded-xl border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer text-sm font-semibold text-slate-900">
                Record supplier payment · {formatCurrency(due)} outstanding
            </summary>
            <form key={due} className="mt-4 grid gap-3 text-sm sm:grid-cols-2 md:grid-cols-4" onSubmit={async event => {
                event.preventDefault();
                if (busy) return;
                const form = new FormData(event.currentTarget);
                setBusy(true);
                try {
                    const res = await fetch("/api/payments", {
                        method: "POST", headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ partyType: "SUPPLIER", vendorId, purchaseId,
                            amount: Number(form.get("amount")), method: form.get("method"),
                            paidAt: form.get("date"), reference: form.get("reference") })
                    });
                    const result = await res.json();
                    if (!res.ok || !result.id) throw new Error(result.error || "Payment could not be recorded.");
                    success("Supplier payment recorded.");
                    router.refresh();
                } catch (err) {
                    error(err instanceof Error ? err.message : "Check payment history before retrying.");
                } finally {
                    setBusy(false);
                }
            }}>
                <label>Amount (₹)<input className="block w-full rounded border p-2" type="number" name="amount" required min="0.01" step="0.01" max={due} defaultValue={due} /></label>
                <label>Paid on<input className="block w-full rounded border p-2" type="date" name="date" required defaultValue={businessDate()} /></label>
                <label>Method<select className="block w-full rounded border p-2" name="method">
                    <option value="BANK_TRANSFER">Bank transfer</option><option>UPI</option>
                    <option value="CASH">Cash</option><option value="CHEQUE">Cheque</option>
                </select></label>
                <label>Reference<input className="block w-full rounded border p-2" name="reference" /></label>
                <button type="submit" disabled={busy} className="rounded bg-slate-900 p-2 font-medium text-white disabled:opacity-50">
                    {busy ? "Recording…" : "Record payment"}
                </button>
            </form>
        </details>
    );
}
