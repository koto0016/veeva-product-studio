import type { Feature } from './types';

export const SAMPLE_V1_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Quick Refund Flow v1</title>
  <style>
    * { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    .card { max-width: 460px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 22px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06); }
    .badge { display: inline-block; font-size: 11px; font-weight: 600; color: #1d4ed8; background: #eff6ff; padding: 4px 10px; border-radius: 999px; margin-bottom: 10px; }
    h2 { margin: 0 0 6px; font-size: 19px; }
    .sub { margin: 0 0 18px; color: #475569; font-size: 13px; }
    .order-box { background: #f1f5f9; border-radius: 10px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; font-size: 13px; }
    label { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 6px; }
    select, .method-group { width: 100%; margin-bottom: 14px; }
    select { padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; background: #fff; }
    .method-group { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .method-btn { padding: 10px; border: 1.5px solid #cbd5e1; border-radius: 8px; background: #fff; cursor: pointer; text-align: left; font-size: 13px; transition: all 0.15s; }
    .method-btn.active { border-color: #2563eb; background: #eff6ff; color: #1e3a8a; font-weight: 600; }
    .method-btn small { display: block; color: #64748b; font-weight: 400; font-size: 11px; margin-top: 2px; }
    .cta { width: 100%; padding: 12px; border: 0; border-radius: 9px; background: #2563eb; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
    .cta:hover { background: #1d4ed8; }
    .result { display: none; margin-top: 16px; padding: 14px; border-radius: 10px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-size: 13px; }
    .result.visible { display: block; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Order #4821 • Delivered Yesterday</span>
    <h2>Instant Refund Request</h2>
    <p class="sub">Select a reason and choose how you'd like your refund.</p>

    <div class="order-box">
      <span><strong>Ergonomic Desk Lamp</strong></span>
      <strong>$64.00</strong>
    </div>

    <label for="reason">Why are you returning this?</label>
    <select id="reason">
      <option value="size">Wrong size or fit</option>
      <option value="mind">Changed my mind</option>
      <option value="late">Arrived too late</option>
    </select>

    <label>Refund method</label>
    <div class="method-group">
      <button type="button" class="method-btn active" data-method="Instant Store Credit (+5% bonus: $67.20)">
        Store Credit
        <small>Instant • $67.20</small>
      </button>
      <button type="button" class="method-btn" data-method="Original Card ($64.00)">
        Original Card
        <small>2-3 days • $64.00</small>
      </button>
    </div>

    <button type="button" id="submit-refund" class="cta">Confirm Instant Refund</button>

    <div id="refund-result" class="result" role="status"></div>
  </div>

  <script>
    let selectedMethod = 'Instant Store Credit (+5% bonus: $67.20)';
    document.querySelectorAll('.method-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.method-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        selectedMethod = btn.dataset.method;
      });
    });

    document.getElementById('submit-refund').addEventListener('click', () => {
      const reason = document.getElementById('reason').selectedOptions[0].text;
      const result = document.getElementById('refund-result');
      result.textContent = 'Refund approved! Reason: "' + reason + '" via ' + selectedMethod + '.';
      result.classList.add('visible');
    });
  </script>
</body>
</html>`;

export const SAMPLE_V2_TEMPLATE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Quick Refund Flow v2</title>
  <style>
    * { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    .card { max-width: 460px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 22px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06); }
    .badge { display: inline-block; font-size: 11px; font-weight: 600; color: #047857; background: #ecfdf5; padding: 4px 10px; border-radius: 999px; margin-bottom: 10px; }
    h2 { margin: 0 0 6px; font-size: 19px; }
    .sub { margin: 0 0 18px; color: #475569; font-size: 13px; }
    .order-box { background: #f1f5f9; border-radius: 10px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; font-size: 13px; }
    label { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 6px; }
    select, .method-group { width: 100%; margin-bottom: 14px; }
    select { padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; background: #fff; }
    .method-group { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .method-btn { padding: 10px; border: 1.5px solid #cbd5e1; border-radius: 8px; background: #fff; cursor: pointer; text-align: left; font-size: 13px; }
    .method-btn.active { border-color: #2563eb; background: #eff6ff; color: #1e3a8a; font-weight: 600; }
    .method-btn small { display: block; color: #64748b; font-weight: 400; font-size: 11px; margin-top: 2px; }
    .summary { background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 10px 12px; font-size: 13px; margin-bottom: 14px; display: flex; justify-content: space-between; }
    .cta { width: 100%; padding: 12px; border: 0; border-radius: 9px; background: #0f766e; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
    .cta:hover { background: #115e59; }
    .result { display: none; margin-top: 16px; padding: 14px; border-radius: 10px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-size: 13px; }
    .result.visible { display: block; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">v2 • Order #4821 • Return Eligible</span>
    <h2>Instant Refund Request</h2>
    <p class="sub">Includes damaged item fast-track and live refund total.</p>

    <div class="order-box">
      <span><strong>Ergonomic Desk Lamp</strong></span>
      <strong>$64.00</strong>
    </div>

    <label for="reason">Why are you returning this?</label>
    <select id="reason">
      <option value="damaged">Damaged item (no return shipping fee)</option>
      <option value="size">Wrong size or fit</option>
      <option value="mind">Changed my mind</option>
      <option value="late">Arrived too late</option>
    </select>

    <label>Refund method</label>
    <div class="method-group">
      <button type="button" class="method-btn active" data-amount="$67.20" data-method="Instant Store Credit ($67.20)">
        Store Credit
        <small>Instant • $67.20</small>
      </button>
      <button type="button" class="method-btn" data-amount="$64.00" data-method="Original Card ($64.00)">
        Original Card
        <small>2-3 days • $64.00</small>
      </button>
    </div>

    <div class="summary">
      <span>Total refund you receive</span>
      <strong id="live-total">$67.20</strong>
    </div>

    <button type="button" id="submit-refund" class="cta">Confirm Instant Refund</button>
    <div id="refund-result" class="result" role="status"></div>
  </div>

  <script>
    let selectedMethod = 'Instant Store Credit ($67.20)';
    document.querySelectorAll('.method-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.method-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        selectedMethod = btn.dataset.method;
        document.getElementById('live-total').textContent = btn.dataset.amount;
      });
    });

    document.getElementById('submit-refund').addEventListener('click', () => {
      const reason = document.getElementById('reason').selectedOptions[0].text;
      const result = document.getElementById('refund-result');
      result.textContent = 'Refund approved! Reason: "' + reason + '" via ' + selectedMethod + '.';
      result.classList.add('visible');
    });
  </script>
</body>
</html>`;

export const INITIAL_SAMPLE_FEATURE: Feature = {
  slug: 'quick-refund',
  title: 'Quick Refund Flow',
  brief: {
    scope: 'feature',
    rawInput:
      'Shoppers hate that refunds take 5 clicks and hide when they get paid. Let them pick a return reason and get an instant refund—give a 5% bonus for store credit vs. card refund, and make damaged items fast-track.',
    clarifications: [
      {
        id: 'q1',
        reason: 'Conflict check',
        question: 'Should "instant refund" apply to all orders or require review above a dollar threshold?',
        answer: 'Instant up to $150; higher-value orders route to manual review.',
      },
      {
        id: 'q2',
        reason: 'Data & tracking',
        question: 'Which analytics events should the Data PM see for return reasons and credit vs. card choice?',
        answer: 'Track refund_reason_selected and refund_method_confirmed with order value.',
      },
    ],
    spec: {
      summary: 'Single-screen instant refund flow with transparent payout timing and 5% store credit incentive.',
      customerAndGoal: 'Online shoppers returning an eligible order under $150 who want immediate payout clarity.',
      capabilities: [
        'Select return reason (including Damaged item fast-track)',
        'Compare Instant Store Credit (+5% bonus) vs. Original Card (2-3 days)',
        'Confirm refund in one click with immediate confirmation state',
      ],
      edgeCases: [
        'Orders over $150 should flag manual review instead of instant payout',
        'Damaged item waives any return shipping fee',
      ],
      successCriteria: [
        'Reduce refund submission from 5 steps to 1 screen',
        'Track reason + method conversion events accurately',
      ],
      lockedAt: '2026-12-10T22:28:00Z',
    },
  },
  plan: {
    architecture: 'Idempotent refund submission contract (POST /refunds with order_id + idempotency_key) behind static prototype adapter.',
    dataModel: 'Events: refund_reason_selected, refund_method_confirmed { order_id, reason, method, payout_cents }.',
    uiFlow: 'Single card: Order summary -> Reason dropdown -> Store Credit vs. Card toggle -> Live payout summary -> Confirmation banner.',
    testStrategy: 'E2E checks: render order & controls, switch refund method, submit confirmation, verify status text.',
  },
  versions: [
    {
      version: 1,
      label: 'v1',
      kind: 'static-html',
      title: 'Quick Refund Flow v1',
      summary: 'Initial interactive refund selector with store credit bonus.',
      createdAt: '2026-12-10T22:30:00Z',
      author: 'creator-demo',
      htmlContent: SAMPLE_V1_HTML,
    },
  ],
  comments: [
    {
      id: 'seed-1',
      author: 'pm-demo',
      version: 1,
      body: 'Great start! Can we add a "Damaged item" reason and show the exact refund total above the button?',
      createdAt: '2026-12-10T22:32:00Z',
      pin: { x: 52, y: 44 },
    },
  ],
  reviews: [
    {
      role: 'System Architect',
      target: 'plan',
      version: 1,
      status: 'pending',
      requestedBy: 'creator-demo',
      note: 'Confirm idempotency key strategy & $150 manual-review threshold before scaling API.',
    },
  ],
  e2eResults: {},
};
