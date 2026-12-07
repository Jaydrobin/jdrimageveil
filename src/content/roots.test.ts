import { describe, expect, it } from "vitest";
import { Registry, type Ref } from "./roots";

interface Item {
  id: number;
}

// Refs whose target the test can drop, standing in for garbage collection.
function collectable() {
  const dropped = new Set<Item>();
  const makeRef = (value: Item): Ref<Item> => ({ deref: () => (dropped.has(value) ? undefined : value) });
  return { dropped, registry: new Registry<Item>(makeRef) };
}

const items = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i }));

describe("Registry", () => {
  it("adds each value once", () => {
    const registry = new Registry<Item>();
    const item = { id: 1 };
    expect(registry.add(item)).toBe(true);
    expect(registry.add(item)).toBe(false);
    expect(registry.has(item)).toBe(true);
    expect(registry.has({ id: 1 })).toBe(false);
    expect(registry.size).toBe(1);
  });

  it("walks live values in order and drops collected ones", () => {
    const { dropped, registry } = collectable();
    const all = items(5);
    for (const item of all) registry.add(item);
    dropped.add(all[1]!);
    dropped.add(all[3]!);
    const seen: number[] = [];
    registry.forEach((item) => seen.push(item.id));
    expect(seen).toEqual([0, 2, 4]);
    expect(registry.size).toBe(3);
  });

  it("prunes when the list doubles, not before", () => {
    const { dropped, registry } = collectable();
    const first = items(63);
    for (const item of first) registry.add(item);
    for (const item of first) dropped.add(item);
    expect(registry.size).toBe(63);
    registry.add({ id: 99 });
    expect(registry.size).toBe(1);
  });

  it("raises the pruning point with the number of live values", () => {
    const { dropped, registry } = collectable();
    const first = items(64);
    for (const item of first) registry.add(item);
    // 64 reached 2 * 32 and pruned with 64 live; the next prune waits for 128.
    for (const item of first) dropped.add(item);
    for (const item of items(63, 100)) registry.add(item);
    expect(registry.size).toBe(127);
    registry.add({ id: 999 });
    expect(registry.size).toBe(64);
  });
});
