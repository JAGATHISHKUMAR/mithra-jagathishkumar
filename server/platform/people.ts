/**
 * People on the move (shared/people.ts): the work day with its location trail, live positions for managers,
 * attendance, expense claims (approved by a manager, paid by HR) and monthly incentives from finished work.
 *
 * Who sees what:
 *   everyone           their own day, trail, claims, incentives
 *   manager roles      (branch manager, head office, HR, org admin) everyone's live position while on duty,
 *                      attendance, trails, claims to approve
 *   HR and org admins  also pay claims, approve and pay incentives, and set the pay policy
 * Positions are taken only while a day is open; they stop when the person ends the day.
 */
import { Router } from 'express'
import { currentActor } from './db.ts'
import { forbidden } from './people/common.ts'
import { policyRouter } from './people/policy.ts'
import { workdayRouter } from './people/workday.ts'
import { intouchRouter } from './people/intouch.ts'
import { teamRouter } from './people/team.ts'
import { claimsRouter } from './people/claims.ts'
import { incentivesRouter } from './people/incentives.ts'
import { summaryRouter } from './people/summary.ts'
import { leaderboardRouter } from './people/leaderboard.ts'

// The public face of the people area; each part lives in server/platform/people/.
export { payPolicy } from './people/common.ts'
export { type DayView } from './people/workday.ts'
export { STALE_MS, todayPositions } from './people/team.ts'
export { type ClaimView } from './people/claims.ts'
export { incentiveStepFor } from './people/incentives.ts'
export { LEADERBOARD_VISIBILITY, leaderboard, leaderboardView, setLeaderboardVisibility } from './people/leaderboard.ts'

export const peopleRouter = Router()

peopleRouter.use((_req, _res, next) => {
  // Keys for other systems reach records only; people's days and pay are not part of that.
  if (currentActor().id.startsWith('key:')) throw forbidden('Keys for other systems cannot open work days or claims.')
  next()
})
// In the order the routes were declared when this was one file.
peopleRouter.use(policyRouter)
peopleRouter.use(workdayRouter)
peopleRouter.use(intouchRouter)
peopleRouter.use(teamRouter)
peopleRouter.use(claimsRouter)
peopleRouter.use(incentivesRouter)
peopleRouter.use(summaryRouter)
peopleRouter.use(leaderboardRouter)
