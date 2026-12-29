/** The demo organisations, one per industry (see demo.ts). */
import type { OrgSpec } from './core.ts'
import { audit } from './orgs/audit.ts'
import { delivery } from './orgs/delivery.ts'
import { fmcg } from './orgs/fmcg.ts'
import { microfinance } from './orgs/microfinance.ts'
import { pharma } from './orgs/pharma.ts'
import { security } from './orgs/security.ts'
import { service } from './orgs/service.ts'

export const ORGS: OrgSpec[] = [microfinance(), audit(), fmcg(), service(), pharma(), security(), delivery()]
