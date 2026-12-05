export const computeStageLayout = (
  stageAvail: { w: number; h: number } | null,
  aspect: number,
  viewZoom: number,
) => {
  const fitW = stageAvail
    ? Math.max(220, Math.floor(Math.min(stageAvail.w, stageAvail.h * aspect)))
    : 380;
  const playerW = Math.floor(fitW * viewZoom);
  const needsScroll =
    viewZoom > 1 ||
    (stageAvail !== null && (playerW > stageAvail.w || playerW / aspect > stageAvail.h));
  return { fitW, playerW, needsScroll };
};
