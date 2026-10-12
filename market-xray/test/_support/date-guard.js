// Runtime clock guard: while `fn` runs, Date.now() and an argument-less new Date()
// throw, so any src/ code path that reads the clock fails the test.
export function withDateGuard(fn) {
  const RealDate = globalThis.Date;
  class GuardedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) throw new Error('src read the clock: new Date() with no argument');
      super(...args);
    }
    static now() {
      throw new Error('src read the clock: Date.now()');
    }
  }
  globalThis.Date = GuardedDate;
  try {
    return fn();
  } finally {
    globalThis.Date = RealDate;
  }
}

/** Assert a function throws a ContractError with the given code. */
export function expectCode(assert, fn, code, message) {
  assert.throws(fn, (error) => {
    if (error?.code !== code) {
      throw new Error(`${message ?? 'expected error'}: wanted code ${code}, got ${error?.code ?? error}: ${error?.message}`);
    }
    return true;
  });
}
