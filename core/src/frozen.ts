export const deepFrozen = <T>(value: T): T => {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      deepFrozen(child);
    }
    Object.freeze(value);
  }
  return value;
};
