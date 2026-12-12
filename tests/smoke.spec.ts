import { expect, test, type Page } from '@playwright/test';

// Keep runs deterministic: GitHub (code store) is not needed for these flows.
test.beforeEach(async ({ page }) => {
  await page.route('https://api.github.com/**', (route) => route.fulfill({ status: 404, body: '{}' }));
});

async function drag(page: Page, selector: string, from: [number, number], to: [number, number]): Promise<void> {
  const box = (await page.locator(selector).boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 5 });
  await page.mouse.up();
}

test('sample prototype loads and its main interaction works', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Veeva Product Studio')).toBeVisible();
  await expect(page.locator('.inbox-card')).toContainText('Damaged-item proof');

  const frame = page.frameLocator('#prototype-frame');
  await expect(frame.getByRole('heading', { name: 'Instant Refund Request' })).toBeVisible();
  await frame.locator('#reason').selectOption('late');
  await frame.getByRole('button', { name: /Original Card/ }).click();
  await frame.getByRole('button', { name: 'Confirm Instant Refund' }).click();
  await expect(frame.locator('#refund-result')).toContainText(
    'Refund approved! Reason: "Arrived too late" via Original Card ($64.00).'
  );

  // Seeded step-based tests run green in the sandboxed runner
  await page.locator('[data-action="run-tests"]').click();
  await expect(page.locator('.e2e-summary')).toContainText('3/3 passed');
});

test('micro change: idea is the spec and goes straight to code', async ({ page }) => {
  await page.goto('/');
  await page.locator('#idea-input').fill('Make the confirm button red');
  await page.locator('[data-action="shape-idea"]').click();

  await expect(page.locator('.stepper')).toContainText('Idea = Spec');
  await expect(page.locator('[data-bind="creator-html"]')).toHaveValue(/vps-tweak-color/);
  await page.locator('[data-action="publish"]').click();

  const frame = page.frameLocator('#prototype-frame');
  await expect(frame.locator('#submit-refund')).toHaveCSS('background-color', 'rgb(220, 38, 38)');
  await page.locator('[data-action="run-tests"]').click();
  await expect(page.locator('.e2e-summary')).toContainText('passed');
  await expect(page.locator('.e2e-summary .tag-green')).toBeVisible();
});

test('feature: idea → challenge → one-pager → specs & decisions → key UI → code → tests → PM approval', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="open-new-feature"]').click();
  await page.locator('#new-feature-title').fill('Order Search');
  await page.locator('[data-action="create-feature"]').click();
  await expect(page.locator('[data-bind="feature-select"]')).toHaveValue('order-search');

  await page.locator('#idea-input').fill(
    'Customers should find any past order instantly and request refunds from the result, but support still approves large refunds manually.'
  );
  await page.locator('#idea-input').blur();
  await page.locator('[data-action="shape-idea"]').click();

  // 1. Business challenge
  await expect(page.getByText('Contradiction')).toBeVisible();
  await page.locator('.qa-answer-input').first().fill('Instant under $150, manual review above.');
  await page.locator('.qa-answer-input').first().blur();
  await page.locator('[data-action="draft-one-pager"]').click();

  // 2. One-pager hand-over
  await expect(page.locator('#op-keyBoundary')).toHaveValue(/\$150/);
  await page.locator('[data-action="lock-one-pager"]').click();
  await expect(page.locator('.one-pager')).toContainText('Locked');

  // 3. Specs with flagged critical decision blocking greenlight
  await expect(page.locator('.track-card')).toHaveCount(4);
  await expect(page.locator('[data-action="greenlight"]')).toBeDisabled();
  while ((await page.locator('.decision-list [data-action="resolve-decision"]').count()) > 0) {
    await page.locator('.decision-list [data-action="resolve-decision"]').first().click();
  }

  // 4. Key UI check with the PM
  await page.locator('[data-action="generate-key-ui"]').click();
  await expect(page.frameLocator('#key-ui-frame').locator('h2')).toHaveText('Order Search');
  await page.locator('[data-action="tab"][data-tab="specs"]').click();
  await page.locator('[data-action="send-key-ui"]').click();
  await page.locator('.inbox-card [data-action="approve-key-ui"]').click();

  // 5. Greenlight → build → publish
  await page.locator('[data-action="greenlight"]').click();
  await expect(page.locator('[data-bind="creator-html"]')).toHaveValue(/Order Search/);
  await page.locator('[data-action="publish"]').click();

  // 6. AI-drafted tests run green, then PM approves
  await page.locator('[data-action="run-tests"]').click();
  await expect(page.locator('.e2e-summary .tag-green')).toBeVisible();
  await page.locator('[data-action="send-to-pm"]').click();
  await page.locator('.inbox-card [data-action="approve"]').click();
  await expect(page.locator('.banner')).toContainText('Approved v1');
  await expect(page.locator('.banner code')).toContainText('feature=order-search&v=1&mode=share');
});

test('references: highlight part of an existing feature and attach a screenshot', async ({ page }) => {
  await page.goto('/');
  await page.locator('#idea-input').fill('Rebuild the refund method picker');

  // Ref 1: draw a box on the live existing feature
  await page.locator('[data-action="open-reference"]').click();
  await expect(page.frameLocator('#ref-frame').locator('#submit-refund')).toBeVisible();
  await drag(page, '#draw-overlay', [0.05, 0.05], [0.95, 0.95]);
  await page.locator('[data-bind="ref-note"]').fill('the confirm area');
  await page.locator('[data-action="attach-ref"]').click();
  await expect(page.locator('.ref-chip')).toContainText('Ref 1');
  await expect(page.locator('#idea-input')).toHaveValue(/\[Ref 1\]/);
  await expect(page.locator('.ref-chip').first()).toHaveAttribute('title', /button/);

  // Ref 2: screenshot (same path as ⌘V paste)
  await page.locator('[data-action="open-reference"]').click();
  await page.locator('[data-action="ref-source"][data-source="screenshot"]').click();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC',
    'base64'
  );
  await page.locator('[data-bind="ref-file"]').setInputFiles({ name: 'google.png', mimeType: 'image/png', buffer: png });
  await drag(page, '#draw-overlay', [0.2, 0.2], [0.8, 0.6]);
  await page.locator('[data-bind="ref-note"]').fill('search bar like Google');
  await page.locator('[data-action="attach-ref"]').click();
  await expect(page.locator('.ref-chip')).toHaveCount(2);

  // References feed the AI challenge
  await page.locator('[data-action="shape-idea"]').click();
  await expect(page.getByText(/For Ref 1/)).toBeVisible();
});
