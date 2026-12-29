import { Pause, Play } from 'lucide-react'
import { toggleMotion, useMotionPaused } from './motion'

/** Stops or restarts every moving picture on the website. Hidden for people who already asked for less motion. */
export function MotionButton({ className = '' }: { className?: string }) {
  const paused = useMotionPaused()
  return (
    <button type="button" className={`motion-btn ${className}`} aria-label={paused ? 'Play the animation' : 'Pause the animation'} onClick={toggleMotion}>
      {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
    </button>
  )
}
