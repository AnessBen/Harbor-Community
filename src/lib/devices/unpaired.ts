const KEY = "harbor.devices.unpaired.v1";
const listeners = new Set<() => void>();

/** Devices the user unpaired here, which the account must not pair again. */
export function unpairedDevices(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function save(ids: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids.slice(-64)));
  } catch {
    return;
  }
  for (const fn of listeners) fn();
}

export function noteUnpaired(id: string): void {
  const ids = unpairedDevices();
  if (!ids.includes(id)) save([...ids, id]);
}

/** Pairing by hand undoes an earlier unpairing. */
export function notePaired(id: string): void {
  const ids = unpairedDevices();
  if (ids.includes(id)) save(ids.filter((other) => other !== id));
}

export function subscribeUnpaired(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
