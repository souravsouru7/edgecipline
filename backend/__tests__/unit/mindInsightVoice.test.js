// The Mind Score AI line must sound like a calm coach (CLAUDE.md).
jest.mock("../../utils/logger", () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
const { buildInsightPrompt, isLoud } = require("../../services/mindProgress.service");

test("the prompt asks for a calm voice and never invites slang", () => {
  const p = buildInsightPrompt({ score: 65 });
  expect(p).toMatch(/calm trading coach/);
  expect(p).toMatch(/never "bro"/);
  expect(p).not.toMatch(/"bro" is fine|buddy/);
});

test("loud replies are caught; normal words are not", () => {
  for (const t of ["Nice work, bro", "Great job!", "Walked away 💪"]) expect(isLoud(t)).toBe(true);
  for (const t of ["Calm day after a loss.", "Broker fees were high.", "My brother trades too.", "4 of 5 on plan."]) expect(isLoud(t)).toBe(false);
});
