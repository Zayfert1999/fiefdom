/** Приостанавливает миниатюры, пока хотя бы одна доска восстанавливает контекст. */
const recovering = new Set<object>();
const listeners = new Set<() => void>();

export const isBoardRecovering = () => recovering.size > 0;

export function subscribeBoardRecovery(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setBoardRecovering(board: object, pending: boolean) {
  const previous = isBoardRecovering();
  if (pending) recovering.add(board);
  else recovering.delete(board);
  if (previous !== isBoardRecovering()) listeners.forEach(listener => listener());
}
