import { AppEvent } from '../AppEvent/AppEvent';
import { Command } from '../Command/Command';

/**
 * The Arbiter knows one game's rules; the {@link Dealer} runs the table and
 * consults it. It says what an empty game is and how each event changes it
 * (the game's event store), hands each command the current state, deals a
 * new game for a ready table, knows when a game is over and who won, and
 * decides what players may see.
 *
 * @typeParam S the game's state
 * @typeParam E the game's events
 * @typeParam C the game's commands
 * @typeParam T the table the game is dealt at (see {@link TableHost})
 * @typeParam R a finished game's result, as the table records it
 */
export interface Arbiter<S, E extends AppEvent<string, any>, C extends Command<any, any>, T = unknown, R = unknown> {
	/** Names the game in rooms and on the wire, e.g. `'axis'`. */
	readonly kind: string;
	readonly initState: S;
	readonly reducer: (event: E, state: S) => S;
	/** Hands a command the current state before it runs (commands read it from their params). */
	prepare(command: C, state: S): void;
	/** True while no game has been dealt, so a ready table may start one. */
	isIdle(state: S): boolean;
	/** The command that deals a new game for a ready table. */
	start(table: T): C;
	/** Event types after which the game is over and its result should be recorded. */
	readonly endEvents: readonly string[];
	/** The finished game's result, or null when there is nothing to record. */
	result(state: S): R | null;
	/** The state as clients may see it (without what would let them foresee the dice, say). */
	forClients(state: S): S;
	/** An event as clients may see it. */
	eventForClients(event: E): E;
}

/** An Arbiter of any game, for code that only touches the table and lifecycle. */
export type AnyArbiter = Arbiter<any, any, any, any, any>;
