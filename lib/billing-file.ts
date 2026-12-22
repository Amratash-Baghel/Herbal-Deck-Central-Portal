export const invoiceId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const billingExtensions: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export async function billingFileProblem(file: File): Promise<string | null> {
  if (!file.size || file.size > 6 * 1024 * 1024)
    return "Choose a nonempty file up to 6 MB.";
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const starts = (...signature: number[]) =>
    signature.every((v, i) => bytes[i] === v);
  const valid =
    (file.type === "application/pdf" && starts(37, 80, 68, 70, 45)) ||
    (file.type === "image/png" && starts(137, 80, 78, 71, 13, 10, 26, 10)) ||
    (file.type === "image/jpeg" && starts(255, 216, 255)) ||
    (file.type === "image/webp" &&
      starts(82, 73, 70, 70) &&
      String.fromCharCode(...bytes.slice(8)) === "WEBP");
  return valid ? null : "Choose a PDF, PNG, JPEG or WebP file.";
}
