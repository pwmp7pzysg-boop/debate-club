// Runs a suite and its server at midday in Kuwait, so "today" and "before the session starts" don't depend on when the tests are run.
const DAY = 864e5, real = Date, now = Date.now();
process.env.CLUB_TEST_SHIFT ??= String(12 * 36e5 - ((now + 3 * 36e5) % DAY));
const shift = Number(process.env.CLUB_TEST_SHIFT);
globalThis.Date = class extends real {
  constructor(...a) { if (a.length) super(...a); else super(real.now() + shift); }
  static now() { return real.now() + shift; }
};
export const withClock = ['--import', import.meta.url];
