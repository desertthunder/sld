<script lang="ts">
	import { page } from '$app/state';
	import type { Database } from '#lib/database.ts';
	import { hearDeckChanges, type DeckChanges } from '#lib/deck-signal.ts';
	import type { DeckWithSlides } from '#lib/decks.ts';
	import DeckEditor from '#lib/DeckEditor.svelte';
	import DeckNotFound from '#lib/DeckNotFound.svelte';
	import EditorFrame from '#lib/EditorFrame.svelte';
	import type { Scheme } from '#lib/scheme-compiler.ts';
	import { loadSchemes } from '#lib/schemes.ts';
	import { holdJournal, journalKey, liveJournals, type SlideJournalWriter } from '#lib/slide-journal.ts';

	type Loaded =
		| { status: 'loading' }
		| { status: 'missing'; isDeleted?: boolean; isUnsaved?: boolean }
		| {
				status: 'found';
				database: Database;
				deck: DeckWithSlides;
				schemes: Scheme[];
				deckChanges: DeckChanges;
				journal: SlideJournalWriter;
		  };

	const view: { loaded: Loaded } = $state({ loaded: { status: 'loading' } });
	const locks = () => navigator.locks;

	async function load(id: string, deckChanges: DeckChanges): Promise<Loaded> {
		const [{ openDatabase }, { getDeck, insertSlide }, schemes] = await Promise.all([
			import('#lib/database.ts'),
			import('#lib/decks.ts'),
			loadSchemes()
		]);
		const database = await openDatabase();
		let deck = await getDeck(database, id);
		if (deck && deck.slides.length === 0) {
			await insertSlide(database, deck.id, 0, '');
			deck = await getDeck(database, id);
		}
		if (!deck) return { status: 'missing' };
		const writer = crypto.randomUUID();
		// The lock is held before the journals are read, so a tab that reads them later leaves this one's alone. One reading
		// them a moment before may take what this one replays too, and both write it.
		const release = await holdJournal(locks, journalKey(deck.id, writer));
		const live = await liveJournals(locks);
		return { status: 'found', database, deck, schemes, deckChanges, journal: { writer, live, release } };
	}

	$effect(() => {
		const id = page.params.id ?? '';
		let isCurrent = true;
		// Hearing starts before the deck is read, so another tab's write meanwhile still reaches the editor.
		const deckChanges = hearDeckChanges(id);
		view.loaded = { status: 'loading' };
		void (async () => {
			const loaded = await load(id, deckChanges);
			if (isCurrent) view.loaded = loaded;
			else if (loaded.status === 'found') loaded.journal.release();
		})();
		return () => {
			isCurrent = false;
			deckChanges.stop();
		};
	});
</script>

{#if view.loaded.status === 'found'}
	{#key view.loaded.deck.id}
		<DeckEditor
			database={view.loaded.database}
			deck={view.loaded.deck}
			deckChanges={view.loaded.deckChanges}
			journal={view.loaded.journal}
			schemes={view.loaded.schemes}
			onmissing={(isUnsaved) => (view.loaded = { status: 'missing', isDeleted: true, isUnsaved })} />
	{/key}
{:else if view.loaded.status === 'missing'}
	<DeckNotFound isDeleted={view.loaded.isDeleted} isUnsaved={view.loaded.isUnsaved} />
{:else}
	<EditorFrame>
		<div aria-busy="true"></div>
	</EditorFrame>
{/if}
