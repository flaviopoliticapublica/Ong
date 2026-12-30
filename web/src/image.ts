const MAX_SIDE = 1600;

/**
 * Reduz a foto e converte para WebP (cabe no limite de 8 MB do bucket).
 * Alguns navegadores (Safari) não codificam WebP; nesse caso usa JPEG,
 * com extensão e Content-Type corretos.
 */
export async function preparePhoto(file: File): Promise<{ blob: Blob; extension: string }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('Não foi possível ler a foto. Use uma imagem JPEG, PNG ou WebP.');
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const encode = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  const webp = await encode('image/webp');
  if (webp?.type === 'image/webp') return { blob: webp, extension: 'webp' };
  const jpeg = await encode('image/jpeg');
  if (!jpeg) throw new Error('Não foi possível processar a foto.');
  return { blob: jpeg, extension: 'jpg' };
}
