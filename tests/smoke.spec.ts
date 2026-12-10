import { expect, test } from '@playwright/test';

test('Veeva Product Studio loads sample brief and prototype main interaction works', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByText('Veeva Product Studio')).toBeVisible();
  await expect(page.locator('#raw-brief-input')).toHaveValue(/refund/i);

  const frame = page.frameLocator('#prototype-frame');
  await expect(frame.getByRole('heading', { name: 'Instant Refund Request' })).toBeVisible();

  await frame.locator('#reason').selectOption('late');
  await frame.getByRole('button', { name: /Original Card/ }).click();
  await frame.getByRole('button', { name: 'Confirm Instant Refund' }).click();

  await expect(frame.locator('#refund-result')).toContainText(
    'Refund approved! Reason: "Arrived too late" via Original Card ($64.00).'
  );
});

test('PM intake -> AI clarification -> Plan & Greenlight -> Prompt refine -> In-browser E2E test runner', async ({ page }) => {
  await page.goto('/');

  // 1. PM writes plain-text brief with conflict and triggers AI clarification
  const rawInput = page.locator('#raw-brief-input');
  await expect(rawInput).toBeVisible();
  await rawInput.fill('Customers want instant refunds, and finance wants manual review on large orders.');

  await page.locator('#clarify-btn').click();
  await expect(page.getByText('Conflict check')).toBeVisible();

  // 2. Answer clarification and lock requirements -> creates Plan
  const firstAnswer = page.locator('.qa-answer-input').first();
  await firstAnswer.fill('Instant up to $150; manual review above $150.');
  await page.locator('#lock-spec-btn').click();

  await expect(page.locator('.spec-card')).toContainText('Locked ✓');
  await expect(page.locator('#plan-arch')).toBeVisible();

  // 3. Call Specialist modal opens & closes with Escape, then Greenlight plan
  await page.locator('#call-plan-expert-btn').click();
  await expect(page.getByRole('heading', { name: 'Call in a Specialist' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Call in a Specialist' })).toBeHidden();

  await page.locator('#greenlight-btn').click();
  await expect(page.locator('#ai-prompt-input')).toBeVisible();

  // 4. Apply AI prompt refinement in Build tab
  await page.locator('#ai-prompt-input').fill('Add Damaged item and live payout total');
  await page.locator('#ai-refine-btn').click();
  await expect(page.locator('#creator-summary')).toHaveValue(/Damaged item/i);

  // 5. Switch to Preview & run real in-browser E2E checks
  await page.locator('#tab-preview-btn').click();
  await page.locator('#run-e2e-btn').click();
  await expect(page.locator('.e2e-summary')).toContainText('4/4 Passed');
  await expect(page.locator('.e2e-details')).toContainText('Primary workflow completes');
});
