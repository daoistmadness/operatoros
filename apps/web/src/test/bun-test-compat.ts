import { vi, type Mock } from "bun:test";

declare module "bun:test" {
  interface Matchers<T> {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toHaveBeenCalledOnce(): void;
  }
}

export function mocked<T extends (...args: never[]) => unknown>(value: T): T & Mock<T> {
  return value as T & Mock<T>;
}

export function hoisted<T>(factory: () => T): T {
  return factory();
}

export type WaitForOptions = { timeout?: number; interval?: number };

export async function waitFor<T>(callback: () => T | Promise<T>, options: WaitForOptions = {}): Promise<T> {
  const timeout = options.timeout ?? 1_000;
  const interval = options.interval ?? 50;
  const deadline = performance.now() + timeout;
  let lastError: unknown;

  while (true) {
    try {
      return await callback();
    } catch (error) {
      lastError = error;
    }

    if (performance.now() >= deadline) throw lastError;
    await Bun.sleep(Math.min(interval, Math.max(0, deadline - performance.now())));
  }
}

let fakeClockDrift = 0;

export async function advanceTimersByTimeAsync(milliseconds: number): Promise<void> {
  if (milliseconds === 0) {
    const before = Date.now();
    vi.advanceTimersByTime(0);
    if (vi.isFakeTimers()) fakeClockDrift += Math.max(0, Date.now() - before);
  }
  const advanceBy = Math.max(0, milliseconds - fakeClockDrift);
  if (milliseconds > 0) fakeClockDrift = 0;
  for (let elapsed = 0; elapsed < advanceBy; elapsed += 1) {
    vi.advanceTimersByTime(1);
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  }
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

export function resetFakeClockDrift(): void {
  fakeClockDrift = 0;
}

const originalGlobals = new Map<PropertyKey, PropertyDescriptor | undefined>();

export function stubGlobal(key: PropertyKey, value: unknown): void {
  if (!originalGlobals.has(key)) originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, enumerable: true, writable: true, value });
}

export function unstubAllGlobals(): void {
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  originalGlobals.clear();
}

let originalDateDescriptor: PropertyDescriptor | undefined;

export function freezeDate(value: Date): void {
  originalDateDescriptor ??= Object.getOwnPropertyDescriptor(globalThis, "Date");
  const fixedTime = value.getTime();
  const FrozenDate = new Proxy(Date, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length === 0 ? [fixedTime] : args, newTarget);
    },
    get(target, property, receiver) {
      if (property === "now") return () => fixedTime;
      return Reflect.get(target, property, receiver);
    },
  });
  Object.defineProperty(globalThis, "Date", { ...originalDateDescriptor, value: FrozenDate });
}

export function restoreDate(): void {
  if (originalDateDescriptor) Object.defineProperty(globalThis, "Date", originalDateDescriptor);
  originalDateDescriptor = undefined;
}
