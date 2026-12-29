/** Suggested field mapping: rule-based, each suggestion with its reason. */
import { type Snapshot } from '../../../shared/metadata.ts'
import { targets } from './model.ts'
import { rowsOf } from './ingest.ts'

// ---------- Suggested mapping (rule-based) ----------

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
/** Words loan, CRM and ERP systems use for the same thing, by the MITHRA field they fill. */
export const SYNONYMS: Record<string, string[]> = {
  mw__external_id: ['id', 'externalid', 'crmid', 'accountid', 'recordid', 'customerid', 'hsobjectid', 'salesaccountid', 'businesspartner', 'kunnr', 'customer'],
  mw__loan_id: ['loanid', 'loanno', 'loannumber', 'loanaccount', 'loanaccountno', 'accountno', 'accountnumber', 'lan', 'contractno'],
  mw__code: ['code', 'employeeid', 'empid', 'empcode', 'employeecode', 'employeeno', 'employeenumber', 'staffid', 'staffcode', 'agentcode', 'personnelnumber', 'pernr'],
  mw__zone: ['zone', 'branch', 'branchname', 'worklocation', 'region', 'department', 'territory', 'office'],
  mw__name: ['name', 'employeename', 'empname', 'displayname', 'customername', 'borrowername', 'clientname', 'membername', 'fullname', 'accountname', 'businesspartnerfullname', 'organizationbpname1', 'name1'],
  mw__phone: ['phone', 'mobile', 'telephone1', 'workphone1', 'personalmobile', 'workphone', 'officialmobile', 'mobileno', 'mobilenumber', 'contactno', 'phonenumber', 'msisdn', 'telf1'],
  mw__loan_amount: ['loanamount', 'sanctionamount', 'sanctionedamount', 'disbursedamount', 'principal', 'disbursementamount'],
  mw__outstanding: ['outstanding', 'principaloutstanding', 'pos', 'balance', 'outstandingamount', 'totaloutstanding'],
  mw__overdue: ['overdue', 'overdueamount', 'arrears', 'arrear', 'dueamount', 'totaldue', 'od'],
  mw__dpd: ['dpd', 'dayspastdue', 'overduedays', 'daysoverdue'],
  mw__instalment: ['emi', 'instalment', 'installment', 'emiamount', 'installmentamount', 'instalmentamount'],
  mw__product: ['product', 'productname', 'loanproduct', 'scheme'],
  mw__frequency: ['frequency', 'repaymentfrequency', 'emifrequency'],
  mw__disbursed_on: ['disbursedon', 'disbursementdate', 'disbursaldate', 'loandate'],
  mw__address: ['address', 'residentialaddress', 'customeraddress', 'billingstreet', 'address1line1', 'street', 'streetname', 'stras'],
  mw__home: ['location', 'geo', 'latlng', 'latlong', 'coordinates', 'homelocation'],
  mw__locality: ['locality', 'village', 'area', 'city', 'cityname', 'ort01'],
  mw__group: ['group', 'groupname', 'centre', 'center', 'centername', 'jlg'],
  mw__officer: ['officer', 'officercode', 'fieldofficer', 'loanofficer', 'ro', 'fo', 'agent', 'employeecode', 'assignedto'],
  mw__email: ['email', 'emailid', 'emailaddress', 'emailaddress1', 'mail', 'officialemail', 'workemail'],
  mw__status: ['status', 'loanstatus'],
}

/** Every leaf path in a sample record ("customer.mobile"), up to a few levels deep. */
export function leaves(obj: unknown, prefix = '', depth = 0, out: { path: string; sample: unknown }[] = []) {
  if (depth > 3 || out.length > 200) return out
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    const o = obj as Record<string, unknown>
    // A { lat, lng } pair is one value.
    if (typeof o.lat === 'number' && (typeof o.lng === 'number' || typeof o.lon === 'number') && prefix) out.push({ path: prefix, sample: o })
    else for (const [k, v] of Object.entries(o)) if (k !== '__metadata') leaves(v, prefix ? `${prefix}.${k}` : k, depth + 1, out)
  } else if (prefix) out.push({ path: prefix, sample: obj })
  return out
}

export function suggestMapping(snap: Snapshot, object: string, sample: unknown, listPath = '') {
  const t = targets(snap).find((o) => o.api_name === object)
  if (!t) return { mapping: [], unmatched: [] }
  const first = rowsOf(sample, listPath)[0]
  const paths = leaves(first)
  const used = new Set<string>()
  const mapping: { from: string; to: string; why: string }[] = []
  for (const f of t.fields) {
    const names = new Set([norm(f.label), norm(f.api_name.replace(/^(mw|c)__/, '')), ...(SYNONYMS[f.api_name] ?? [])])
    const hit = paths.find((p) => !used.has(p.path) && names.has(norm(p.path.split('.').pop() ?? '')))
    if (!hit) continue
    used.add(hit.path)
    const last = hit.path.split('.').pop() ?? hit.path
    mapping.push({ from: hit.path, to: f.api_name, why: norm(last) === norm(f.label) ? `same name as ${f.label}` : `“${last}” usually means ${f.label}` })
  }
  return { mapping, unmatched: paths.filter((p) => !used.has(p.path)).map((p) => p.path) }
}
