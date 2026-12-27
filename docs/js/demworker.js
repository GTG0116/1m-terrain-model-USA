// Decodes Terrarium PNG tiles to Float32 grids off the main thread.
self.onmessage = async ({ data: { id, url } }) => {
  try {
    const r = await fetch(url);
    if (!r.ok) throw 0;
    const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = new OffscreenCanvas(bm.width, bm.height), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bm, 0, 0);
    const p = g.getImageData(0, 0, bm.width, bm.height).data, o = new Float32Array(bm.width * bm.height);
    for (let i = 0, j = 0; i < o.length; i++, j += 4) o[i] = p[j] * 256 + p[j + 1] + p[j + 2] / 256 - 32768;
    self.postMessage({ id, w: bm.width, grid: o }, [o.buffer]);
  } catch { self.postMessage({ id }); }
};
