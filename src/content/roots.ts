export interface Ref<T> {
  deref(): T | undefined;
}

// Shadow roots the content script has seen, held weakly so removed components can be collected.
// Dead references are dropped on every walk and whenever the list has doubled since the last one.
export class Registry<T extends object> {
  private refs: Ref<T>[] = [];
  private readonly members = new WeakSet<T>();
  private liveAtPrune = 0;

  constructor(private readonly makeRef: (value: T) => Ref<T> = (value) => new WeakRef(value)) {}

  has(value: T): boolean {
    return this.members.has(value);
  }

  // False when value was already registered.
  add(value: T): boolean {
    if (this.members.has(value)) return false;
    this.members.add(value);
    this.refs.push(this.makeRef(value));
    if (this.refs.length >= 2 * Math.max(this.liveAtPrune, MIN_PRUNE)) this.forEach(() => {});
    return true;
  }

  forEach(callback: (value: T) => void): void {
    const live: Ref<T>[] = [];
    for (const ref of this.refs) {
      const value = ref.deref();
      if (value === undefined) continue;
      live.push(ref);
      callback(value);
    }
    this.refs = live;
    this.liveAtPrune = live.length;
  }

  get size(): number {
    return this.refs.length;
  }
}

const MIN_PRUNE = 32;
