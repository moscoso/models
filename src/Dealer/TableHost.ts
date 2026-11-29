import { AppEvent } from '../AppEvent/AppEvent';
import { Command } from '../Command/Command';

/**
 * The table side of what a {@link Dealer} hosts, as the {@link Arbiter} is the
 * game side. Tables differ from game to game (two seats or six, a dealer
 * button, house rules), so each game brings its own table and tells the
 * Dealer the few things the shared lifecycle needs: its event store, how to
 * hand a command the table, when it is ready to deal, which of its events
 * start or reset a game, and how it records a finished one.
 *
 * @typeParam T the table's state
 * @typeParam TE the table's events
 * @typeParam TC the table's commands
 * @typeParam R a finished game's result (what the game's Arbiter reports)
 */
export interface TableHost<T, TE extends AppEvent<string, any>, TC extends Command<any, any>, R = unknown> {
	readonly initState: T;
	readonly reducer: (event: TE, state: T) => T;
	/** Hands a table command the current table before it runs. */
	prepare(command: TC, table: T): void;
	/** True when the table can deal a game, e.g. every seat is filled. */
	isReady(table: T): boolean;
	/** Table event types after which a ready table with no game in progress deals one. */
	readonly startEvents: readonly string[];
	/** Table event types after which the game is reset to its empty state (the lobby). */
	readonly resetEvents: readonly string[];
	/** The command that records a finished game's result. Omit it if the table keeps no record. */
	record?(result: R): TC;
}

/** A TableHost of any table, for code that only touches the lifecycle. */
export type AnyTableHost = TableHost<any, any, any, any>;
