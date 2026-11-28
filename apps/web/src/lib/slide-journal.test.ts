import { describe, expect, it, vi } from 'vitest';
import {
	createSlideJournal,
	holdJournal,
	journaledEdits,
	journalKey,
	liveJournals,
	pruneJournals,
	type JournalLocks,
	type JournalStorage
} from '#lib/slide-journal.ts';

function memoryStorage(): JournalStorage & { items: Map<string, string> } {
	const items = new Map<string, string>();
	return {
		items,
		getItem: (key) => items.get(key),
		setItem: (key, value) => void items.set(key, value),
		removeItem: (key) => void items.delete(key),
		key: (index) => items.keys().toArray()[index],
		get length() {
			return items.size;
		}
	};
}

const blocked = (): JournalStorage => {
	throw new DOMException('The operation is insecure.', 'SecurityError');
};

// No other editor has the deck open.
const none: ReadonlySet<string> = new Set();

describe('the slide journal', () => {
	it('replays typing over the stored text when the deck opens, and keeps it until it is stored', () => {
		const storage = memoryStorage();
		const journal = createSlideJournal(() => storage, 'deck', 'closed');
		journal.record('a', '# One!', '# One');
		journal.record('a', '# One!!', '# One!');
		expect(journaledEdits(() => storage, 'deck', 'open', [{ id: 'a', markdown: '# One' }], none)).toEqual(
			new Map([['a', '# One!!']])
		);
		expect(storage.items.keys().toArray()).toEqual([journalKey('deck', 'open')]);
		createSlideJournal(() => storage, 'deck', 'open').stored('a', '# One!!');
		expect(storage.items.size).toBe(0);
	});

	it('keeps newer typing when an older write lands, and replays it over that write', () => {
		const storage = memoryStorage();
		const journal = createSlideJournal(() => storage, 'deck', 'first');
		journal.record('a', '# One!', '# One');
		journal.writing('a', '# One!');
		journal.record('a', '# One!!', '# One!');
		journal.stored('a', '# One!');
		expect(journaledEdits(() => storage, 'deck', 'second', [{ id: 'a', markdown: '# One!' }], none)).toEqual(
			new Map([['a', '# One!!']])
		);
	});

	it('drops typing over text another tab has since changed, and typing for a slide that is gone', () => {
		const storage = memoryStorage();
		const journal = createSlideJournal(() => storage, 'deck', 'closed');
		journal.record('a', '# One!', '# One');
		journal.record('b', '# Two!', '# Two');
		journal.record('c', '# Three', '# Three');
		expect(
			journaledEdits(
				() => storage,
				'deck',
				'open',
				[
					{ id: 'a', markdown: '# One, elsewhere' },
					{ id: 'c', markdown: '# Three' }
				],
				none
			)
		).toEqual(new Map());
		expect(storage.items.size).toBe(0);
	});

	it('removes a slide entry when the slide is gone', () => {
		const storage = memoryStorage();
		const journal = createSlideJournal(() => storage, 'deck', 'open');
		journal.record('a', '# One!', '# One');
		journal.drop('a');
		expect(storage.items.size).toBe(0);
	});

	it('keeps the text stored when typing began among a few bases while writes keep failing', () => {
		const storage = memoryStorage();
		const journal = createSlideJournal(() => storage, 'deck', 'open');
		journal.record('a', '1', '0');
		for (const text of ['1', '2', '3', '4', '5']) journal.writing('a', text);
		const entries = JSON.parse(storage.items.get(journalKey('deck', 'open'))!) as Record<
			string,
			{ bases: string[] }
		>;
		expect(entries.a!.bases).toEqual(['0', '3', '4', '5']);
	});

	it('removes a journal it cannot write, so an older entry is never replayed over newer text', () => {
		const storage = memoryStorage();
		const { setItem } = storage;
		// Storage this full takes a slide's text once, but not twice.
		storage.setItem = (key, value) => {
			if (value.length > 1500) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
			setItem(key, value);
		};
		const journal = createSlideJournal(() => storage, 'deck', 'closed');
		const typed = 'o'.repeat(1000);
		const pasted = 'p'.repeat(1000);
		journal.record('a', 'a', typed);
		journal.record('a', pasted, 'a');
		expect(storage.items.has(journalKey('deck', 'closed'))).toBe(false);
		journal.writing('a', pasted);
		journal.stored('a', pasted);
		expect(journaledEdits(() => storage, 'deck', 'open', [{ id: 'a', markdown: pasted }], none)).toEqual(new Map());
	});

	it('ignores a journal it cannot read, and works without storage', () => {
		const storage = memoryStorage();
		storage.setItem(journalKey('deck'), '{not json');
		storage.setItem(journalKey('deck', 'closed'), '[]');
		expect(journaledEdits(() => storage, 'deck', 'open', [{ id: 'a', markdown: '' }], none)).toEqual(new Map());
		expect(storage.items.size).toBe(0);
		const journal = createSlideJournal(blocked, 'deck', 'open');
		expect(() => {
			journal.record('a', '# One!', '# One');
			journal.writing('a', '# One!');
			journal.stored('a', '# One!');
			journal.drop('a');
		}).not.toThrow();
		expect(journaledEdits(blocked, 'deck', 'open', [{ id: 'a', markdown: '# One' }], none)).toEqual(new Map());
		expect(() => pruneJournals(blocked, [])).not.toThrow();
	});
	it('leaves the journal of an editor still open alone, and replays it once that editor closes', () => {
		const storage = memoryStorage();
		createSlideJournal(() => storage, 'deck', 'typing').record('a', '# One, typing', '# One');
		const slides = [{ id: 'a', markdown: '# One' }];
		const live = new Set([journalKey('deck', 'typing')]);
		expect(journaledEdits(() => storage, 'deck', 'opened', slides, live)).toEqual(new Map());
		expect(storage.items.keys().toArray()).toEqual([journalKey('deck', 'typing')]);
		expect(journaledEdits(() => storage, 'deck', 'reopened', slides, none)).toEqual(
			new Map([['a', '# One, typing']])
		);
		expect(storage.items.keys().toArray()).toEqual([journalKey('deck', 'reopened')]);
	});

	it('replays the shared journal of builds before, and removes it', () => {
		const storage = memoryStorage();
		storage.setItem(
			journalKey('deck'),
			JSON.stringify({ a: { text: '# One!', bases: ['# One'] }, b: { text: '# Two!', bases: ['# Two, before'] } })
		);
		const slides = [
			{ id: 'a', markdown: '# One' },
			{ id: 'b', markdown: '# Two' }
		];
		expect(journaledEdits(() => storage, 'deck', 'open', slides, none)).toEqual(new Map([['a', '# One!']]));
		expect(storage.items.keys().toArray()).toEqual([journalKey('deck', 'open')]);
		createSlideJournal(() => storage, 'deck', 'open').stored('a', '# One!');
		expect(storage.items.size).toBe(0);
	});

	it('keeps the closed journals when the journal they move to cannot be written', () => {
		const storage = memoryStorage();
		createSlideJournal(() => storage, 'deck', 'closed').record('a', '# One!', '# One');
		const { setItem } = storage;
		storage.setItem = (key, value) => {
			if (key === journalKey('deck', 'open'))
				throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
			setItem(key, value);
		};
		const slides = [{ id: 'a', markdown: '# One' }];
		expect(journaledEdits(() => storage, 'deck', 'open', slides, none)).toEqual(new Map([['a', '# One!']]));
		expect(storage.items.keys().toArray()).toEqual([journalKey('deck', 'closed')]);
		storage.setItem = setItem;
		expect(journaledEdits(() => storage, 'deck', 'reopened', slides, none)).toEqual(new Map([['a', '# One!']]));
		expect(storage.items.keys().toArray()).toEqual([journalKey('deck', 'reopened')]);
	});

	it('replays the latest typing of the closed editors whose base matches, and removes every closed journal', () => {
		const storage = memoryStorage();
		let now = 1000;
		const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
		storage.setItem(journalKey('deck'), JSON.stringify({ a: { text: '# One, shared', bases: ['# One'] } }));
		createSlideJournal(() => storage, 'deck', 'later').record('a', '# One, later', '# One');
		now = 500;
		createSlideJournal(() => storage, 'deck', 'earlier').record('a', '# One, earlier', '# One');
		now = 2000;
		createSlideJournal(() => storage, 'deck', 'elsewhere').record('a', '# One, elsewhere', '# One, gone');
		createSlideJournal(() => storage, 'other', 'closed').record('a', '# Other!', '# Other');
		clock.mockRestore();
		expect(journaledEdits(() => storage, 'deck', 'open', [{ id: 'a', markdown: '# One' }], none)).toEqual(
			new Map([['a', '# One, later']])
		);
		expect(new Set(storage.items.keys())).toEqual(
			new Set([journalKey('deck', 'open'), journalKey('other', 'closed')])
		);
	});
});

describe('pruneJournals', () => {
	it('removes the journals of decks that are gone and leaves everything else', () => {
		const storage = memoryStorage();
		createSlideJournal(() => storage, 'kept', 'tab').record('a', '# One!', '# One');
		createSlideJournal(() => storage, 'gone', 'tab').record('a', '# One!', '# One');
		storage.setItem(journalKey('kept'), '{}');
		storage.setItem(journalKey('gone'), '{}');
		storage.setItem('sld:pane-widths', '{}');
		pruneJournals(() => storage, ['kept']);
		expect(storage.items.keys().toArray()).toEqual([
			journalKey('kept', 'tab'),
			journalKey('kept'),
			'sld:pane-widths'
		]);
	});

	it("keeps each editor's journal through the deck list of builds before", () => {
		const storage = memoryStorage();
		createSlideJournal(() => storage, 'deck', 'closed').record('a', '# One!', '# One');
		storage.setItem(journalKey('deck'), '{}');
		storage.setItem(journalKey('gone'), '{}');
		// What the deck list of builds before removed, given the decks it lists.
		const kept = new Set([journalKey('deck')]);
		for (const key of storage.items.keys()) {
			if (key.startsWith('sld:journal:') && !kept.has(key)) storage.removeItem(key);
		}
		expect(storage.items.keys().toArray()).toEqual([journalKey('deck', 'closed'), journalKey('deck')]);
	});
});

function memoryLocks(): JournalLocks {
	const held = new Set<string>();
	return {
		request: (async (name: string, callback: (lock: Lock | null) => Promise<void>) => {
			held.add(name);
			try {
				await callback({ name, mode: 'exclusive' });
			} finally {
				held.delete(name);
			}
		}) as LockManager['request'],
		query: async () => ({ held: [...held].map((name) => ({ name, mode: 'exclusive' as const })), pending: [] })
	};
}

// A navigator without Web Locks, as in a page that isn't a secure context.
const withoutLocks: { locks?: JournalLocks } = {};

const failingLocks = (): JournalLocks => ({
	request: () => Promise.reject(new DOMException('No locks here.', 'SecurityError')),
	query: () => Promise.reject(new DOMException('No locks here.', 'SecurityError'))
});

describe('journal locks', () => {
	it('counts a journal as live from when its lock is held until it is let go', async () => {
		const locks = memoryLocks();
		const key = journalKey('deck', 'open');
		const release = await holdJournal(() => locks, key);
		await holdJournal(() => locks, 'another-app-lock');
		expect(await liveJournals(() => locks)).toEqual(new Set([key]));
		release();
		await vi.waitFor(async () => expect(await liveJournals(() => locks)).toEqual(new Set()));
	});

	it('holds nothing and counts no journal live without Web Locks', async () => {
		const release = await holdJournal(() => withoutLocks.locks, journalKey('deck', 'open'));
		expect(() => release()).not.toThrow();
		expect(await liveJournals(() => withoutLocks.locks)).toEqual(new Set());
		await expect(holdJournal(failingLocks, journalKey('deck', 'open'))).resolves.toBeTypeOf('function');
		expect(await liveJournals(failingLocks)).toEqual(new Set());
	});
});
