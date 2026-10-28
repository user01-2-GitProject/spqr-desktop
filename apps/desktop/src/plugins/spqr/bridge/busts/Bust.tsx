/**
 * Busts for SPQR: a laurel-wreathed head and toga drape, drawn in SVG until
 * real art exists. Drop a portrait at `busts/art/<id>.webp` (or .png/.jpg)
 * and it is used instead, with no code change.
 */

const ART = import.meta.glob<string>('./art/*.{webp,png,jpg,jpeg}', {
  eager: true,
  import: 'default',
  query: '?url'
})

/** The art file for a bust id, if one has been added. */
export function bustArt(id: string): string | undefined {
  const hit = Object.entries(ART).find(([path]) => path.replace(/^.*\//, '').replace(/\.[^.]+$/, '') === id)

  return hit?.[1]
}

/** Laurel leaves around the crown, as one path per side. */
function Wreath() {
  const leaves = [-62, -44, -26, -8, 10]

  return (
    <g className="spqr-bust-wreath">
      {leaves.map(angle => (
        <g key={angle}>
          <ellipse cx="0" cy="-27" rx="3.2" ry="7" transform={`translate(50 46) rotate(${angle})`} />
          <ellipse cx="0" cy="-27" rx="3.2" ry="7" transform={`translate(50 46) scale(-1 1) rotate(${angle})`} />
        </g>
      ))}
    </g>
  )
}

/**
 * `silhouette`: a dark shape, the throne awaiting its emperor.
 * `marble`: the lit bust, once a model fills the role.
 */
export function Bust({
  id,
  label,
  tone = 'marble',
  className
}: {
  id?: string
  label: string
  tone?: 'marble' | 'silhouette'
  className?: string
}) {
  const art = id && tone === 'marble' ? bustArt(id) : undefined

  if (art) {
    return <img alt={label} className={`spqr-bust spqr-bust-art ${className ?? ''}`} src={art} />
  }

  return (
    <svg aria-label={label} className={`spqr-bust ${className ?? ''}`} data-tone={tone} role="img" viewBox="0 0 100 112">
      {/* plinth */}
      <rect className="spqr-bust-plinth" height="8" rx="1.5" width="56" x="22" y="102" />
      {/* toga drape and shoulders */}
      <path
        className="spqr-bust-body"
        d="M18 100c2-18 14-28 32-28s30 10 32 28z M30 84c8 6 16 14 18 16 M58 76c-4 8-6 16-6 24"
      />
      {/* neck and head */}
      <path className="spqr-bust-body" d="M42 62h16v14H42z" />
      <ellipse className="spqr-bust-body" cx="50" cy="46" rx="17" ry="21" />
      <path className="spqr-bust-fold" d="M30 84c8 6 16 14 18 16M58 76c-4 8-6 16-6 24M40 80c4 4 8 6 10 6" />
      <Wreath />
    </svg>
  )
}
