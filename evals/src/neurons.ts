import type { Usage } from "@countersign-desk/agent";

export const pricesReadOn = "2026-12-29";

export const neuronsPerMillion: Readonly<
  Record<string, { readonly input: number; readonly output: number }>
> = {
  "@cf/zai-org/glm-4.7-flash": { input: 5500, output: 36400 },
  "@cf/google/gemma-4-26b-a4b-it": { input: 9091, output: 27273 },
};

const roundedUp = (neurons: number) => Math.ceil(neurons * 100) / 100;

export const neuronsOf = (
  model: string | null,
  usage: readonly (Usage | null)[],
): number | null => {
  const price = model === null ? undefined : neuronsPerMillion[model];
  const known = usage.filter((figures) => figures !== null);
  return price === undefined ||
    known.length === 0 ||
    known.length < usage.length
    ? null
    : roundedUp(
        known.reduce(
          (sum, figures) =>
            sum +
            figures.inputTokens * price.input +
            figures.outputTokens * price.output,
          0,
        ) / 1_000_000,
      );
};
