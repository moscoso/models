import { Aggregate } from '../Aggregate';
import { AppEvent } from '../AppEvent/AppEvent';
import { Command } from '../Command/Command';
import { Arbiter } from './Arbiter';
import { DealerEmitter, DealerEvents, RoomBroadcaster } from './DealerEmitter';
import { DEALER_TRIGGERS } from './DealerTrigger';
import { TableHost } from './TableHost';

/**
 * Runs `fn` after the current task: `setImmediate` on Node (after pending I/O),
 * a zero-delay timeout where there is none (the browser).
 */
const defer = (fn: () => void): void => {
	if (typeof setImmediate === 'function') setImmediate(fn);
	else setTimeout(fn, 0);
};

/**
 * The {@link Dealer} orchestrates a room's table and the game played at it.
 * It executes commands, applies events, fires automatic triggers, and
 * broadcasts updates. It knows no rules: it consults the game's
 * {@link Arbiter} and the table's {@link TableHost}.
 *
 * @typeParam S the game's state
 * @typeParam E the game's events
 * @typeParam C the game's commands
 * @typeParam T the table's state
 * @typeParam TE the table's events
 * @typeParam TC the table's commands
 */
export class Dealer<
	S,
	E extends AppEvent<string, any>,
	C extends Command<any, any>,
	T,
	TE extends AppEvent<string, any>,
	TC extends Command<any, any>
> {
	private table: Aggregate<TE, T>;
	private game: Aggregate<E, S>;
	private eventEmitter = new DealerEmitter<S, E, C, T, TE, TC>();

	constructor(
		private roomId: string,
		private broadcaster: RoomBroadcaster | undefined,
		readonly arbiter: Arbiter<S, E, C, T, any>,
		readonly tableHost: TableHost<T, TE, TC, any>
	) {
		this.table = new Aggregate('_table', tableHost.initState, tableHost.reducer);
		this.game = new Aggregate('_game', arbiter.initState, arbiter.reducer);
		this.setupBroadcaster();
	}

	// ─── Table ───────────────────────────────────────────────────────────────────

	/** Current table state */
	public get tableState(): T { return this.table.state; }

	/** Full event history for the current table session */
	public get tableEvents(): readonly TE[] { return this.table.events; }

	/**
	 * Executes a table command.
	 * Hands it the current table, applies resulting events, and runs any follow-up commands.
	 */
	public executeTableCommand(command: TC): ReturnType<TC['execute']> {
		this.tableHost.prepare(command, this.tableState);

		const result = this.table.executeCommand(command as any);

		if (result.isSuccess) {
			const { commands, events } = result.value;
			(commands as TC[]).forEach(c => this.executeTableCommand(c));
			defer(() => {
				this.eventEmitter.emit('TableUpdate', { events, table: this.tableState });
				this.triggerCommands(events);
			});
		} else {
			this.eventEmitter.emit('TableError', { command, error: result.error });
		}

		return result as ReturnType<TC['execute']>;
	}

	/** Resets the table to its initial state. */
	public resetTable(): void {
		this.table.reset();
	}

	// ─── Game ────────────────────────────────────────────────────────────────────

	/** Current game state */
	public get gameState(): S { return this.game.state; }

	/** Full event history for the current game */
	public get gameEvents(): readonly E[] { return this.game.events; }

	/** The game state as clients may see it (see {@link Arbiter.forClients}). */
	public get clientState(): S { return this.arbiter.forClients(this.gameState); }

	/** The current game's events as clients may see them. */
	public get clientEvents(): E[] { return this.game.events.map(e => this.arbiter.eventForClients(e)); }

	/**
	 * Executes a game command.
	 * Hands it the current game, applies resulting events, and runs any follow-up commands.
	 */
	public executeGameCommand(command: C): ReturnType<C['execute']> {
		this.arbiter.prepare(command, this.gameState);

		const result = this.game.executeCommand(command as any);

		if (result.isSuccess) {
			const { commands, events } = result.value;
			(commands as C[]).forEach(c => this.executeGameCommand(c));
			defer(() => {
				this.eventEmitter.emit('GameUpdate', { events, game: this.gameState });
				this.triggerCommands(events);
			});
		} else {
			this.eventEmitter.emit('GameError', { command, error: result.error });
		}

		return result as ReturnType<C['execute']>;
	}

	/** Deals a new game. No-op unless the table is ready. */
	public startGame(): void {
		if (!this.tableHost.isReady(this.tableState)) return;
		this.executeGameCommand(this.arbiter.start(this.tableState));
	}

	/**
	 * Reset the game aggregate to its initial state (the lobby) and push the
	 * fresh state to the room. The broadcast matters when nothing follows to
	 * carry the update (the table was cleaned, say); otherwise clients never
	 * learn of the reset and stay on the finished game. (Play Again follows
	 * this with a new game, whose own broadcast lands it.)
	 */
	public resetGame(): void {
		this.game.reset();
		this.broadcaster?.to(this.roomId).emit('DeltaUpdate', {
			game: this.clientState,
			table: this.tableState,
			kind: this.arbiter.kind,
		});
	}

	/**
	 * "Play Again": reset the game aggregate and immediately deal a new
	 * game at the same table. Deals nothing if the table isn't ready.
	 */
	public restartGame(): void {
		this.resetGame();
		this.startGame();
	}

	// ─── Shared ──────────────────────────────────────────────────────────────────

	/** The typed event emitter */
	public get emitter(): DealerEmitter<S, E, C, T, TE, TC> { return this.eventEmitter; }

	/** Offers each event, table or game, to {@link DEALER_TRIGGERS}. */
	private triggerCommands(events: readonly AppEvent<string, any>[]): void {
		events.forEach(event => {
			const type = event.type ?? '';
			DEALER_TRIGGERS.forEach(trigger => {
				if (trigger.if(this, type)) trigger.effect(this, type);
			});
		});
	}

	private setupBroadcaster(): void {
		// Clients get what the Arbiter lets them see; the emitter's own listeners (bots) get it all.
		this.eventEmitter.on('GameUpdate', ({ events, game }) => this.broadcast('GameUpdate', {
			events: events.map(e => this.arbiter.eventForClients(e)),
			game:   this.arbiter.forClients(game),
		}));
		this.eventEmitter.on('TableUpdate', payload => this.broadcast('TableUpdate', payload));
		this.eventEmitter.on('GameError', payload => console.warn('GameError', payload));
		this.eventEmitter.on('TableError', payload => console.warn('TableError', payload));
	}

	private broadcast(event: keyof DealerEvents, payload: unknown): void {
		this.broadcaster?.to(this.roomId).emit(event, payload);
	}
}

/** A Dealer of any game, for code that only touches the table and lifecycle. */
export type AnyDealer = Dealer<any, any, any, any, any, any>;
