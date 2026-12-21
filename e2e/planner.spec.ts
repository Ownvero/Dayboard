import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` }) : null);
const add = async (page: Page, text: string) => {
  await page.getByLabel('Quick add').fill(text);
  await page.getByLabel('Quick add').press('Enter');
  await expect(page.getByLabel('Quick add')).toHaveValue('');
};
const check = async (page: Page, name: string) => {
  await shot(page, name);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} fits the screen`).toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`), name).toEqual([]);
};

test('a morning with the planner', async ({ page }) => {
  const phone = test.info().project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text()); });
  await page.clock.install({ time: new Date('2026-12-23T10:20:00Z') });
  await page.goto('/');
  await page.getByLabel('Password').fill('a long test password');
  await page.getByRole('button', { name: 'Create planner' }).click();
  await expect(page.getByRole('heading', { name: 'Wednesday 23 December' })).toBeVisible();

  await test.step('quick add puts things in the right place', async () => {
    for (const t of ['gym 7am every monday, wednesday and friday', 'record two reels 9-10:30am', 'edit client video 11am for 2h!', 'call with Sam 11:30am for 30m', 'send invoices today!', 'edit podcast 2pm for 3h', 'edit client video tomorrow 2pm', 'buy a new tripod', 'script january videos thursday 10am']) await add(page, t);
    await expect(page.getByRole('button', { name: /^Edit client video, 11:00 to 13:00/ })).toBeVisible();
    await expect(page.locator('section', { hasText: 'Inbox' }).getByText('Buy a new tripod')).toBeVisible();
  });
  await test.step('habits', async () => {
    await page.getByRole('link', { name: 'Accountability' }).click();
    await page.getByLabel('Habit', { exact: true }).fill('Gym');
    await page.getByLabel('Goal it serves').fill('Get to 80kg');
    await page.getByRole('button', { name: 'Add habit' }).click();
    await page.getByRole('button', { name: 'Gym, Monday 21 December' }).click();
    await expect(page.getByText('1 of 3 this week')).toBeVisible();
    await page.getByRole('link', { name: 'Today' }).click();
  });
  await test.step('finish, edit, drop and undo', async () => {
    await page.locator('.timeline').getByRole('button', { name: 'Done: Record two reels' }).click();
    await expect(page.locator('.timeline').getByRole('button', { name: 'Done: Record two reels' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: /^Buy a new tripod/ }).click();
    await shot(page, 'dialog');
    const [ink, fill] = await page.getByRole('button', { name: 'Save' }).evaluate((b) => { const c = getComputedStyle(b); return [c.color, c.backgroundColor]; });
    expect(ink, 'the Save label is readable').not.toBe(fill);
    await page.getByRole('button', { name: 'Drop it' }).click();
    await expect(page.getByText('Buy a new tripod', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Buy a new tripod', { exact: true })).toBeVisible();
  });
  await test.step('finishing a gym block ticks the habit', async () => {
    await page.locator('.timeline').getByRole('button', { name: 'Done: Gym' }).click();
    await expect(page.getByText('2 of 3 this week')).toBeVisible();
  });
  await check(page, 'today');

  if (!phone) await test.step('drag a block to another time and it stays there', async () => {
    const b = page.getByRole('button', { name: /^Edit podcast, 14:00/ });
    await b.scrollIntoViewIfNeeded();
    const r = (await b.boundingBox())!;
    await page.mouse.move(r.x + 40, r.y + 10); await page.mouse.down();
    await page.mouse.move(r.x + 40, r.y + 40, { steps: 4 }); await page.mouse.move(r.x + 40, r.y + 66, { steps: 4 }); await page.mouse.up();
    await expect(page.getByRole('button', { name: /^Edit podcast, 15:00/ })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: /^Edit podcast, 15:00/ })).toBeAttached();
  });
  await page.getByRole('link', { name: 'Week' }).click();
  if (phone) await page.getByRole('button', { name: 'Thu 24 December' }).click();
  await expect(page.getByRole('button', { name: /^Script january videos/i })).toBeAttached();
  await check(page, 'week');
  await page.getByRole('link', { name: 'Accountability' }).click();
  await expect(page.getByText('2 finished, 0 missed')).toBeVisible();
  await check(page, 'track');
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByText('Mon, Wed, Fri at 07:00')).toBeVisible();
  await check(page, 'settings');
  expect(errors).toEqual([]);
});
