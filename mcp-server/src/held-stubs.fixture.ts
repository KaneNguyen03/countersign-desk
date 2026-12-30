const Registry = globalThis.FinalizationRegistry;

const isStubOfTheHarness = (held: unknown) =>
  typeof held === "object" &&
  held !== null &&
  "address" in held &&
  "version" in held;

globalThis.FinalizationRegistry = class<T> extends Registry<T> {
  override register(target: WeakKey, held: T, token?: WeakKey) {
    if (!isStubOfTheHarness(held)) {
      super.register(target, held, token);
    }
  }
};
