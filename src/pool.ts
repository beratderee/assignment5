// Berat Dere - 2023502168
// Bonus 6 (option B): a connection pool written by hand, used on SQLite.
import { createDb, type Db, type DbOptions, isLocalFile } from "./db.ts";

/**
 * A fixed set of items (here: database connections) that are lent out one at a time.
 * acquire() gives an idle item at once, or waits in a first-come-first-served queue
 * until release() hands one back. use(fn) always gives the item back, even if fn throws.
 */
export class Pool<T> {
  #idle: T[];
  #waiting: ((item: T) => void)[] = [];
  readonly size: number;

  constructor(items: T[]) {
    if (items.length === 0) throw new Error("a pool needs at least one item");
    this.#idle = [...items];
    this.size = items.length;
  }

  /** How many callers are waiting because every item is lent out. */
  get waiting(): number {
    return this.#waiting.length;
  }

  acquire(): Promise<T> {
    // length check, not `if (item)`: an item may be falsy (0, "") and still valid
    if (this.#idle.length > 0) return Promise.resolve(this.#idle.pop() as T);
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  release(item: T): void {
    const next = this.#waiting.shift();
    if (next) next(item); // hand it straight to the next waiter
    else this.#idle.push(item);
  }

  async use<R>(fn: (item: T) => Promise<R>): Promise<R> {
    const item = await this.acquire();
    try {
      return await fn(item);
    } finally {
      this.release(item); // always give it back
    }
  }
}

/**
 * Open `size` libSQL connections to the same SQLite file.
 * WAL: readers do not block the writer (and the writer does not block readers).
 * busy_timeout: a connection that finds the file locked waits up to 5 s instead of
 * failing at once with SQLITE_BUSY.
 */
export async function createDbPool(
  url: string,
  size: number,
  options: DbOptions = {},
): Promise<Pool<Db>> {
  // Every in-memory connection would be its own empty database: only one makes sense.
  const count = url.includes(":memory:") ? 1 : size;
  const connections: Db[] = [];
  for (let i = 0; i < count; i++) {
    const conn = createDb(url, options);
    if (isLocalFile(conn.client)) {
      await conn.client.execute("PRAGMA journal_mode = WAL");
      await conn.client.execute("PRAGMA busy_timeout = 5000");
      await conn.client.execute("PRAGMA foreign_keys = ON");
    }
    connections.push(conn);
  }
  return new Pool(connections);
}
