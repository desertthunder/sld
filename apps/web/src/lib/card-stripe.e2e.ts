import { expect, test, type Locator, type Page } from '@playwright/test';

const missingDeck = '/app/deck/00000000-0000-4000-8000-000000000000';

const cards: { name: string; open: (page: Page) => Promise<Locator> }[] = [
	{
		name: 'new-deck',
		async open(page) {
			await page.goto('/app');
			await expect(page.getByRole('heading', { level: 1, name: 'sld', exact: true })).toBeVisible({
				timeout: 30_000
			});
			return page.locator('section.new-deck');
		}
	},
	{
		name: 'deck-not-found',
		async open(page) {
			await page.goto(missingDeck);
			await expect(page.getByRole('heading', { level: 1, name: 'Deck not found' })).toBeVisible({
				timeout: 30_000
			});
			return page.locator('.card');
		}
	},
	{
		name: 'presenter-missing',
		async open(page) {
			await page.goto(`${missingDeck}/present`);
			await expect(page.getByRole('heading', { level: 1, name: 'Deck not found' })).toBeVisible({
				timeout: 30_000
			});
			return page.locator('.card');
		}
	},
	{
		name: 'page-not-found',
		async open(page) {
			await page.goto('/404');
			await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
			return page.locator('.card');
		}
	}
];

test.describe("a card's top stripe", () => {
	for (const card of cards) {
		for (const colorScheme of ['dark', 'light'] as const) {
			test(`on ${card.name} in the ${colorScheme} scheme, bends with the card's corners as pinned`, async ({
				page,
				browserName
			}) => {
				test.skip(browserName !== 'chromium', 'The screenshots are Chromium’s.');
				await page.setViewportSize({ width: 1280, height: 900 });
				await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
				const element = await card.open(page);
				const box = (await element.boundingBox())!;
				// The card's top edge and corners, with a little of the page around them, and none of its text.
				const clip = { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: 24 };
				await expect(page).toHaveScreenshot(`card-stripe-${card.name}-${colorScheme}.png`, { clip });
			});
		}
	}
});
