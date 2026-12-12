export function getPipDimensions({ viewportWidth, viewportHeight }) {
  const vw = Math.max(320, Number(viewportWidth) || 390);
  const vh = Math.max(420, Number(viewportHeight) || 844);
  const width = Math.min(368, Math.max(280, vw - 24));
  const height = Math.min(440, Math.max(280, vh - 108));
  return { width, height };
}

export function clampFloatingPosition({
  x,
  y,
  width,
  height,
  viewportWidth,
  viewportHeight,
  margin = 12,
}) {
  const vw = Math.max(320, Number(viewportWidth) || 390);
  const vh = Math.max(420, Number(viewportHeight) || 844);
  const maxX = Math.max(margin, vw - width - margin);
  const maxY = Math.max(margin, vh - height - margin);
  return {
    x: Math.round(Math.min(maxX, Math.max(margin, Number(x) || 0))),
    y: Math.round(Math.min(maxY, Math.max(margin, Number(y) || 0))),
  };
}

export function getDefaultPipPosition({
  width,
  height,
  viewportWidth,
  viewportHeight,
  margin = 16,
  bottomClearance = 80,
}) {
  const vw = Math.max(320, Number(viewportWidth) || 390);
  const vh = Math.max(420, Number(viewportHeight) || 844);
  const isSmall = vw < 1024;
  const clearance = isSmall ? bottomClearance : 24;
  return clampFloatingPosition({
    x: vw - width - margin,
    y: vh - height - clearance,
    width,
    height,
    viewportWidth: vw,
    viewportHeight: vh,
    margin: 12,
  });
}
