// What this browser remembers. A browser may block storage, or have none left:
// then things are kept in memory until the page is closed.
const memory = new Map<string, string>();

export const kept = {
  get(name: string): string | null {
    try {
      return memory.get(name) ?? localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  set(name: string, value: string): void {
    try {
      localStorage.setItem(name, value);
      memory.delete(name);
    } catch {
      memory.set(name, value);
    }
  },
  remove(name: string): void {
    memory.delete(name);
    try {
      localStorage.removeItem(name);
    } catch {
      /* nothing was kept there */
    }
  },
};

/** Whether this browser still has what a page keeps after the page is closed. */
export function remembers(): boolean {
  try {
    localStorage.setItem('pledge.test', '1');
    localStorage.removeItem('pledge.test');
    return true;
  } catch {
    return false;
  }
}
