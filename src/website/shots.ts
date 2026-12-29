/**
 * Real MITHRA map screens with invented records. phone-<industry>.webp is that industry's work on the map; an industry
 * without one shows no phone. `node --env-file=.env scripts/site-shots.mjs` takes them all from the live maps.
 */
const files = import.meta.glob<string>('./shots/phone-*.webp', { eager: true, import: 'default' })

const NAME: Record<string, string> = {
  'bfsi-field-collection': 'microfinance',
  'fmcg-distribution': 'fmcg',
  'field-service': 'service',
  'last-mile-delivery': 'delivery',
  'inspection-audit': 'inspection',
  'pharma-field-force': 'pharma',
  'security-services': 'security',
}

export const mapShot = (module: string): string | undefined => files[`./shots/phone-${NAME[module]}.webp`]
