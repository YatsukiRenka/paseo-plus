type Value = number | Uint8Array;

class InvalidMessage extends Error {}

function message(bytes: Uint8Array) {
  let offset = 0;
  function integer() {
    let value = 0;
    for (let shift = 0; shift < 64 && offset < bytes.length; shift += 7) {
      const byte = bytes[offset++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new InvalidMessage();
  }

  const fields = new Map<number, Value>();
  while (offset < bytes.length) {
    const key = integer();
    if (key < 8 || key > 0xffffffff) throw new InvalidMessage();
    const tag = key >>> 3;
    const wire = key & 7;
    if (wire === 0) fields.set(tag, integer());
    else if (wire === 2) {
      const size = integer();
      fields.set(tag, bytes.subarray(offset, offset + size));
      offset += size;
    } else if (wire === 1 || wire === 5) offset += wire === 1 ? 8 : 4;
    else throw new InvalidMessage();
    if (offset > bytes.length) throw new InvalidMessage();
  }
  return fields;
}

function count(value: Value | undefined) {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new InvalidMessage();
  return value;
}

function time(value: Value | undefined) {
  if (!(value instanceof Uint8Array)) return;
  const stamp = message(value);
  const seconds = count(stamp.get(1));
  const nanos = count(stamp.get(2));
  if (nanos < 1e9 && Number.isSafeInteger(seconds * 1000)) return seconds * 1000 + nanos / 1e6;
}

function stepIndex(value: Value | undefined) {
  if (typeof value === "number") return count(value);
  if (!value?.length) return;
  // Packed step indices use consecutive varints. The first identifies the planner.
  const end = value.findIndex(byte => byte < 128);
  if (end < 0 || end > 7) throw new InvalidMessage();
  let index = 0;
  for (let i = end; i >= 0; i--) index = index * 128 + (value[i] & 127);
  return count(index);
}

export function decodeUsage(raw: unknown, plannerIndex?: number) {
  if (!(raw instanceof Uint8Array)) return;
  try {
    const outer = message(raw);
    const planner = plannerIndex !== undefined;
    const chat = outer.get(1);
    if (!planner && !(chat instanceof Uint8Array)) return;
    const meta = planner ? outer : message(chat as Uint8Array);
    const data = meta.get(planner ? 9 : 4);
    if (!(data instanceof Uint8Array)) return;
    const usage = message(data);
    const cached = count(usage.get(5));
    const uncached = count(usage.get(2));
    const cacheWrite = count(usage.get(4));
    const input = uncached + cacheWrite + cached;
    const output = usage.has(3) ? count(usage.get(3)) : count(usage.get(9)) + count(usage.get(10));
    if (!Number.isSafeInteger(input + output) || input + output === 0) return;
    const response = usage.get(11);
    const id = response instanceof Uint8Array && response.length ? Buffer.from(response).toString("hex") : undefined;
    const index = plannerIndex ?? stepIndex(outer.get(2));
    let ttftMs, streamMs, plannerMs;
    if (planner) {
      const start = time(meta.get(1));
      const end = time(meta.get(7));
      if (start !== undefined && end !== undefined && end > start) plannerMs = end - start;
    } else {
      ttftMs = time(meta.get(11));
      streamMs = time(meta.get(12));
    }
    return { id, index, input, output, cached, uncached, cacheWrite, ttftMs, streamMs, plannerMs };
  } catch (error) {
    if (error instanceof InvalidMessage) return;
    throw error;
  }
}
