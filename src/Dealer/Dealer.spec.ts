import { expect } from 'chai';
import 'mocha';
import { AppEvent } from '../AppEvent/AppEvent';
import { Command, CommandResult } from '../Command/Command';
import { fail, ok } from '../Result/Result';
import { Arbiter } from './Arbiter';
import { Dealer } from './Dealer';
import { RoomBroadcaster } from './DealerEmitter';
import { TableHost } from './TableHost';

/*
 * A toy game to host: "race to three". Three players sit at a three-seat
 * table (not AXIS's two, on purpose); counting to three ends the game and
 * the last to count wins. The game has a secret the Arbiter keeps from
 * clients, as AXIS keeps its dice seed.
 */

class Ev<T extends string = string> extends AppEvent<T, any> {
	override readonly type: T;
	override readonly payload: any;
	constructor(type: T, payload: any = {}) {
		super();
		this.type = type;
		this.payload = payload;
	}
}

type Res = CommandResult<Ev, Cmd>;
interface Cmd<P = any> extends Command<Res, P> {}
const done = (events: Ev[], commands: Cmd[] = []): Res => ok({ events, commands });
const refuse = (message: string): Res => fail(new Error(message), { events: [], commands: [] });

// ─── The game ────────────────────────────────────────────────────────────────

interface Race { phase: 'setup' | 'playing' | 'over'; count: number; players: string[]; secret: number; winner: string | null }
interface Result { winner: string }

const EMPTY_RACE: Race = { phase: 'setup', count: 0, players: [], secret: 0, winner: null };

const raceReducer = (event: Ev, state: Race): Race => {
	switch (event.type) {
		case 'Started': return { ...state, phase: 'playing', players: event.payload.players, secret: event.payload.secret };
		case 'Counted': return { ...state, count: state.count + 1 };
		case 'Ended':   return { ...state, phase: 'over', winner: event.payload.winner };
		default:        return state;
	}
};

class Start implements Cmd<{ game?: Race; table: Table }> {
	constructor(public name: string, public params: { game?: Race; table: Table }) {}
	execute(): Res {
		return done([new Ev('Started', { players: this.params.table.seats, secret: 42 })]);
	}
}

class Count implements Cmd<{ game?: Race; by: string }> {
	constructor(public name: string, public params: { game?: Race; by: string }) {}
	execute(): Res {
		const { game, by } = this.params;
		if (game?.phase !== 'playing') return refuse('No game is being played.');
		const finish = game.count + 1 >= 3 ? [new Finish('Finish', { winner: by })] : [];
		return done([new Ev('Counted', { by })], finish);
	}
}

class Finish implements Cmd<{ game?: Race; winner: string }> {
	constructor(public name: string, public params: { game?: Race; winner: string }) {}
	execute(): Res {
		return done([new Ev('Ended', { winner: this.params.winner })]);
	}
}

const RACE: Arbiter<Race, Ev, Cmd, Table, Result> = {
	kind: 'race',
	initState: EMPTY_RACE,
	reducer: raceReducer,
	prepare: (command, state) => { command.params.game = state; },
	isIdle: state => state.phase === 'setup',
	start: table => new Start('Start', { table }),
	endEvents: ['Ended'],
	result: state => (state.phase === 'over' && state.winner ? { winner: state.winner } : null),
	forClients: state => ({ ...state, secret: 0 }),
	eventForClients: event => (event.type === 'Started' ? { ...event, payload: { ...event.payload, secret: 0 } } as Ev : event),
};

// ─── The table ───────────────────────────────────────────────────────────────

interface Table { seats: (string | null)[]; records: string[] }

const tableReducer = (event: Ev, state: Table): Table => {
	switch (event.type) {
		case 'Joined':   return { ...state, seats: state.seats.map((s, i) => (i === event.payload.seat ? event.payload.user : s)) };
		case 'Cleaned':  return { ...state, seats: state.seats.map(() => null) };
		case 'Recorded': return { ...state, records: [...state.records, event.payload.winner] };
		default:         return state;
	}
};

class Join implements Cmd<{ table?: Table; user: string }> {
	constructor(public name: string, public params: { table?: Table; user: string }) {}
	execute(): Res {
		const seat = this.params.table!.seats.indexOf(null);
		if (seat < 0) return refuse('The table is full.');
		return done([new Ev('Joined', { seat, user: this.params.user })]);
	}
}

class Clean implements Cmd<{ table?: Table }> {
	constructor(public name: string, public params: { table?: Table }) {}
	execute(): Res {
		return done([new Ev('Cleaned')]);
	}
}

class Record implements Cmd<{ table?: Table; result: Result }> {
	constructor(public name: string, public params: { table?: Table; result: Result }) {}
	execute(): Res {
		return done([new Ev('Recorded', { winner: this.params.result.winner })]);
	}
}

const THREE_SEATS: TableHost<Table, Ev, Cmd, Result> = {
	initState: { seats: [null, null, null], records: [] },
	reducer: tableReducer,
	prepare: (command, table) => { command.params.table = table; },
	isReady: table => table.seats.every(Boolean),
	startEvents: ['Joined'],
	resetEvents: ['Cleaned'],
	record: result => new Record('Record', { result }),
};

// ─── Specs ───────────────────────────────────────────────────────────────────

/** Lets the Dealer's deferred broadcasts and triggers run. */
const settle = async () => {
	for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve));
};

function setup() {
	const sent: { room: string; event: string; payload: any }[] = [];
	const broadcaster: RoomBroadcaster = { to: room => ({ emit: (event, payload) => sent.push({ room, event, payload }) }) };
	const dealer = new Dealer('room-1', broadcaster, RACE, THREE_SEATS);
	const join = (user: string) => dealer.executeTableCommand(new Join('Join', { user }));
	const count = (by: string) => dealer.executeGameCommand(new Count('Count', { by }));
	return { dealer, sent, join, count };
}

async function seated() {
	const t = setup();
	['ana', 'bo', 'cy'].forEach(t.join);
	await settle();
	return t;
}

describe('Dealer', () => {
	it('deals no game until the table is ready', async () => {
		const { dealer, join } = setup();
		join('ana');
		join('bo');
		await settle();
		expect(dealer.gameState.phase).to.equal('setup');

		join('cy');
		await settle();
		expect(dealer.gameState.phase).to.equal('playing');
		expect(dealer.gameState.players).to.deep.equal(['ana', 'bo', 'cy']);
	});

	it('runs follow-up commands, then records the result at the table', async () => {
		const { dealer, count } = await seated();
		count('ana');
		count('bo');
		count('cy');
		expect(dealer.gameState.phase).to.equal('over');
		expect(dealer.gameEvents.map(e => e.type)).to.deep.equal(['Started', 'Counted', 'Counted', 'Counted', 'Ended']);

		await settle();
		expect(dealer.tableState.records).to.deep.equal(['cy']);
	});

	it('shows clients only what the Arbiter allows, and its own listeners everything', async () => {
		const { dealer, sent } = setup();
		const heard: number[] = [];
		dealer.emitter.on('GameUpdate', ({ game }) => heard.push(game.secret));
		['ana', 'bo', 'cy'].forEach(user => dealer.executeTableCommand(new Join('Join', { user })));
		await settle();

		const update = sent.find(s => s.event === 'GameUpdate')!;
		expect(update.room).to.equal('room-1');
		expect(update.payload.game.secret).to.equal(0);
		expect(update.payload.events[0].payload.secret).to.equal(0);
		expect(dealer.gameState.secret).to.equal(42);
		expect(dealer.clientState.secret).to.equal(0);
		expect(heard).to.deep.equal([42]);
	});

	it('resets the game to the lobby when the table says so, and tells the room', async () => {
		const { dealer, sent, count } = await seated();
		['ana', 'bo', 'cy'].forEach(count);
		await settle();

		dealer.executeTableCommand(new Clean('Clean', {}));
		await settle();
		expect(dealer.gameState).to.deep.equal(EMPTY_RACE);
		expect(dealer.gameEvents).to.have.length(0);
		const delta = sent.find(s => s.event === 'DeltaUpdate')!;
		expect(delta.payload.kind).to.equal('race');
		expect(delta.payload.game.phase).to.equal('setup');
	});

	it('deals again on Play Again, but only at a ready table', async () => {
		const { dealer, count } = await seated();
		['ana', 'bo', 'cy'].forEach(count);
		dealer.restartGame();
		expect(dealer.gameState.phase).to.equal('playing');
		expect(dealer.gameState.count).to.equal(0);

		dealer.executeTableCommand(new Clean('Clean', {}));
		await settle();
		dealer.restartGame();
		expect(dealer.gameState.phase).to.equal('setup');
	});

	it('reports a refused command and leaves the game as it was', () => {
		const { dealer, count } = setup();
		const errors: unknown[] = [];
		dealer.emitter.on('GameError', ({ error }) => errors.push(error));

		const result = count('ana');
		expect(result.isFailure).to.equal(true);
		expect(errors).to.have.length(1);
		expect(dealer.gameState).to.deep.equal(EMPTY_RACE);
	});

	it('stops calling a listener once it is removed', async () => {
		const { dealer, join } = setup();
		let calls = 0;
		const listener = () => { calls++; };
		dealer.emitter.on('TableUpdate', listener);
		join('ana');
		await settle();
		dealer.emitter.off('TableUpdate', listener);
		join('bo');
		await settle();
		expect(calls).to.equal(1);
	});
});
