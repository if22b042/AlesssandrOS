/** Predicted race time (FR-ORA-35) for an athletic goal from the logged runs; no model, no network. */
import { addDays, buildPrediction, distanceFromTitle, parseTargetSeconds, viennaDate, weekStarts, weekStartOf, type RacePrediction } from '../../shared/plans'
import type { PlansEnv } from './env'

export async function predictRace(env: PlansEnv, goalId: string, distanceKm?: number, targetSeconds?: number): Promise<RacePrediction> {
  const goal = (await env.store.read('goal', goalId))?.frontmatter
  const today = viennaDate(env.now().getTime())
  const workouts = (await env.store.list('workout')).map((f) => f.frontmatter)
  const thisWeek = weekStartOf(today)
  return buildPrediction({
    goalId,
    workouts,
    distanceKm: distanceKm ?? (goal ? distanceFromTitle(goal.title) : null),
    targetSeconds: targetSeconds ?? (goal?.targetValue?.kind === 'time' ? parseTargetSeconds(goal.targetValue.value) : null),
    weeks: weekStarts(addDays(thisWeek, -77), thisWeek),
    today,
  })
}
