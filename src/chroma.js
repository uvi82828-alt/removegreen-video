export function colorDistance(r, g, b, target) {
  return Math.sqrt((r - target.r) ** 2 + (g - target.g) ** 2 + (b - target.b) ** 2);
}

export function alphaForPixel(r, g, b, target, strength = 60, edge = 20, spill = 30) {
  const distance = colorDistance(r, g, b, target);
  const threshold = Math.max(1, strength * 2.05);
  const feather = Math.max(1, edge * 1.275);
  const distanceAlpha = Math.max(0, Math.min(1, (distance - threshold) / feather));
  const greenDominance = Math.max(0, g - Math.max(r, b));
  // Chroma distance is the primary decision. Green dominance is only a confidence
  // signal: dark neutral subject details often contain a little reflected green,
  // but they are not green-screen pixels.
  const greenConfidence = Math.max(0, Math.min(1, (greenDominance - 10) / 58));
  const baseAlpha = distanceAlpha * (0.72 + greenConfidence * 0.28);
  // Skin, clothing, and hair interiors are commonly neutral or warmer than the
  // sampled green. Keep their mask effectively opaque even when RGB distance is
  // inside the feather band; this prevents the alpha mask from darkening them on
  // transparent compositing.
  const nonGreenSubject = Math.max(0, Math.min(1, (24 - greenDominance) / 24));
  const subjectAlphaFloor = nonGreenSubject;

  // Protect anti-aliased dark details such as headphone cables. This is deliberately
  // narrow: bright/saturated green background pixels get no protection, and the
  // protection fades out as either luminance or green dominance rises.
  const maxChannel = Math.max(r, g, b);
  const darkDetail = Math.max(0, Math.min(1, (150 - maxChannel) / 90));
  // Fine-detail protection is for mixed/neutral subject edges only. Applying
  // it to strongly green pixels keeps dark green-screen variations partially
  // opaque and creates the reported side residue.
  const mixedEdge = Math.max(0, Math.min(1, (70 - greenDominance) / 10));
  const nearKeyBoundary = 1 - Math.max(0, Math.min(1, distanceAlpha));
  const subjectDistance = Math.max(0, Math.min(1, (distance - threshold * 0.75) / Math.max(1, threshold * 0.25)));
  const fineDetailProtection = darkDetail * mixedEdge * nearKeyBoundary * subjectDistance;
  const alpha = Math.round(Math.max(0, Math.min(1, Math.max(baseAlpha, subjectAlphaFloor) + fineDetailProtection)) * 255);

  const spillFactor = Math.max(0, Math.min(1, (greenDominance - spill / 3) / 90));
  return { alpha, spillFactor, fineDetailProtection };
}

export function keyFrame(imageData, target, settings) {
  const pixels = imageData.data;
  // Keep the user-facing Strength scale intuitive: 80% maps to the previous
  // 100% processing threshold, while the remaining range provides headroom.
  const effectiveStrength = Number(settings?.strength ?? 60) * 1.25;
  for (let i = 0; i < pixels.length; i += 4) {
    const sourceAlpha = pixels[i + 3];
    // Preserve real transparency from an uploaded alpha video. Transparent WebM
    // frames commonly expose black RGB values with alpha=0; re-keying those RGB
    // values would incorrectly turn the transparent background opaque.
    if (sourceAlpha === 0) continue;
    const result = alphaForPixel(pixels[i], pixels[i + 1], pixels[i + 2], target, effectiveStrength, settings.edge, settings.spill);
    pixels[i + 3] = Math.min(sourceAlpha, result.alpha);
    // Spill is an edge correction, not a global color grade. Fully retained
    // subject pixels (skin, clothes, hair interiors) keep their original RGB;
    // only translucent/green-contaminated boundary pixels receive correction.
    const edgeWeight = 1 - result.alpha / 255;
    const greenDominance = pixels[i + 1] - Math.max(pixels[i], pixels[i + 2]);
    if (greenDominance > 24 && result.alpha < 245) {
      // Strongly green, partially transparent pixels are spill-heavy background
      // edges. Reduce their coverage as well as their green channel so hair and
      // shoulder contours do not retain a luminous green fringe.
      const greenEdge = Math.max(0, Math.min(1, (greenDominance - 24) / 76));
      pixels[i + 3] = Math.round(pixels[i + 3] * (1 - greenEdge * 0.62));
    }
    if (settings.spill > 0 && result.spillFactor > 0 && edgeWeight > 0 && result.alpha > 0) {
      // Despill only translucent, green-contaminated edge pixels. Pull the green
      // channel toward the stronger non-green channel instead of applying a small
      // fixed subtraction that leaves a visible green halo around hair and shoulders.
      const neutralGreen = Math.max(pixels[i], pixels[i + 2]);
      const residualGreen = Math.max(0, pixels[i + 1] - neutralGreen);
      const reduction = residualGreen * (settings.spill / 100) * result.spillFactor * edgeWeight;
      pixels[i + 1] = Math.max(neutralGreen, Math.round(pixels[i + 1] - reduction));
    }
  }
  return imageData;
}

// Keep a short memory of alpha values so thin foreground details do not blink
// when compression noise moves them across the chroma-key threshold.
export function stabilizeAlpha(imageData, previousAlpha, retention = 0.3) {
  const pixelCount = imageData.data.length / 4;
  if (!previousAlpha || previousAlpha.length !== pixelCount) {
    const initial = new Uint8ClampedArray(pixelCount);
    for (let pixel = 0, i = 0; pixel < pixelCount; pixel += 1, i += 4) initial[pixel] = imageData.data[i + 3];
    return initial;
  }
  const pixels = imageData.data;
  for (let pixel = 0, i = 0; pixel < pixels.length; pixel += 1, i += 4) {
    const current = pixels[i + 3];
    const previous = previousAlpha[pixel];
    const delta = current - previous;
    // Only smooth an actual boundary value. Fully transparent current pixels are
    // allowed to disappear immediately; this prevents temporal green smearing.
    if (current >= 48 && Math.abs(delta) >= 56 && current < 224 && previous > 128) {
      pixels[i + 3] = Math.round(current * (1 - retention) + previous * retention);
    }
    previousAlpha[pixel] = pixels[i + 3];
  }
  return previousAlpha;
}

export function detectGreen(imageData) {
  const pixels = imageData.data;
  const width = Number.isInteger(imageData.width) ? imageData.width : 0;
  const height = Number.isInteger(imageData.height) ? imageData.height : 0;
  const samples = [];
  const borderX = width ? Math.max(1, Math.floor(width * 0.06)) : 0;
  const borderY = height ? Math.max(1, Math.floor(height * 0.06)) : 0;

  // Auto-detect from the frame border only. Averaging every green-looking pixel
  // lets green clothing, reflections, and subject highlights corrupt the key
  // color. The server receives this browser RGB value and must key the same
  // background representation; border sampling keeps that contract stable.
  for (let i = 0, pixel = 0; i < pixels.length; i += 4, pixel += 1) {
    if (width && height) {
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      const inBorder = x < borderX || x >= width - borderX || y < borderY || y >= height - borderY;
      if (!inBorder) continue;
    } else if (pixel % 4 !== 0) {
      continue;
    }
    const greenDominance = pixels[i + 1] - Math.max(pixels[i], pixels[i + 2]);
    if (greenDominance > 20 && pixels[i + 1] > 70) samples.push([pixels[i], pixels[i + 1], pixels[i + 2]]);
  }

  if (!samples.length) return { r: 34, g: 197, b: 94 };
  samples.sort((a, b) => a[1] - b[1]);
  const median = samples[Math.floor(samples.length / 2)];
  return { r: median[0], g: median[1], b: median[2] };
}
