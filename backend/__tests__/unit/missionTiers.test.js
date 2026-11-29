'use strict';

// Mission / weekly-target tier helpers (Phase 3, T10).

const tiers = require('../../utils/missionTiers');
const { MISSION_TEMPLATES } = require('../../data/missionTemplates');

describe('template classification', () => {
  test('every seeded template carries a plan matching the runtime classification', () => {
    expect(MISSION_TEMPLATES).toHaveLength(21);
    for (const t of MISSION_TEMPLATES) {
      const byName = tiers.templateLevel({ name: t.name, difficulty: t.difficulty });
      const byPlan = tiers.templateLevel(t);
      expect(byPlan).toBe(byName);
    }
    expect(MISSION_TEMPLATES.filter((t) => tiers.templateLevel(t) === 'basic')).toHaveLength(8);
  });
  test('legacy premium = advanced; elite / owned = custom; unknown falls back by difficulty', () => {
    expect(tiers.templateLevel({ requiredPlan: 'premium' })).toBe('advanced');
    expect(tiers.templateLevel({ requiredPlan: 'elite' })).toBe('custom');
    expect(tiers.templateLevel({ ownerUser: 'u1', name: 'x' })).toBe('custom');
    expect(tiers.templateLevel({ name: 'Admin special', difficulty: 'beginner' })).toBe('basic');
    expect(tiers.templateLevel({ name: 'Admin special', difficulty: 'advanced' })).toBe('advanced');
    // A pre-tier DB template (no requiredPlan) is classified by its name.
    expect(tiers.templateLevel({ name: 'Plan-Consistent Month', difficulty: 'advanced', requiredPlan: null })).toBe('advanced');
    expect(tiers.templateLevel({ name: 'Stop Loss on Every Trade', difficulty: 'beginner', requiredPlan: null })).toBe('basic');
  });
  test('level ordering', () => {
    expect(tiers.canUseLevel('basic', 'basic')).toBe(true);
    expect(tiers.canUseLevel('basic', 'advanced')).toBe(false);
    expect(tiers.canUseLevel('advanced', 'custom')).toBe(false);
    expect(tiers.canUseLevel('custom', 'advanced')).toBe(true);
    expect(tiers.requiredTierForLevel('advanced')).toBe('pro');
    expect(tiers.requiredTierForLevel('custom')).toBe('elite');
  });
});

describe('personalised targets', () => {
  const base = { target: 20, progressMode: 'consecutive_trades' };
  test('strong weakness → shorter first target; none → stretch; bounded', () => {
    expect(tiers.personalisedTarget(base, 1.5)).toBe(12);
    expect(tiers.personalisedTarget(base, 0.6)).toBe(16);
    expect(tiers.personalisedTarget(base, 0.3)).toBe(20);
    expect(tiers.personalisedTarget(base, 0.05)).toBe(25);
    expect(tiers.personalisedTarget({ target: 1 }, 2)).toBe(1);
    expect(tiers.personalisedTarget({ target: 80, progressMode: 'percentage' }, 2)).toBe(80);
  });
  test('coach line uses the real reason and the personal target', () => {
    expect(tiers.personalisedCoachLine({ unit: 'trades' }, 'Stop loss missing on 60% of your recent trades', 12))
      .toBe('Stop loss missing on 60% of your recent trades. Your personal target: 12 trades.');
  });
  test('weekly goal: one more than the 14-day weekly average, 3..7', () => {
    expect(tiers.personalisedGoal(0)).toBe(3);
    expect(tiers.personalisedGoal(8)).toBe(5);
    expect(tiers.personalisedGoal(14)).toBe(7);
  });
});

describe('progress detail (Pro+)', () => {
  test('pass rate, best run, recent events', () => {
    const events = [true, true, false, true, true, true].map((passed, i) => ({ eventType: passed ? 'day_pass' : 'day_fail', passed, referenceDate: `2026-11-0${i + 1}`, progressAfter: i }));
    events.push({ eventType: 'rollback', passed: true, progressAfter: 4 });
    const d = tiers.buildProgressDetail({ progressEvents: events });
    expect(d).toEqual(expect.objectContaining({ passRate: 83, evaluated: 6, bestRun: 3 }));
    expect(d.recent).toHaveLength(7);
    expect(tiers.buildProgressDetail({}).passRate).toBeNull();
  });
});

describe('weekly target presets', () => {
  test('standard presets are basic, data-driven presets are advanced', () => {
    expect(tiers.targetPresetLevel('tag_every_trade')).toBe('basic');
    expect(tiers.targetPresetLevel('plan_days')).toBe('basic');
    for (const p of ['no_tag', 'follow_rule', 'stop_after_losses']) expect(tiers.targetPresetLevel(p)).toBe('advanced');
  });
});

describe('custom mission validation', () => {
  test('valid trade and day missions', () => {
    const a = tiers.validateCustomMission({ name: 'Tight risk', validationType: 'risk_per_trade', progressMode: 'total_trades', target: 15, threshold: 0.75 });
    expect(a.ok).toBe(true);
    expect(a.template).toEqual(expect.objectContaining({ unit: 'trades', requiredPlan: 'elite', isActive: false, isSystemMission: false, validationConfig: { riskPercentMax: 0.75 } }));
    const b = tiers.validateCustomMission({ name: 'Reflect daily', validationType: 'daily_reflection', target: 10 });
    expect(b.template.progressMode).toBe('consecutive_days');
  });
  test.each([
    [{ name: 'x', validationType: 'daily_reflection', target: 10 }, /name/],
    [{ name: 'Okay', validationType: 'weekly_review_completed', target: 4 }, /validationType/],
    [{ name: 'Okay', validationType: 'daily_reflection', progressMode: 'total_trades', target: 10 }, /progressMode/],
    [{ name: 'Okay', validationType: 'daily_reflection', target: 500 }, /target/],
    [{ name: 'Okay', validationType: 'risk_reward_minimum', target: 10, threshold: 50 }, /threshold/],
  ])('rejects %#', (body, message) => {
    const r = tiers.validateCustomMission(body);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(message);
  });
});
