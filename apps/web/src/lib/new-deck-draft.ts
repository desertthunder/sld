/**
 * The New deck box's text, copied to `localStorage` as it changes, so leaving the library and coming back, in any tab,
 * finds it again. Tabs share the one draft, and the last write wins.
 */

/** The parts of `localStorage` the draft uses. */
export type DraftStorage = {
	getItem(key: string): unknown;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
};

/** The `localStorage` key that holds the New deck box's text. */
export const newDeckDraftKey = 'sld:new-deck-draft';

/** The stored draft, or an empty one when storage is blocked or holds none. */
export function readNewDeckDraft(storage: () => DraftStorage): string {
	try {
		const text = storage().getItem(newDeckDraftKey);
		return typeof text === 'string' ? text : '';
	} catch {
		return '';
	}
}

/** Stores `text` as the draft, or removes the draft when `text` is blank. */
export function writeNewDeckDraft(storage: () => DraftStorage, text: string): void {
	try {
		// A blank draft would come back as a box that looks empty yet turns away a paste elsewhere on the page.
		if (text.trim() === '') storage().removeItem(newDeckDraftKey);
		else storage().setItem(newDeckDraftKey, text);
	} catch {
		// An older draft left behind would come back in place of this text on the next visit, so it goes. The box keeps
		// its text until the page closes.
		try {
			storage().removeItem(newDeckDraftKey);
		} catch {
			// Storage that can't be reached holds no draft to bring back.
		}
	}
}

/** Removes the draft once a deck is made of `text`, unless a newer draft, from this tab or another, replaced it. */
export function clearNewDeckDraft(storage: () => DraftStorage, text: string): void {
	if (readNewDeckDraft(storage) === text) writeNewDeckDraft(storage, '');
}
