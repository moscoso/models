/**
 * What a {@link Dealer} emits, typed by its game's state `S`, events `E` and
 * commands `C`, and its table's state `T`, events `TE` and commands `TC`.
 */
export type DealerEvents<S = unknown, E = unknown, C = unknown, T = unknown, TE = unknown, TC = unknown> = {
	GameError:   (payload: { command: C; error: unknown }) => void;
	GameUpdate:  (payload: { events: E[]; game: S }) => void;
	TableError:  (payload: { command: TC; error: unknown }) => void;
	TableUpdate: (payload: { events: TE[]; table: T }) => void;
};

/**
 * A small typed event emitter for {@link DealerEvents}. It has no dependency
 * on Node's `events` module, so the shared models stay usable in the browser.
 * Listeners run synchronously in the order they were added.
 */
export class DealerEmitter<S = unknown, E = unknown, C = unknown, T = unknown, TE = unknown, TC = unknown> {
	/** Listeners by event. Typed loosely inside; `on`, `off` and `emit` keep the public API typed. */
	private readonly listeners: Partial<Record<keyof DealerEvents, ((...args: any[]) => void)[]>> = {};

	/** Calls `listener` every time `event` is emitted. */
	public on<K extends keyof DealerEvents<S, E, C, T, TE, TC>>(event: K, listener: DealerEvents<S, E, C, T, TE, TC>[K]): this {
		const key: keyof DealerEvents = event;
		this.listeners[key] = [...(this.listeners[key] ?? []), listener as (...args: any[]) => void];
		return this;
	}

	/** Stops calling `listener` for `event`. */
	public off<K extends keyof DealerEvents<S, E, C, T, TE, TC>>(event: K, listener: DealerEvents<S, E, C, T, TE, TC>[K]): this {
		this.listeners[event] = this.listeners[event]?.filter(l => l !== listener);
		return this;
	}

	/** Calls every listener of `event` with `args`. Returns true if there were any. */
	public emit<K extends keyof DealerEvents<S, E, C, T, TE, TC>>(event: K, ...args: Parameters<DealerEvents<S, E, C, T, TE, TC>[K]>): boolean {
		const listeners = this.listeners[event];
		if (!listeners?.length) return false;
		[...listeners].forEach(listener => listener(...args));
		return true;
	}
}

/**
 * A minimal broadcasting interface that allows emitting events to a specific room.
 * Typically backed by a Socket.IO server instance.
 *
 * @example
 * broadcaster.to('room123').emit('GameUpdate', { events, game });
 */
export interface RoomBroadcaster {
	to(room: string): {
		emit(event: string, payload: any): void;
	};
}
