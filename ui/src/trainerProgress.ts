export type Plan = { start: number; target: number; step: number; repeats: number; expand: boolean };
export type Round = { speed: number; done: number; end: number };

export function validPlan(plan: Plan) {
  const validPercent = (n: number) => Number.isInteger(n) && n >= 25 && n <= 150 && n % 5 === 0;
  return validPercent(plan.start) && validPercent(plan.target) && plan.target >= plan.start
    && Number.isInteger(plan.step) && plan.step >= 5 && plan.step <= 50 && plan.step % 5 === 0
    && Number.isInteger(plan.repeats) && plan.repeats >= 1 && plan.repeats <= 20
    && typeof plan.expand === 'boolean';
}

/** A missed transport frame can report several wraps. Only credit the speed actually played. */
export function advance(plan: Plan, round: Round, wraps: number, bars: number): Round | null {
  const done = round.done + wraps;
  if (done < plan.repeats) return { ...round, done };
  if (round.speed < plan.target) return { ...round, done: 0, speed: Math.min(plan.target, round.speed + plan.step) };
  if (plan.expand && round.end < bars) return { end: round.end + 1, done: 0, speed: plan.start };
  return null;
}
