/** "powered by Mappls World" with the official Mappls World mark (public/mappls-world.svg, from about.mappls.world; do not redraw or recolour it). */
export function PoweredBy({ className = '' }: { className?: string }) {
  return (
    <span className={`powered whitespace-nowrap ${className}`}>
      powered by <img src="/mappls-world.svg" alt="" className="mx-[0.15em] inline-block size-[1.45em] align-[-0.38em]" /> <b className="font-display font-bold tracking-tight">Mappls World</b>
    </span>
  )
}
