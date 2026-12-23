export type Plan = { start: number; target: number; step: number; repeats: number; expand: boolean };
export type Round = { speed: number; done: number; end: number };

export function validPlan(plan: Plan) {
  const validPercent = (n: number) => Number.isInteger(n) && n >= 25 && n <= 150 && n % 5 === 0;
  return validPercent(plan.start) && validPercent(plan.target) && plan.target >= plan.start
    && Number.isInteger(plan.step) && plan.step >= 5 && plan.step <= 50 && plan.step % 5 === 0
    && Number.isInteger(plan.repeats) && plan.repeats >= 1 && plan.repeats <= 20
    && typeof plan.expand === 'boolean';
}

/** Include the exact target even if the final increase is smaller than step. */
export function workload(plan: Plan, end: number, bars: number, round?: Round) {
  const levels = Math.ceil((plan.target - plan.start) / plan.step) + 1;
  const passes = levels * plan.repeats;
  const expansions = plan.expand ? Math.max(0, bars - end) : 0;
  const completed = round
    ? (round.end - end) * passes + Math.ceil((round.speed - plan.start) / plan.step) * plan.repeats + round.done
    : 0;
  return { total: passes * (1 + expansions), completed };
}

/** A missed transport frame can report several wraps. Only credit the speed actually played. */
export function advance(plan: Plan, round: Round, wraps: number, bars: number): Round | null {
  const done = round.done + wraps;
  if (done < plan.repeats) return { ...round, done };
  if (round.speed < plan.target) return { ...round, done: 0, speed: Math.min(plan.target, round.speed + plan.step) };
  if (plan.expand && round.end < bars) return { end: round.end + 1, done: 0, speed: plan.start };
  return null;
}
