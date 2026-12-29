import { Box } from 'lucide-react'
import { OBJECT_ICONS } from './objectIcons'

/** An object's icon on a tinted tile in its colour. */
export function ObjectIcon({ icon, color, size = 'md' }: { icon?: string; color?: string; size?: 'sm' | 'md' | 'lg' }) {
  const Icon = OBJECT_ICONS[icon ?? ''] ?? Box
  const box = size === 'sm' ? 'size-7 rounded-lg' : size === 'lg' ? 'size-12 rounded-2xl' : 'size-9 rounded-xl'
  const glyph = size === 'sm' ? 'size-3.5' : size === 'lg' ? 'size-6' : 'size-[18px]'
  const c = color ?? '#2f3fe0'
  return (
    <span className={`grid shrink-0 place-items-center ${box}`} style={{ backgroundColor: `${c}1a`, color: c }}>
      <Icon className={glyph} aria-hidden />
    </span>
  )
}
