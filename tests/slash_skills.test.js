const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  SLASH_SKILLS,
  shouldShowSkillMenu,
  filterSlashSkills
} = require('../src/utils/slash_skills');

test('shouldShowSkillMenu activates only on leading slash without spaces or newlines', () => {
  assert.equal(shouldShowSkillMenu('/'), true);
  assert.equal(shouldShowSkillMenu('/wa'), true);
  assert.equal(shouldShowSkillMenu('/喝水'), true);
  assert.equal(shouldShowSkillMenu('/water 250'), false);
  assert.equal(shouldShowSkillMenu('hello /water'), false);
  assert.equal(shouldShowSkillMenu(''), false);
});

test('filterSlashSkills returns all skills for "/" and filters by prefix, alias, and Chinese keywords', () => {
  assert.equal(filterSlashSkills('/').length, SLASH_SKILLS.length);

  const waterMatches = filterSlashSkills('/wa');
  assert.equal(waterMatches[0].cmd, '/water');

  const swMatches = filterSlashSkills('/sw');
  assert.equal(swMatches[0].cmd, '/stopwatch');

  const zhMatches = filterSlashSkills('/碼表');
  assert.ok(zhMatches.some((s) => s.cmd === '/stopwatch'));

  const zhWater = filterSlashSkills('/喝水');
  assert.ok(zhWater.some((s) => s.cmd === '/water'));

  assert.deepEqual(filterSlashSkills('/water 300'), []);

  const clearSkill = SLASH_SKILLS.find((s) => s.cmd === '/clear');
  assert.ok(clearSkill);
  assert.match(clearSkill.desc, /上下文|新話題/);
  assert.match(clearSkill.desc, /不影響歷史紀錄/);
});
