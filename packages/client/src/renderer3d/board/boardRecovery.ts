/** Приостанавливает миниатюры, пока хотя бы одна доска восстанавливает контекст. */
const recovering = new Map<object, object>();
const listeners = new Set<() => void | Promise<void>>();
let thumbnailLoss: { incident: object; time: number } | undefined;
let thumbnailRelease: Promise<void> | undefined;

export const isBoardRecovering = () => recovering.size > 0;
export const boardRecoveryIncident = () => recovering.values().next().value;

export function thumbnailLossIncident() {
  const active = boardRecoveryIncident();
  if (active) return active;
  const incident = {};
  thumbnailLoss = { incident, time: Date.now() };
  return incident;
}

export function startBoardIncident() {
  // При сбросе GPU браузер может доставить событие миниатюр раньше события доски.
  const recent = thumbnailLoss;
  thumbnailLoss = undefined;
  return recent && Date.now() - recent.time <= 1000 ? recent.incident : {};
}

export function subscribeBoardRecovery(listener: () => void | Promise<void>) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setBoardRecovering(board: object, incident?: object) {
  const previous = isBoardRecovering();
  if (incident) recovering.set(board, incident);
  else recovering.delete(board);
  if (previous !== isBoardRecovering()) {
    const transition = Promise.all([...listeners].map(listener => listener())).then(() => {});
    thumbnailRelease = incident ? transition : undefined;
    return transition;
  }
  return thumbnailRelease;
}
