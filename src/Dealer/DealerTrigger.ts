import type { AnyDealer } from './Dealer';

/**
 * An automatic reaction of the {@link Dealer} to an event, table or game.
 * After every successful command the Dealer offers each of its events to
 * every trigger; a trigger whose `if` holds runs its `effect`.
 */
export type DealerTrigger = {
	/** Whether the trigger fires for this event. */
	if: (dealer: AnyDealer, eventType: string) => boolean;
	/** What the Dealer does when it fires. */
	effect: (dealer: AnyDealer, eventType: string) => void;
};

/**
 * The lifecycle every hosted game shares. The game's {@link Arbiter} and its
 * table's {@link TableHost} supply the specifics: which events count, when the
 * table is ready, what a result is and how the table records it.
 */
export const DEALER_TRIGGERS: readonly DealerTrigger[] = [
	/** Deal a game when the table becomes ready and none is in progress. */
	{
		if: (dealer, type) =>
			dealer.tableHost.startEvents.includes(type)
			&& dealer.tableHost.isReady(dealer.tableState)
			&& dealer.arbiter.isIdle(dealer.gameState),
		effect: dealer => dealer.startGame(),
	},

	/**
	 * Reset the game when the table says so (it was cleaned, say), so the next
	 * session starts fresh. resetGame broadcasts the reset, so clients return
	 * to the lobby instead of staying on the finished game.
	 */
	{
		if: (dealer, type) => dealer.tableHost.resetEvents.includes(type),
		effect: dealer => dealer.resetGame(),
	},

	/** Record the result when the game says it has ended, if the table keeps records. */
	{
		if: (dealer, type) => !!dealer.tableHost.record && dealer.arbiter.endEvents.includes(type),
		effect: dealer => {
			const result = dealer.arbiter.result(dealer.gameState);
			if (result !== null && dealer.tableHost.record) dealer.executeTableCommand(dealer.tableHost.record(result));
		},
	},
];
