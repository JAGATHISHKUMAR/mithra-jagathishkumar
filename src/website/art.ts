/** Original illustrations, drawn by scripts/site-art.mjs: one block of the town, and its colours, per industry module. */
import delivery from './art/delivery.svg'
import fmcg from './art/fmcg.svg'
import inspection from './art/inspection.svg'
import microfinance from './art/microfinance.svg'
import pharma from './art/pharma.svg'
import security from './art/security.svg'
import service from './art/service.svg'
import { ClipboardCheck, HandCoins, Pill, ShieldCheck, Store, Truck, Wrench, type LucideIcon } from 'lucide-react'

export type Art = {
  src: string
  icon: LucideIcon
  /** The card's ground colour; deep grounds take white text. */
  ground: string
  deep?: boolean
  /** Its story ends on the right of the block, so on its page the phone stands on the left. */
  flip?: boolean
  /** Where its pin stands in the hero town, on the drawing's grid (i, j, height). */
  pin: [number, number, number]
}

export const ART: Record<string, Art> = {
  'bfsi-field-collection': { src: microfinance, icon: HandCoins, ground: '#ffe0a3', pin: [6.4, 36.6, 3.6] },
  'fmcg-distribution': { src: fmcg, icon: Store, ground: '#ffd2c2', pin: [21, 18, 7] },
  'field-service': { src: service, icon: Wrench, ground: '#c6e1ff', pin: [33.4, 3.4, 10] },
  'last-mile-delivery': { src: delivery, icon: Truck, ground: '#2f3fe0', deep: true, flip: true, pin: [34.5, 18.3, 4.6] },
  'inspection-audit': { src: inspection, icon: ClipboardCheck, ground: '#c3ead3', pin: [34, 33.3, 5] },
  'pharma-field-force': { src: pharma, icon: Pill, ground: '#d7dbff', flip: true, pin: [18.7, 3.1, 8] },
  'security-services': { src: security, icon: ShieldCheck, ground: '#1b2357', deep: true, pin: [3.7, 17.8, 8.2] },
}
