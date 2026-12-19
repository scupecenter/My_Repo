/** A photo from the camera or the gallery as a small JPEG data URL (longest side 1024 px, quality 0.7), made on the device before it is queued. Null when it cannot be read. */
export async function shrinkPhoto(file: Blob, maxSide = 1024, quality = 0.7): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext('2d');
    if (!g) return null;
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', quality);
    return url.startsWith('data:image/jpeg;base64,') && url.length <= 400000 ? url : null;
  } catch {
    return null;
  }
}
