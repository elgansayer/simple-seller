export interface ProcessedPhoto {
  base64Data: string;
  dataUrl: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  originalName: string;
}

const MAX_RAW_FILE_BYTES = 18 * 1024 * 1024;
const MAX_DIMENSION = 1600;

function isHeicFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    file.type === 'image/heic' ||
    file.type === 'image/heif' ||
    lower.endsWith('.heic') ||
    lower.endsWith('.heif')
  );
}

function isSupportedImage(file: File): boolean {
  const lower = file.name.toLowerCase();
  if (
    file.type === 'image/jpeg' ||
    file.type === 'image/png' ||
    file.type === 'image/webp' ||
    isHeicFile(file)
  ) {
    return true;
  }
  return (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.webp')
  );
}

/**
 * Validates file type and size, corrects orientation, strips GPS/EXIF metadata
 * via canvas re-encoding, and preserves enough detail (up to 1600px) for label reading.
 */
export async function processSellerPhotoFile(file: File): Promise<ProcessedPhoto> {
  if (!isSupportedImage(file)) {
    throw new Error(
      `“${file.name}” is not a supported photo type. Please choose a JPEG, PNG, or WebP photograph.`,
    );
  }

  if (file.size === 0) {
    throw new Error(`“${file.name}” appears to be empty. Please choose another photograph.`);
  }

  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error(
      `“${file.name}” is too large (over 18 MB). Please choose a smaller photograph.`,
    );
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    if (isHeicFile(file)) {
      throw new Error(
        `This browser cannot open Apple HEIC photos (“${file.name}”). On iPhone or Mac, choose “Most Compatible” in Camera settings or save the photo as a JPEG and try again.`,
      );
    }
    throw new Error(
      `Could not open “${file.name}”. The photo file may be damaged — please try another photograph.`,
    );
  }

  try {
    let targetW = bitmap.width;
    let targetH = bitmap.height;
    if (targetW > MAX_DIMENSION || targetH > MAX_DIMENSION) {
      const ratio = Math.min(MAX_DIMENSION / targetW, MAX_DIMENSION / targetH);
      targetW = Math.max(1, Math.round(targetW * ratio));
      targetH = Math.max(1, Math.round(targetH * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Your browser could not prepare this photograph.');
    }

    // Fill crisp white background in case PNG/WebP has transparent edges
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    // Canvas export strips all EXIF and GPS location metadata automatically
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const base64Data = dataUrl.split(',')[1] || '';

    return {
      base64Data,
      dataUrl,
      mimeType: 'image/jpeg',
      width: targetW,
      height: targetH,
      originalName: file.name,
    };
  } finally {
    bitmap.close();
  }
}

export async function urlToBase64Jpeg(
  imageUrl: string,
): Promise<{ base64Data: string; mimeType: 'image/jpeg' }> {
  const resp = await fetch(imageUrl);
  if (!resp.ok) throw new Error('Could not read sample photo.');
  const blob = await resp.blob();
  const file = new File([blob], 'photo.jpg', { type: blob.type || 'image/jpeg' });
  const processed = await processSellerPhotoFile(file);
  return { base64Data: processed.base64Data, mimeType: 'image/jpeg' };
}
