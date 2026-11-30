// Berat Dere - 2023502168
// Bonus 13: keep the open WebSockets of each user and tell only that user's
// browsers when one of their tasks changes.

export type LiveEvent = {
  type: "created" | "updated" | "deleted" | "restored";
  task: unknown;
};

/** The part of a WebSocket the hub needs (a real WebSocket, or a fake in tests). */
export type LiveSocket = {
  readyState: number;
  send(data: string): void;
  addEventListener(type: "close", listener: () => void): void;
};

export class LiveHub {
  /** user id -> that user's open sockets (one per browser tab) */
  #sockets = new Map<number, Set<LiveSocket>>();

  add(userId: number, socket: LiveSocket): void {
    let set = this.#sockets.get(userId);
    if (!set) {
      set = new Set();
      this.#sockets.set(userId, set);
    }
    set.add(socket);
    socket.addEventListener("close", () => this.remove(userId, socket));
  }

  remove(userId: number, socket: LiveSocket): void {
    const set = this.#sockets.get(userId);
    set?.delete(socket);
    if (set?.size === 0) this.#sockets.delete(userId);
  }

  /** How many sockets a user has open (used in tests and logs). */
  count(userId: number): number {
    return this.#sockets.get(userId)?.size ?? 0;
  }

  /** Send the event to this user's sockets only, never to anyone else. */
  notify(userId: number, event: LiveEvent): void {
    const message = JSON.stringify(event);
    for (const socket of this.#sockets.get(userId) ?? []) {
      if (socket.readyState === WebSocket.OPEN) socket.send(message);
    }
  }
}
