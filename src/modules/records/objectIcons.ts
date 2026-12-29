import { Pill, Settings, Shield, ShoppingCart, Siren, Stethoscope, Warehouse, BadgePercent, Box, Building2, ClipboardCheck, FileText, HandCoins, ListChecks, MapPin, Package, Store, Truck, User, UserRoundCheck, Users, Wrench, type LucideIcon } from 'lucide-react'

/** Icons an object or app can use, by name. */
export const OBJECT_ICONS: Record<string, LucideIcon> = {
  box: Box,
  user: User,
  users: Users,
  'hand-coins': HandCoins,
  'building-2': Building2,
  'clipboard-check': ClipboardCheck,
  'map-pin': MapPin,
  store: Store,
  truck: Truck,
  wrench: Wrench,
  package: Package,
  'file-text': FileText,
  'list-checks': ListChecks,
  'user-round-check': UserRoundCheck,
  'badge-percent': BadgePercent,
  'shopping-cart': ShoppingCart,
  settings: Settings,
  stethoscope: Stethoscope,
  pill: Pill,
  shield: Shield,
  siren: Siren,
  warehouse: Warehouse,
}
