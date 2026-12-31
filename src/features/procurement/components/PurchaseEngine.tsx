"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/ui/core/Button";
import { formatCurrency } from "@/utils/financials";
import { CheckCircle2, AlertCircle, Info, ArrowRight } from "lucide-react";
import { useTransactionStore, useTransactionTotals } from "@/lib/store/transactionStore";
import { PurchaseDetailsCard } from "./PurchaseDetailsCard";
import { TransactionTable } from "@/ui/core/TransactionTable";
import { Card, CardContent } from "@/ui/core/Card";
import { createPurchaseAction, updatePurchaseAction } from "../actions";

interface PurchaseEngineProps {
    vendors: any[];
    products: any[];
    initialData?: any;
}

export function PurchaseEngine({ vendors, products, initialData }: PurchaseEngineProps) {
    const router = useRouter();
    const [isPending, setIsPending] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const store = useTransactionStore();
    const totals = useTransactionTotals();

    // Initialize store
    useEffect(() => {
        const s = useTransactionStore.getState();
        s.reset();
        s.setMode("PURCHASE");
        if (initialData) {
            s.initialize({
                ...initialData,
                invoiceNo: initialData.purchaseNo || initialData.invoiceNo || "",
            });
        }
    }, [initialData]);

    const handleSubmit = async () => {
        setError(null);
        if (!store.entityId) {
            setError("Please select a vendor for this purchase bill.");
            return;
        }
        const vendorBillNo = (store.invoiceNo || "").trim();
        if (!vendorBillNo) {
            setError("Please enter the vendor's invoice / bill number.");
            return;
        }
        if (store.items.length === 0) {
            setError("Add at least one line item to the purchase bill.");
            return;
        }

        setIsPending(true);
        try {
            const payload = {
                vendorId: store.entityId,
                purchaseNo: vendorBillNo,
                invoiceNo: vendorBillNo,
                date: store.date,
                gstType: store.gstType,
                ewayBill: store.ewayBill || undefined,
                ewayBillUrl: store.ewayBillUrl || undefined,
                vehicleNo: store.vehicleNo || undefined,
                notes: store.notes || undefined,
                isFreightCollect: store.isFreightCollect,
                items: store.items,
                subTotal: totals.subTotal,
                taxTotal: totals.taxTotal,
                grandTotal: totals.grandTotal,
            };

            const formData = new FormData();
            Object.entries(payload).forEach(([key, value]) => {
                if (key === "items") {
                    formData.append(key, JSON.stringify(value));
                } else if (value !== undefined) {
                    formData.append(key, String(value));
                }
            });

            if (initialData?.id) {
                await updatePurchaseAction(initialData.id, formData);
            } else {
                await createPurchaseAction(formData);
            }

            router.push("/purchases");
        } catch (err: any) {
            setError(err.message || "Failed to save purchase bill.");
        } finally {
            setIsPending(false);
        }
    };

    return (
        <div className="space-y-6 max-w-6xl mx-auto pb-16">
            {/* Error Notification */}
            {error && (
                <div className="flex items-start gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-700 border border-red-200">
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                        <p className="font-semibold text-xs text-red-800">Validation Error</p>
                        <p className="text-xs text-red-700">{error}</p>
                    </div>
                </div>
            )}

            {/* Step 1: Vendor & Bill Details */}
            <PurchaseDetailsCard vendors={vendors} />

            {/* Step 2: Line Items */}
            <TransactionTable products={products} />

            {/* Summary & Submit */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-7">
                    <Card className="bg-slate-50/70 border-slate-200">
                        <CardContent className="p-5 flex gap-3.5 items-start">
                            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                                <Info className="w-4 h-4" />
                            </div>
                            <div className="space-y-1">
                                <h4 className="text-xs font-semibold text-slate-900">Input Tax Credit (ITC) Note</h4>
                                <p className="text-xs text-slate-500 leading-relaxed">
                                    Enter the exact invoice or bill number issued by the vendor so your purchase
                                    register matches supplier records and GSTR-2B filings.
                                </p>
                            </div>
                        </CardContent>
                    </Card>
                </div>

                <div className="lg:col-span-5 w-full">
                    <Card>
                        <CardContent className="p-5 space-y-4">
                            <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                                Purchase Summary
                            </h4>

                            <div className="space-y-2.5 text-sm">
                                <div className="flex justify-between items-center text-slate-600">
                                    <span className="text-xs">Taxable Value</span>
                                    <span className="font-medium tabular-nums text-slate-900">
                                        {formatCurrency(totals.subTotal)}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center text-slate-600">
                                    <span className="text-xs">Input GST</span>
                                    <span className="font-medium tabular-nums text-emerald-700">
                                        +{formatCurrency(totals.taxTotal)}
                                    </span>
                                </div>
                                {totals.roundOff !== 0 && (
                                    <div className="flex justify-between items-center text-slate-500">
                                        <span className="text-xs">Round Off</span>
                                        <span className="font-medium tabular-nums">
                                            {totals.roundOff > 0 ? "+" : ""}{totals.roundOff.toFixed(2)}
                                        </span>
                                    </div>
                                )}
                            </div>

                            <div className="pt-3 border-t border-slate-200 flex justify-between items-center">
                                <div>
                                    <p className="text-xs font-semibold text-slate-900">Grand Total</p>
                                    <p className="text-[11px] text-slate-400">INR (₹)</p>
                                </div>
                                <p className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                                    {formatCurrency(totals.grandTotal)}
                                </p>
                            </div>

                            <Button
                                className="w-full"
                                variant="primary"
                                size="lg"
                                onClick={handleSubmit}
                                loading={isPending}
                                disabled={isPending || store.items.length === 0 || !store.entityId}
                            >
                                <CheckCircle2 className="w-4 h-4 mr-2" />
                                <span>{initialData?.id ? "Update Purchase Bill" : "Save Purchase Bill"}</span>
                                <ArrowRight className="w-4 h-4 ml-2" />
                            </Button>
                        </CardContent>
                    </Card>
                </div>
            </div>
        </div>
    );
}
