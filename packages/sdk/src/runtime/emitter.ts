export type Listener = (detail: unknown) => void;

export interface Emitter<E extends string> {
  on(ev: E, fn: Listener): () => void;
  emit(ev: E, detail?: unknown): void;
  clear(): void;
}

export function createEmitter<E extends string>(): Emitter<E> {
  const listeners = new Map<E, Set<Listener>>();
  return {
    on(ev, fn) {
      const set = listeners.get(ev) ?? new Set<Listener>();
      listeners.set(ev, set);
      const entry: Listener = (detail) => fn(detail);
      set.add(entry);
      return () => {
        set.delete(entry);
      };
    },
    emit(ev, detail) {
      const set = listeners.get(ev);
      if (!set) return;
      for (const fn of set) {
        try {
          fn(detail);
        } catch (error) {
          queueMicrotask(() => {
            throw error;
          });
        }
      }
    },
    clear() {
      listeners.clear();
    },
  };
}
