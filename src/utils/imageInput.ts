export type MessageContentPart = {
  type: string;
  text?: string;
  image_url?: { url: string };
};

export type MessageContent = string | MessageContentPart[];

export function processImageFile(file: File, maxDim = 1024, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(reader.error?.message || "Failed to read file"));
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onerror = () => reject(new Error("Failed to load image"));
      img.onload = () => {
        try {
          if (file.size < 400_000 && img.width <= maxDim && img.height <= maxDim) {
            resolve(dataUrl);
            return;
          }
          const canvas = document.createElement("canvas");
          const scale = maxDim / Math.max(img.width, img.height);
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            reject(new Error("Canvas 2D context not available"));
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const isPng = file.type === "image/png" || dataUrl.startsWith("data:image/png");
          resolve(isPng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", quality));
        } catch (e: any) {
          reject(new Error(e.message || "Failed to process image"));
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export function getImageFilesFromDataTransfer(files: FileList | DataTransferItemList | null): File[] {
  if (!files) return [];
  const imageFiles: File[] = [];
  for (let i = 0; i < files.length; i++) {
    const item = files[i] as File | DataTransferItem;
    const asFile =
      typeof (item as unknown as DataTransferItem).getAsFile === "function"
        ? (item as unknown as DataTransferItem).getAsFile()
        : (item as File);
    if (asFile && asFile.type.startsWith("image/")) imageFiles.push(asFile);
  }
  return imageFiles;
}

export function buildContentParts(text: string, images?: string[]): MessageContent {
  if (!images || images.length === 0) return text;
  return [
    { type: "text", text },
    ...images.map((url) => ({ type: "image_url", image_url: { url } })),
  ];
}
