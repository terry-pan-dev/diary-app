/**
 * 報數 (FRONTEND.md §4.5, spec §7): accessibility, and the account page.
 * Its rules (reports, backdating, auto-submit, what is recited) are proven in the integration tests.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures.js';

test(
  '報數 passes axe in both themes and fits at the largest text size',
  { tag: '@every' },
  async ({ userPage: page }) => {
    await page.goto('/count');
    await expect(page.getByRole('progressbar')).toBeVisible();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target)}`)).toEqual([]);
    }
    await page.evaluate(() => (document.documentElement.style.fontSize = '22px'));
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  },
);

test('the account page saves the profile and the preferred contact, keeping the other, and lists this device', async ({
  userPage: page,
  t,
}) => {
  // The seeded student has a confirmed email on file.
  const { email } = (await (await page.request.get('/api/me')).json()).user;
  expect(email).toBeTruthy();

  await page.goto('/me');
  const name = page.getByRole('textbox', { name: new RegExp(`^${t('profile.name')}`) });
  const value = `Nguyễn Văn ${Date.now() % 1000}`;
  await name.fill(value);
  // Phone instead of email: only the chosen one is asked for, and the email on file is kept.
  await page.getByRole('radio', { name: t('register.phone'), exact: true }).check();
  await page
    .getByRole('textbox', { name: new RegExp(`^${t('register.phone')}`) })
    .fill('+84 90 555 0123');
  await page.getByRole('button', { name: t('account.saveProfile') }).click();
  await expect(page.getByText(t('account.profileSaved'))).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue(value);
  await expect(page.getByRole('radio', { name: t('register.phone'), exact: true })).toBeChecked();
  const saved = (await (await page.request.get('/api/me')).json()).user;
  expect(saved.email).toBe(email);
  expect(saved.profile).toMatchObject({ phone: '+84 90 555 0123', contact: 'phone' });
  await expect(page.getByText(t('account.thisDevice'), { exact: true })).toBeVisible();
  // "儲存空間：已使用 1 KB" / "Storage: 1 KB used", whatever the size.
  const [before, after] = t('account.storage').split('{size}');
  await expect(
    page.getByText(`${before}`, { exact: false }).filter({ hasText: after ?? '' }),
  ).toBeVisible();
});
