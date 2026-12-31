"use client";

import { useState } from "react";
import { Card, CardContent } from "@/ui/core/Card";
import { Input } from "@/ui/core/Input";
import {
    Building2,
    Calendar,
    ShieldCheck,
    Truck,
    Hash,
    FileText,
    CloudUpload,
    Loader2
} from "lucide-react";
import { useTransactionStore } from "@/lib/store/transactionStore";
import { cn } from "@/utils";

interface PurchaseDetailsCardProps {
    vendors?: any[];
    purchase?: any;
}

export function PurchaseDetailsCard({
    vendors,
    purchase
}: PurchaseDetailsCardProps) {
    const isViewOnly = !!purchase;
    const store = useTransactionStore();
    const setField = store.setField;
    const setEntityId = store.setEntityId;
    const [isUploading, setIsUploading] = useState(false);

    const vendorName = purchase?.vendor?.name || "N/A";
    const billNumber = purchase?.purchaseNo || purchase?.invoiceNo || "N/A";
    const gstTypeLabel = purchase?.gstType === "CGST_SGST" ? "Intra-State (CGST + SGST)" : "Inter-State (IGST)";

    return (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Primary Details */}
            <Card className="lg:col-span-2">
                <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-slate-900 flex items-center justify-center">
                            <Building2 className="w-3.5 h-3.5 text-white" />
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900">
                            {isViewOnly ? "Purchase Bill Details" : "Vendor & Bill Details"}
                        </h3>
                    </div>
                    {isViewOnly && (
                        <span className="text-[11px] font-mono text-slate-400">
                            ID: {purchase.id.slice(-8)}
                        </span>
                    )}
                </div>

                <CardContent className="p-5 space-y-5">
                    {/* Vendor Selection / Display */}
                    <div className="space-y-1.5">
                        <label className="text-xs font-medium text-slate-700 block">
                            Vendor / Supplier
                        </label>
                        {isViewOnly ? (
                            <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200 flex items-center gap-3">
                                <div className="w-9 h-9 rounded-lg bg-white flex items-center justify-center text-slate-700 border border-slate-200 shrink-0">
                                    <Building2 size={18} />
                                </div>
                                <div>
                                    <p className="text-sm font-semibold text-slate-900">{vendorName}</p>
                                    <p className="text-[11px] text-slate-500">
                                        GSTIN: {purchase.vendor?.gst || "Unregistered"}
                                    </p>
                                </div>
                            </div>
                        ) : (
                            <select
                                className="flex w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-xs focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 h-10"
                                value={store.entityId}
                                onChange={(e) => setEntityId(e.target.value)}
                            >
                                <option value="" disabled>Select a vendor...</option>
                                {vendors?.map(v => (
                                    <option key={v.id} value={v.id}>
                                        {v.name} {v.gst ? `(${v.gst})` : "(No GST)"}
                                    </option>
                                ))}
                            </select>
                        )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {isViewOnly ? (
                            <>
                                <div className="space-y-1">
                                    <p className="text-xs font-medium text-slate-500">Vendor Bill / Invoice #</p>
                                    <div className="px-3 py-2 bg-slate-50 rounded-lg border border-slate-200 text-sm font-semibold text-slate-900">
                                        {billNumber}
                                    </div>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-xs font-medium text-slate-500">Bill Date</p>
                                    <div className="px-3 py-2 bg-slate-50 rounded-lg border border-slate-200 text-sm font-medium text-slate-900">
                                        {new Date(purchase.date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                                    </div>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-xs font-medium text-slate-500">GST Type</p>
                                    <div className="px-3 py-2 bg-slate-50 rounded-lg border border-slate-200 text-xs font-medium text-slate-700">
                                        {gstTypeLabel}
                                    </div>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="space-y-1">
                                    <Input
                                        label="Vendor Bill / Invoice #"
                                        placeholder="e.g. SUP/2026/001"
                                        value={store.invoiceNo}
                                        onChange={(e) => setField("invoiceNo", e.target.value)}
                                        icon={<FileText size={15} />}
                                        required
                                    />
                                    <p className="text-[11px] text-slate-400">From the supplier&apos;s bill</p>
                                </div>
                                <Input
                                    label="Bill Date"
                                    type="date"
                                    value={store.date}
                                    onChange={(e) => setField("date", e.target.value)}
                                    icon={<Calendar size={15} />}
                                />
                                <div className="space-y-1.5">
                                    <label className="text-xs font-medium text-slate-700 block">GST Protocol</label>
                                    <select
                                        className="flex w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-xs focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 h-10"
                                        value={store.gstType}
                                        onChange={(e) => setField("gstType", e.target.value as any)}
                                    >
                                        <option value="CGST_SGST">Intra-State (CGST + SGST)</option>
                                        <option value="IGST">Inter-State (IGST)</option>
                                    </select>
                                </div>
                            </>
                        )}
                    </div>
                </CardContent>
            </Card>

            {/* Logistics & Notes */}
            <Card>
                <div className="px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
                    <Truck className="w-4 h-4 text-slate-500" />
                    <h3 className="text-sm font-semibold text-slate-900">Logistics & Notes</h3>
                </div>

                <CardContent className="p-5 space-y-4">
                    {isViewOnly ? (
                        <>
                            <div className="space-y-1">
                                <p className="text-xs font-medium text-slate-500">Vehicle Number</p>
                                <div className="px-3 py-2 bg-slate-50 rounded-lg border border-slate-200 text-sm font-medium text-slate-900 uppercase">
                                    {purchase.vehicleNo || "Not recorded"}
                                </div>
                            </div>
                            <div className="space-y-1">
                                <p className="text-xs font-medium text-slate-500">E-Way Bill</p>
                                <div className="px-3 py-2 bg-slate-50 rounded-lg border border-slate-200 text-sm font-medium text-slate-900">
                                    {purchase.ewayBill || "Not recorded"}
                                </div>
                            </div>
                            {purchase.ewayBillUrl && (
                                <a
                                    href={purchase.ewayBillUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center justify-center gap-2 w-full h-10 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-medium hover:bg-emerald-100 transition-colors"
                                >
                                    <CloudUpload className="w-4 h-4" />
                                    <span>View Attached Document</span>
                                </a>
                            )}
                            <div className="space-y-1 pt-1">
                                <p className="text-xs font-medium text-slate-500">Notes</p>
                                <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-200">
                                    {purchase.notes || "No notes recorded."}
                                </p>
                            </div>
                            {purchase.isFreightCollect && (
                                <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium">
                                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                                    <span>Freight Collect</span>
                                </div>
                            )}
                        </>
                    ) : (
                        <>
                            <Input
                                label="Vehicle Registration"
                                placeholder="e.g. KL-10-XX-1234"
                                value={store.vehicleNo}
                                onChange={(e) => setField("vehicleNo", e.target.value)}
                                icon={<Hash size={15} />}
                                className="uppercase"
                            />
                            <Input
                                label="E-Way Bill Number"
                                placeholder="Optional 12-digit number"
                                value={store.ewayBill}
                                onChange={(e) => setField("ewayBill", e.target.value)}
                                icon={<FileText size={15} />}
                            />
                            <div className="space-y-1.5">
                                <label className="text-xs font-medium text-slate-700 block">E-Way Bill Document</label>
                                <label className={cn(
                                    "flex items-center justify-center gap-2 w-full h-10 rounded-lg border border-dashed transition-colors cursor-pointer px-3",
                                    store.ewayBillUrl
                                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                        : "border-slate-300 bg-white hover:bg-slate-50 text-slate-600"
                                )}>
                                    {isUploading ? (
                                        <Loader2 className="w-4 h-4 text-slate-500 animate-spin" />
                                    ) : (
                                        <CloudUpload className="w-4 h-4 text-slate-500" />
                                    )}
                                    <span className="text-xs font-medium truncate">
                                        {isUploading ? "Uploading..." : (store.ewayBillUrl ? "File Attached" : "Attach File (PDF/Image)")}
                                    </span>
                                    <input
                                        type="file"
                                        className="hidden"
                                        accept=".pdf,image/*"
                                        onChange={async (e) => {
                                            const file = e.target.files?.[0];
                                            if (!file) return;
                                            setIsUploading(true);
                                            const formData = new FormData();
                                            formData.append("file", file);
                                            try {
                                                const res = await fetch("/api/upload", { method: "POST", body: formData });
                                                if (!res.ok) throw new Error("Upload failed");
                                                const data = await res.json();
                                                setField("ewayBillUrl", data.url);
                                            } catch (err) {
                                                console.error("Upload Error:", err);
                                                alert("Failed to upload E-Way Bill document.");
                                            } finally {
                                                setIsUploading(false);
                                            }
                                        }}
                                    />
                                </label>
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-xs font-medium text-slate-700 block">Notes</label>
                                <textarea
                                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 shadow-xs focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 min-h-[68px] resize-none"
                                    placeholder="Optional internal notes..."
                                    value={store.notes}
                                    onChange={(e) => setField("notes", e.target.value)}
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => setField("isFreightCollect", !store.isFreightCollect)}
                                className={cn(
                                    "w-full flex items-center gap-2.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer",
                                    store.isFreightCollect
                                        ? "bg-slate-900 border-slate-900 text-white"
                                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                                )}
                            >
                                <ShieldCheck className={cn("w-4 h-4", store.isFreightCollect ? "text-emerald-400" : "text-slate-400")} />
                                <span>Freight Collect</span>
                            </button>
                        </>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
