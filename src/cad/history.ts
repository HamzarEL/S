import type { CadProject } from './model';

export interface HistoryState<T> {
  past: { label: string; snapshot: T }[];
  present: T;
  future: { label: string; snapshot: T }[];
}

const MAX_HISTORY = 50;

export function createHistory<T>(initial: T): HistoryState<T> {
  return { past: [], present: initial, future: [] };
}

export function cloneProject(project: CadProject): CadProject {
  return structuredClone(project);
}

export function pushHistory<T>(
  state: HistoryState<T>,
  next: T,
  label: string
): HistoryState<T> {
  const nextPast = [...state.past, { label, snapshot: state.present }];
  if (nextPast.length > MAX_HISTORY) {
    nextPast.shift();
  }
  return {
    past: nextPast,
    present: next,
    future: [],
  };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  return {
    past: nextPast,
    present: previous.snapshot,
    future: [{ label: previous.label, snapshot: state.present }, ...state.future],
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  const nextFuture = state.future.slice(1);
  return {
    past: [...state.past, { label: next.label, snapshot: state.present }],
    present: next.snapshot,
    future: nextFuture,
  };
}
