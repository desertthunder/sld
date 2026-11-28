/**
 * Slide text typed but not yet stored, copied to `localStorage` on every change. The database writes in a worker that
 * dies with the tab, so a write that hasn't landed when the tab closes is lost; the copy lands at once, and the next
 * time the deck opens it is saved.
 *
 * Each open editor keeps its own journal, under a writer id, and holds a Web Lock of the same name while it is open. A
 * deck that opens replays only the journals whose lock nobody holds, so it never takes up typing another tab is still
 * saving and writes it later over that tab's newer text.
 */

/** The parts of `localStorage` the journal uses. */
export type JournalStorage = {
	readonly length: number;
	key(index: number): unknown;
	getItem(key: string): unknown;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
};

// Builds before kept one journal per deck under `sharedPrefix`, and their deck list removes every key under it but
// those, so each editor's journal sits under a prefix those builds leave alone.
const sharedPrefix = 'sld:journal:';
const prefix = 'sld:editor-journal:';

/**
 * The `localStorage` key, and Web Lock name, of the journal that `writer` keeps for the deck `deckId`. Without a writer
 * it is the key one journal per deck was kept under before, which every tab shared.
 */
export function journalKey(deckId: string, writer?: string): string {
	return writer === undefined ? `${sharedPrefix}${deckId}` : `${prefix}${deckId}:${writer}`;
}

/** The deck whose journal `key` holds, if it holds one. */
function journalDeck(key: string): string | undefined {
	if (key.startsWith(prefix)) return key.slice(prefix.length).split(':', 1)[0];
	return key.startsWith(sharedPrefix) ? key.slice(sharedPrefix.length) : undefined;
}

/**
 * A slide's text not yet known to be stored, and the stored texts it was typed over: the text stored when typing began,
 * and the texts since sent to be written, which may have landed. `at` is when it was typed, in milliseconds since the
 * epoch; entries from before journals had writers lack it.
 */
type Entry = { text: string; bases: string[]; at?: number };

type Entries = Record<string, Entry>;

// The first base is the text stored when typing began, and stays while writes keep failing.
const maxBases = 4;

function isEntry(value: unknown): value is Entry {
	if (typeof value !== 'object' || value === null) return false;
	const { text, bases, at } = value as Record<string, unknown>;
	return (
		typeof text === 'string' &&
		Array.isArray(bases) &&
		bases.every((base) => typeof base === 'string') &&
		(at === undefined || typeof at === 'number')
	);
}

function read(storage: () => JournalStorage, key: string): Entries {
	let value: unknown;
	try {
		const text = storage().getItem(key);
		value = typeof text === 'string' ? JSON.parse(text) : {};
	} catch {
		return {};
	}
	return typeof value !== 'object' || value === null
		? {}
		: (Object.fromEntries(Object.entries(value).filter(([, entry]) => isEntry(entry))) as Entries);
}

function remove(storage: () => JournalStorage, key: string) {
	try {
		storage().removeItem(key);
	} catch {
		// Storage that can't be reached holds no journal to replay.
	}
}

/** Writes the journal `key`, resolving to whether it now holds `entries`. */
function didWrite(storage: () => JournalStorage, key: string, entries: Entries): boolean {
	if (Object.keys(entries).length === 0) {
		remove(storage, key);
		return true;
	}
	try {
		storage().setItem(key, JSON.stringify(entries));
		return true;
	} catch {
		// An entry left as it was could later be replayed over newer text, so a journal that can't be written goes. Without
		// it the app still works; only typing in a tab that closes before its write lands is lost.
		remove(storage, key);
		return false;
	}
}

function update(storage: () => JournalStorage, key: string, change: (entries: Entries) => void) {
	const entries = read(storage, key);
	change(entries);
	didWrite(storage, key, entries);
}

function withBase(bases: readonly string[], base: string): string[] {
	const unique = [...new Set([...bases, base])];
	return unique.length > maxBases ? [unique[0]!, ...unique.slice(1 - maxBases)] : unique;
}

export type SlideJournal = {
	/** Copies a change to a slide's text, typed over `stored` when nothing for the slide is in the journal yet. */
	record(slideId: string, text: string, stored: string): void;
	/** Notes that `text` is being written, so finding it stored later means no other tab wrote over it. */
	writing(slideId: string, text: string): void;
	/** Notes that `text` is stored, removing the slide's entry when nothing newer was typed. */
	stored(slideId: string, text: string): void;
	/** Removes the slide's entry, such as when the slide is gone. */
	drop(slideId: string): void;
};

/** The journal that `writer` keeps for the deck `deckId`. */
export function createSlideJournal(storage: () => JournalStorage, deckId: string, writer: string): SlideJournal {
	const key = journalKey(deckId, writer);
	return {
		record(slideId, text, stored) {
			update(storage, key, (entries) => {
				entries[slideId] = { text, bases: entries[slideId]?.bases ?? [stored], at: Date.now() };
			});
		},
		writing(slideId, text) {
			update(storage, key, (entries) => {
				const entry = entries[slideId];
				if (entry) entry.bases = withBase(entry.bases, text);
			});
		},
		stored(slideId, text) {
			update(storage, key, (entries) => {
				const entry = entries[slideId];
				if (!entry) return;
				if (entry.text === text) delete entries[slideId];
				else entry.bases = [text];
			});
		},
		drop(slideId) {
			update(storage, key, (entries) => {
				delete entries[slideId];
			});
		}
	};
}

/** The keys of the journals kept for the deck `deckId`, by any writer. */
function journalKeys(storage: () => JournalStorage, deckId: string): string[] {
	const keys: string[] = [];
	try {
		const store = storage();
		for (let index = 0; index < store.length; index++) {
			const key = store.key(index);
			if (typeof key === 'string' && journalDeck(key) === deckId) keys.push(key);
		}
	} catch {
		// Storage that can't be reached holds no journal to replay.
	}
	return keys;
}

/**
 * The text to save for each slide of `slides`, as the deck `deckId` opens in `writer`'s editor, from the journals of
 * editors that have closed: those not in `live`, and the one shared journal of the builds before. Of the entries for a
 * slide whose base is still its stored text, the latest typed wins, and it moves to `writer`'s journal until it is
 * stored. Once that journal holds it, the closed editors' journals go, so an entry for a slide that is gone, or whose
 * stored text another tab changed, never writes over newer text; so does one whose text is already stored.
 */
export function journaledEdits(
	storage: () => JournalStorage,
	deckId: string,
	writer: string,
	slides: readonly { id: string; markdown: string }[],
	live: ReadonlySet<string>
): Map<string, string> {
	const stored = new Map(slides.map(({ id, markdown }) => [id, markdown]));
	const own = journalKey(deckId, writer);
	const chosen: Entries = {};
	const closed = journalKeys(storage, deckId).filter((key) => key !== own && !live.has(key));
	for (const key of closed) {
		const entries = Object.entries(read(storage, key));
		for (const [id, entry] of entries) {
			const markdown = stored.get(id);
			if (markdown === undefined || markdown === entry.text || !entry.bases.includes(markdown)) continue;
			const latest = chosen[id];
			if (!latest || (entry.at ?? 0) > (latest.at ?? 0)) chosen[id] = entry;
		}
	}
	if (didWrite(storage, own, Object.assign(read(storage, own), chosen))) {
		for (const key of closed) remove(storage, key);
	}
	return new Map(Object.entries(chosen).map(([id, { text }]) => [id, text]));
}

/** The editor that keeps a journal: its writer id, the journals open editors held as it opened, and its lock's release. */
export type SlideJournalWriter = { writer: string; live: ReadonlySet<string>; release: () => void };

/** The parts of the Web Locks API the journal uses. */
export type JournalLocks = Pick<LockManager, 'request' | 'query'>;

/**
 * Holds the lock that marks the journal `key` as in use, resolving once it is held to the function that lets it go.
 * Without Web Locks nothing is held, and other tabs replay the journal as they did when every tab shared one.
 */
export async function holdJournal(locks: () => JournalLocks | undefined, key: string): Promise<() => void> {
	const { promise: released, resolve: release } = Promise.withResolvers<void>();
	const { promise: held, resolve: hold } = Promise.withResolvers<() => void>();
	const request = async (manager: JournalLocks) => {
		try {
			await manager.request(key, () => {
				hold(release);
				return released;
			});
		} catch {
			hold(release);
		}
	};
	try {
		const manager = locks();
		if (!manager) return release;
		void request(manager);
	} catch {
		return release;
	}
	return held;
}

/** The journals that open editors hold, by key, or none when Web Locks can't say. */
export async function liveJournals(locks: () => JournalLocks | undefined): Promise<ReadonlySet<string>> {
	try {
		const { held = [] } = (await locks()?.query()) ?? {};
		return new Set(held.flatMap(({ name }) => (name?.startsWith(prefix) ? [name] : [])));
	} catch {
		return new Set();
	}
}

/** Removes the journals of decks not in `deckIds`, such as deleted ones. */
export function pruneJournals(storage: () => JournalStorage, deckIds: readonly string[]): void {
	const kept = new Set(deckIds);
	try {
		const store = storage();
		const stale: string[] = [];
		for (let index = 0; index < store.length; index++) {
			const key = store.key(index);
			if (typeof key !== 'string') continue;
			const deckId = journalDeck(key);
			if (deckId !== undefined && !kept.has(deckId)) stale.push(key);
		}
		for (const key of stale) store.removeItem(key);
	} catch {
		// The journals stay until the next time the decks are listed.
	}
}
