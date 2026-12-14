const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  validateSettingEntry,
  createSettingsProposalStore,
  parseProposalPreview
} = require('../src/utils/settings_patch');
const { renderApprovalCardHtml } = require('../src/utils/approval_card');

test('validateSettingEntry blocks sensitive keys and validates types, ranges, and enums', () => {
  assert.equal(validateSettingEntry('apiKey', 'secret').ok, false);
  assert.equal(validateSettingEntry('enableClipboard', true).ok, false);
  assert.equal(validateSettingEntry('highTierSandbox', 'danger-full-access').ok, false);
  assert.equal(validateSettingEntry('unknownKey', 123).ok, false);

  assert.equal(validateSettingEntry('petScale', 500).value, 260);
  assert.equal(validateSettingEntry('waterDailyGoalMl', 2200).value, 2200);
  assert.equal(validateSettingEntry('enableWaterReminder', 'true').value, true);
  assert.equal(validateSettingEntry('theme', 'midnight').value, 'midnight');
  assert.equal(validateSettingEntry('theme', 'nonexistent').ok, false);
});

test('createSettingsProposalStore enforces two-phase confirmation, single-use token, and TTL expiry', () => {
  let now = 100000;
  const store = createSettingsProposalStore(() => now);

  const proposal = store.propose(
    { theme: 'kiwi', waterDailyGoalMl: 2000, enableWaterReminder: true },
    { theme: 'midnight', waterDailyGoalMl: 2250, enableWaterReminder: true, apiKey: 'hack' },
    now
  );

  assert.equal(proposal.ok, true);
  assert.ok(proposal.proposalId.startsWith('cfg_'));
  assert.equal(proposal.diffs.length, 2); // enableWaterReminder unchanged; apiKey rejected
  assert.equal(proposal.rejected.length, 1);
  assert.equal(proposal.rejected[0].key, 'apiKey');
  assert.match(proposal.previewText, /尚未套用任何變更/);

  // Applying without explicit userConfirmed=true fails
  const unconfirmed = store.apply(proposal.proposalId, { userConfirmed: false }, now);
  assert.equal(unconfirmed.ok, false);

  // Applying with userConfirmed=true succeeds and consumes proposal
  const applied = store.apply(proposal.proposalId, { userConfirmed: true }, now + 5000);
  assert.equal(applied.ok, true);
  assert.deepEqual(applied.changes, { theme: 'midnight', waterDailyGoalMl: 2250 });

  // Re-using consumed proposalId fails
  const replay = store.apply(proposal.proposalId, { userConfirmed: true }, now + 6000);
  assert.equal(replay.ok, false);

  // Expired proposal fails
  const p2 = store.propose({ petScale: 180 }, { petScale: 200 }, now);
  assert.equal(p2.ok, true);
  const expired = store.apply(p2.proposalId, { userConfirmed: true }, now + 6 * 60 * 1000);
  assert.equal(expired.ok, false);
});

test('parseProposalPreview & renderApprovalCardHtml produce interactive allow/reject/other card', () => {
  const store = createSettingsProposalStore(() => 100000);
  const proposal = store.propose({ waterCupMl: 250 }, { waterCupMl: 300 }, 100000);
  assert.equal(proposal.ok, true);

  const parsed = parseProposalPreview(proposal.previewText);
  assert.ok(parsed);
  assert.equal(parsed.proposalId, proposal.proposalId);
  assert.equal(parsed.status, 'pending');
  assert.equal(parsed.diffs.length, 1);
  assert.equal(parsed.diffs[0].key, 'waterCupMl');
  assert.equal(parsed.diffs[0].fromText, '250');
  assert.equal(parsed.diffs[0].toText, '300');

  const pendingHtml = renderApprovalCardHtml(parsed);
  assert.match(pendingHtml, /data-approval-action="approve"/);
  assert.match(pendingHtml, /data-approval-action="reject"/);
  assert.match(pendingHtml, /data-approval-action="toggle-other"/);
  assert.match(pendingHtml, /agent-approval-other-input/);

  const customHtml = renderApprovalCardHtml({
    ...parsed,
    status: 'custom',
    customText: '我是要記錄喝水 <script>alert(1)</script>'
  });
  assert.doesNotMatch(customHtml, /data-approval-action="approve"/);
  assert.doesNotMatch(customHtml, /<script>/);
  assert.match(customHtml, /&lt;script&gt;/);
});
