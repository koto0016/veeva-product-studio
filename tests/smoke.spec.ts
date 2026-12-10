import { expect, test } from '@playwright/test';

test('Veeva Product Studio loads sample brief and prototype main interaction works', async ({ page }) => {
  await page.goto('/');

  // Workspace & sample brief loaded
  await expect(page.getByText('Veeva Product Studio')).toBeVisible();
  await expect(page.locator('#brief-who')).toHaveValue(/Online shoppers/);

  // Prototype iframe loaded and its main interaction works
  const frame = page.frameLocator('#prototype-frame');
  await expect(frame.getByRole('heading', { name: 'Instant Refund Request' })).toBeVisible();

  await frame.locator('#reason').selectOption('late');
  await frame.getByRole('button', { name: /Original Card/ }).click();
  await frame.getByRole('button', { name: 'Confirm Instant Refund' }).click();

  await expect(frame.locator('#refund-result')).toContainText(
    'Refund approved! Reason: "Arrived too late" via Original Card ($64.00).'
  );
});

test('Unsaved brief draft persists across tab switches and modals close with Escape', async ({ page }) => {
  await page.goto('/');

  const whoInput = page.locator('#brief-who');
  await expect(whoInput).toHaveValue(/Online shoppers/);

  await whoInput.fill('Online shoppers returning damaged items');
  await page.locator('#tab-creator-btn').click();
  await expect(page.locator('#creator-html')).toBeVisible();

  await page.locator('#tab-preview-btn').click();
  await expect(whoInput).toHaveValue('Online shoppers returning damaged items');

  await page.locator('#call-specialist-btn').click();
  await expect(page.getByRole('heading', { name: 'Call in a Specialist' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Call in a Specialist' })).toBeHidden();
});
