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

test('Auto-detects scope, clarifies conflict, greenlights plan, refines with prompt, and passes E2E', async ({ page }) => {
  await page.goto('/');

  // 1. PM writes plain-text brief (no scope buttons needed) -> AI detects scope + conflict
  const rawInput = page.locator('#raw-brief-input');
  await expect(rawInput).toBeVisible();
  await rawInput.fill(
    'Build an entire app portal with roles where customers get instant refunds and finance does manual review.'
  );

  await page.locator('#clarify-btn').click();
  await expect(page.getByText('Conflict check')).toBeVisible();
  await expect(page.locator('.subcard').first()).toContainText('Full App');

  // 2. Answer clarification and lock requirements -> creates Plan
  await page.locator('.qa-answer-input').first().fill('Instant up to $150; manual review above $150.');
  await page.locator('#lock-spec-btn').click();

  await expect(page.locator('.spec-card')).toContainText('Locked ✓');
  await expect(page.locator('#plan-arch')).toBeVisible();

  // 3. Call Expert modal opens & closes with Escape, then Greenlight plan
  await page.locator('#call-plan-expert-btn').click();
  await expect(page.getByRole('heading', { name: 'Call Expert' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Call Expert' })).toBeHidden();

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
