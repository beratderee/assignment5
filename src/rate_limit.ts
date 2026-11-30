// Berat Dere - 2023502168
// Bonus 15: after 5 failed logins for one email within a minute, answer 429.

type Window = { failures: number; resetAt: number };

export class LoginLimiter {
  #windows = new Map<string, Window>();
  #maxFailures: number;
  #windowMs: number;
  #now: () => number;

  /** `now` can be replaced in tests, so a test does not have to wait a minute. */
  constructor(maxFailures = 5, windowMs = 60_000, now: () => number = Date.now) {
    this.#maxFailures = maxFailures;
    this.#windowMs = windowMs;
    this.#now = now;
  }

  /** Seconds to wait if this email is locked out right now, otherwise null. */
  retryAfterSeconds(email: string): number | null {
    const w = this.#windows.get(email);
    if (!w) return null;
    const left = w.resetAt - this.#now();
    if (left <= 0) {
      this.#windows.delete(email); // the old window is over: start again from 0
      return null;
    }
    return w.failures >= this.#maxFailures ? Math.ceil(left / 1000) : null;
  }

  /** Count one failed login. The first failure opens a new one-minute window. */
  recordFailure(email: string): void {
    const w = this.#windows.get(email);
    if (!w || w.resetAt <= this.#now()) {
      this.#windows.set(email, { failures: 1, resetAt: this.#now() + this.#windowMs });
    } else {
      w.failures++;
    }
  }

  /** A successful login forgets the earlier failures. */
  clear(email: string): void {
    this.#windows.delete(email);
  }
}
