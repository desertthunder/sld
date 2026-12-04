import { describe, expect, it } from 'vitest';
import {
	clearNewDeckDraft,
	newDeckDraftKey,
	readNewDeckDraft,
	writeNewDeckDraft,
	type DraftStorage
} from '#lib/new-deck-draft.ts';

function memoryStorage(): DraftStorage & { items: Map<string, string> } {
	const items = new Map<string, string>();
	return {
		items,
		getItem: (key) => items.get(key),
		setItem: (key, value) => void items.set(key, value),
		removeItem: (key) => void items.delete(key)
	};
}

function blocked(): never {
	throw new DOMException('The operation is insecure.', 'SecurityError');
}

describe('readNewDeckDraft', () => {
	it('reads the stored draft', () => {
		const storage = memoryStorage();
		storage.items.set(newDeckDraftKey, '# Talk\n\n---\n\nNext');
		expect(readNewDeckDraft(() => storage)).toBe('# Talk\n\n---\n\nNext');
	});

	it('reads an empty draft when none is stored', () => {
		expect(readNewDeckDraft(() => memoryStorage())).toBe('');
	});

	it('reads an empty draft when storage is blocked', () => {
		expect(readNewDeckDraft(blocked)).toBe('');
		expect(readNewDeckDraft(() => ({ ...memoryStorage(), getItem: blocked }))).toBe('');
	});
});

describe('writeNewDeckDraft', () => {
	it('stores the text, and the last write wins', () => {
		const storage = memoryStorage();
		writeNewDeckDraft(() => storage, '# One');
		writeNewDeckDraft(() => storage, '# Two');
		expect(storage.items.get(newDeckDraftKey)).toBe('# Two');
	});

	it('removes the draft when the box is emptied', () => {
		const storage = memoryStorage();
		writeNewDeckDraft(() => storage, '# One');
		writeNewDeckDraft(() => storage, '');
		expect(storage.items.has(newDeckDraftKey)).toBe(false);
	});

	it('removes the draft when the box holds only blank lines or spaces', () => {
		const storage = memoryStorage();
		writeNewDeckDraft(() => storage, '# One');
		writeNewDeckDraft(() => storage, ' \n\t\n');
		expect(storage.items.has(newDeckDraftKey)).toBe(false);
	});

	it('removes an older draft when storage is full, so it never comes back over newer text', () => {
		const storage = memoryStorage();
		writeNewDeckDraft(() => storage, '# Older');
		const full = {
			...storage,
			setItem: () => {
				throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
			}
		};
		expect(() => writeNewDeckDraft(() => full, '# Newer')).not.toThrow();
		expect(storage.items.has(newDeckDraftKey)).toBe(false);
	});

	it('does nothing when storage is blocked', () => {
		expect(() => writeNewDeckDraft(blocked, '# Talk')).not.toThrow();
		expect(() => writeNewDeckDraft(blocked, '')).not.toThrow();
	});
});

describe('clearNewDeckDraft', () => {
	it('removes the draft the deck was made of', () => {
		const storage = memoryStorage();
		writeNewDeckDraft(() => storage, '# Talk');
		clearNewDeckDraft(() => storage, '# Talk');
		expect(storage.items.has(newDeckDraftKey)).toBe(false);
	});

	it('keeps a newer draft, typed meanwhile in this tab or another', () => {
		const storage = memoryStorage();
		writeNewDeckDraft(() => storage, '# Talk, and more');
		clearNewDeckDraft(() => storage, '# Talk');
		expect(storage.items.get(newDeckDraftKey)).toBe('# Talk, and more');
	});

	it('does nothing when storage is blocked', () => {
		expect(() => clearNewDeckDraft(blocked, '# Talk')).not.toThrow();
	});
});
