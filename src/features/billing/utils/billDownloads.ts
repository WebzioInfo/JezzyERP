type Folder = FileSystemDirectoryHandle & {
    requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
};
type Picker = (options: { mode: "readwrite"; startIn: "downloads" }) => Promise<Folder>;

export const supportsFolders = () => typeof window !== "undefined" && "showDirectoryPicker" in window;
let current: Folder | null | undefined;

// Handles can be structured-cloned into IndexedDB, unlike localStorage.
async function preference(value?: Folder | null): Promise<Folder | null | undefined> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("jezzy-bill-downloads", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("settings");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => resolve(open.result);
    });
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction("settings", value === undefined ? "readonly" : "readwrite");
            const store = tx.objectStore("settings");
            const request = value === undefined ? store.get("parent") : store.put(value, "parent");
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error);
        });
    } finally {
        db.close();
    }
}

async function bills(parent: Folder) {
    return parent.name === "Bills" ? parent : parent.getDirectoryHandle("Bills", { create: true });
}

export async function configureBills(browserOnly = false) {
    const parent = browserOnly ? null : await (window as unknown as { showDirectoryPicker: Picker })
        .showDirectoryPicker({ mode: "readwrite", startIn: "downloads" });
    if (parent) await bills(parent);
    current = parent;
    const saved = await preference(parent).then(() => true, () => false);
    return (parent ? "Invoice downloads will save to Bills." : "Using browser downloads.") +
        (saved ? "" : " Applies to this tab only.");
}

async function destination() {
    if (!supportsFolders()) return null;
    if (current === undefined) current = await preference().catch(() => undefined);
    if (current === undefined) await configureBills();
    if (!current) return null;
    if (await current.requestPermission({ mode: "readwrite" }) !== "granted") {
        throw new Error("Folder access denied");
    }
    return bills(current);
}

export async function saveCopy(folder: FileSystemDirectoryHandle, name: string, data: Blob) {
    for (let i = 0; ; i++) {
        const candidate = i ? name.replace(/\.(pdf|zip)$/i, ` (${i}).$1`) : name;
        try {
            await folder.getFileHandle(candidate);
            continue;
        } catch (err) {
            if (!(err instanceof DOMException && err.name === "NotFoundError")) throw err;
        }
        const file = await folder.getFileHandle(candidate, { create: true });
        const writer = await file.createWritable();
        await writer.write(data);
        await writer.close();
        return candidate;
    }
}

export async function downloadBills(payload: { invoiceId: string } | { invoiceIds: string[]; format: string } |
    { range: string; startDate: string; endDate: string; clientId: string; status: string; gstType: string; format: string }) {
    // Request access while the click still has user activation, before fetching.
    let fallback = false;
    const folder = await destination().catch((err) => {
        if (err?.name === "AbortError") throw new Error("Folder selection cancelled. Choose Browser downloads to skip folder setup.");
        fallback = true;
        return null;
    });
    const pdf = "invoiceId" in payload;
    const response = await fetch(pdf ? "/api/invoices/download" : "/api/invoices/export", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    });
    const name = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/i)?.[1];
    if (!response.ok || !name || !name.endsWith(pdf ? ".pdf" : ".zip") ||
        !response.headers.get("content-type")?.startsWith(pdf ? "application/pdf" : "application/zip")) {
        throw new Error("Could not download the document. Check your session and try again.");
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("Received an empty document.");
    const notice = !pdf ? " Check EXPORT_SUMMARY.txt for missing files." :
        response.headers.get("X-EwayBill-Merged") === "false" ? " E-way bill attachment missing." : "";
    if (folder) {
        try {
            const save = () => saveCopy(folder, name, blob);
            const copy = navigator.locks ? await navigator.locks.request("jezzy-bills", save) : await save();
            return `Saved Bills/${copy}.${notice}`;
        } catch {
            fallback = true;
        }
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    return (fallback ? "Bills unavailable. " : "") + "Browser download started." + notice;
}
