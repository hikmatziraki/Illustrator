import {
  applyMatrix, multiplyMatrix, rotateMatrix,
  type AffineMatrix, type Point,
} from "./geometry";

/** A rectangle in native source-image pixels. */
export interface ImageCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Serializable placement of a raster source in document coordinates.
 * x/y/width/height describe the unrotated cropped rectangle. Rotation is
 * around that rectangle's center; crop is always in native source pixels. */
export interface ImagePlacement {
  sourceWidth: number;
  sourceHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  mode?: "fit" | "fill" | "original" | "custom";
  rotation?: number;
  crop?: ImageCrop;
  /** True by default. False permits independent width and height edits. */
  proportional?: boolean;
}

export type ImagePlacementTransform = Pick<ImagePlacement, "x" | "y" | "width" | "height" | "rotation">;

export type ImageHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const IMAGE_HANDLES: ImageHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function fullImageCrop(sourceWidth: number, sourceHeight: number): ImageCrop {
  return { x: 0, y: 0, width: sourceWidth, height: sourceHeight };
}

/** Validate a crop without silently accepting malformed project data. */
export function normalizeImageCrop(crop: ImageCrop | undefined, sourceWidth: number, sourceHeight: number): ImageCrop {
  if (!crop) return fullImageCrop(sourceWidth, sourceHeight);
  if (![crop.x, crop.y, crop.width, crop.height].every(finite)
    || crop.width <= 0 || crop.height <= 0 || crop.x < 0 || crop.y < 0
    || crop.x + crop.width > sourceWidth + 1e-6 || crop.y + crop.height > sourceHeight + 1e-6) {
    throw new Error("Invalid source image crop.");
  }
  return { x: crop.x, y: crop.y, width: crop.width, height: crop.height };
}

export function placementCrop(placement: ImagePlacement): ImageCrop {
  return normalizeImageCrop(placement.crop, placement.sourceWidth, placement.sourceHeight);
}

/** Map native source pixels to document pixels, including crop and rotation. */
export function sourcePlacementMatrix(placement: ImagePlacement): AffineMatrix {
  const crop = placementCrop(placement);
  const sx = placement.width / crop.width;
  const sy = placement.height / crop.height;
  const base: AffineMatrix = {
    a: sx, b: 0, c: 0, d: sy,
    e: placement.x - crop.x * sx,
    f: placement.y - crop.y * sy,
  };
  const angle = placement.rotation ?? 0;
  if (!angle) return base;
  return multiplyMatrix(
    rotateMatrix(angle, placement.x + placement.width / 2, placement.y + placement.height / 2),
    base,
  );
}

/** Map VTracer's processed pixel coordinates to document coordinates. The
 * worker has already cropped and resized the raster before tracing. */
export function processingPlacementMatrix(
  placement: ImagePlacementTransform,
  processing: { width: number; height: number },
): AffineMatrix {
  if (!finite(processing.width) || !finite(processing.height) || processing.width <= 0 || processing.height <= 0) {
    throw new Error("Invalid processed image dimensions.");
  }
  const sx = placement.width / processing.width;
  const sy = placement.height / processing.height;
  const base: AffineMatrix = { a: sx, b: 0, c: 0, d: sy, e: placement.x, f: placement.y };
  const angle = placement.rotation ?? 0;
  if (!angle) return base;
  return multiplyMatrix(
    rotateMatrix(angle, placement.x + placement.width / 2, placement.y + placement.height / 2),
    base,
  );
}

export function invertMatrix(m: AffineMatrix): AffineMatrix {
  const determinant = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) throw new Error("Image transform is not invertible.");
  const a = m.d / determinant, b = -m.b / determinant, c = -m.c / determinant, d = m.a / determinant;
  return { a, b, c, d, e: -(a * m.e + c * m.f), f: -(b * m.e + d * m.f) };
}

/** Delta applied to already traced paths when placement changes. */
export function placementDeltaMatrix(previous: ImagePlacement, next: ImagePlacement): AffineMatrix {
  return multiplyMatrix(sourcePlacementMatrix(next), invertMatrix(sourcePlacementMatrix(previous)));
}

export function rotatePointAround(point: Point, center: Point, degrees: number): Point {
  return applyMatrix(rotateMatrix(degrees, center.x, center.y), point);
}

export function imageCenter(placement: ImagePlacement): Point {
  return { x: placement.x + placement.width / 2, y: placement.y + placement.height / 2 };
}

/** Unrotated handle positions, useful for SVG groups sharing a rotation. */
export function imageHandlePoints(placement: ImagePlacement): Record<ImageHandle, Point> {
  const { x, y, width: w, height: h } = placement;
  return {
    nw: { x, y }, n: { x: x + w / 2, y }, ne: { x: x + w, y },
    e: { x: x + w, y: y + h / 2 }, se: { x: x + w, y: y + h },
    s: { x: x + w / 2, y: y + h }, sw: { x, y: y + h }, w: { x, y: y + h / 2 },
  };
}

export function rotatedImageHandlePoints(placement: ImagePlacement): Record<ImageHandle, Point> {
  const center = imageCenter(placement), angle = placement.rotation ?? 0;
  const points = imageHandlePoints(placement);
  return Object.fromEntries(IMAGE_HANDLES.map((handle) => [handle, rotatePointAround(points[handle], center, angle)])) as Record<ImageHandle, Point>;
}

export function pointInImage(placement: ImagePlacement, point: Point): boolean {
  const local = rotatePointAround(point, imageCenter(placement), -(placement.rotation ?? 0));
  return local.x >= placement.x && local.x <= placement.x + placement.width
    && local.y >= placement.y && local.y <= placement.y + placement.height;
}

const HANDLE_SIGNS: Record<ImageHandle, Point> = {
  nw: { x: -1, y: -1 }, n: { x: 0, y: -1 }, ne: { x: 1, y: -1 }, e: { x: 1, y: 0 },
  se: { x: 1, y: 1 }, s: { x: 0, y: 1 }, sw: { x: -1, y: 1 }, w: { x: -1, y: 0 },
};

/** Resize around the opposite edge/corner. This works in the image's rotated
 * coordinate system, so the opposite anchor stays fixed while dragging. */
export function resizeImagePlacement(
  original: ImagePlacement,
  handle: ImageHandle,
  pointer: Point,
  proportional = original.proportional ?? true,
): ImagePlacement {
  const angle = original.rotation ?? 0;
  const center = imageCenter(original);
  const sign = HANDLE_SIGNS[handle];
  const opposite = { x: -sign.x, y: -sign.y };
  const localPointer = rotatePointAround(pointer, center, -angle);
  const originalRight = original.x + original.width, originalBottom = original.y + original.height;
  const left = sign.x < 0 ? localPointer.x : original.x;
  const right = sign.x > 0 ? localPointer.x : originalRight;
  const top = sign.y < 0 ? localPointer.y : original.y;
  const bottom = sign.y > 0 ? localPointer.y : originalBottom;
  let width = sign.x === 0 ? original.width : Math.max(1, right - left);
  let height = sign.y === 0 ? original.height : Math.max(1, bottom - top);

  if (proportional) {
    // Project the pointer onto the original handle diagonal/axis. This keeps
    // the aspect ratio stable even when the pointer moves off the handle.
    const oppositeLocal = {
      x: center.x + opposite.x * original.width / 2,
      y: center.y + opposite.y * original.height / 2,
    };
    const diagonal = { x: sign.x * original.width, y: sign.y * original.height };
    const denominator = diagonal.x * diagonal.x + diagonal.y * diagonal.y;
    const scale = denominator > 0
      ? ((localPointer.x - oppositeLocal.x) * diagonal.x + (localPointer.y - oppositeLocal.y) * diagonal.y) / denominator
      : 1;
    const minScale = Math.max(1 / original.width, 1 / original.height);
    const nextScale = Math.max(minScale, scale);
    width = original.width * nextScale;
    height = original.height * nextScale;
  } else {
    width = Math.max(1, width);
    height = Math.max(1, height);
  }

  const oppositeLocal = {
    x: center.x + opposite.x * original.width / 2,
    y: center.y + opposite.y * original.height / 2,
  };
  const oppositeDocument = rotatePointAround(oppositeLocal, center, angle);
  const oppositeOffset = rotatePointAround(
    { x: opposite.x * width / 2, y: opposite.y * height / 2 },
    { x: 0, y: 0 }, angle,
  );
  const nextCenter = { x: oppositeDocument.x - oppositeOffset.x, y: oppositeDocument.y - oppositeOffset.y };
  const crop = placementCrop(original);
  return {
    ...original,
    x: nextCenter.x - width / 2,
    y: nextCenter.y - height / 2,
    width,
    height,
    scale: width / crop.width,
    mode: "custom",
    proportional,
  };
}
