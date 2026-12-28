export const withTimeout = <T>(
  work: Promise<T>,
  ms: number,
  what = "the quota object",
) =>
  new Promise<T>((done, fail) => {
    const timer = setTimeout(() => {
      fail(new Error(`${what} did not answer in time`));
    }, ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        done(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        fail(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
