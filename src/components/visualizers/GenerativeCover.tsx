function hashString(value: string) {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/**
 * Deterministic geometric sleeve art in the studio's print language.
 * The same title always produces the same cover, with no backend artwork.
 */
export function GenerativeCover({ seed, label = 'TWILIGHT DJ' }: { seed: string; label?: string }) {
  const hash = hashString(seed || 'untitled')
  const uid = hash.toString(16)
  const angle = (hash % 360) * (Math.PI / 180)
  const accent = hash % 3
  const ringCount = 3 + (hash % 4)
  const bars = 9 + ((hash >>> 5) % 9)
  const offsetX = 38 + ((hash >>> 7) % 92)
  const offsetY = 42 + ((hash >>> 11) % 84)
  const radius = 24 + ((hash >>> 13) % 36)
  const stripeX = 138 + ((hash >>> 17) % 42)
  const stripeW = 14 + ((hash >>> 19) % 24)
  const ink = accent === 1 ? '#F48FB1' : '#EFEDE9'
  const field = accent === 2 ? '#1A1A1A' : '#141413'
  const hot = accent === 1 ? '#1A1A1A' : '#E61E6E'
  const dots = ['#4A4742', '#7D2445', '#1A1A1A'][accent]
  const title = (seed || 'UNTITLED').toUpperCase().slice(0, 28)

  return (
    <svg
      viewBox="0 0 200 200"
      className="h-full w-full"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label={`Procedural cover artwork for ${seed}`}
    >
      <defs>
        <pattern id={`cover-dots-${uid}`} width="5.5" height="5.5" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.4" fill={dots} />
        </pattern>
        <clipPath id={`cover-clip-${uid}`}>
          <rect width="200" height="200" />
        </clipPath>
      </defs>
      <g clipPath={`url(#cover-clip-${uid})`}>
        <rect width="200" height="200" fill={field} />
        <rect width="200" height="200" fill={`url(#cover-dots-${uid})`} opacity="0.62" />

        <g stroke="rgba(239,237,233,0.12)" strokeWidth="0.4">
          {[20, 44, 68, 92, 116, 140, 164, 188].map((value) => (
            <path key={`h-${value}`} d={`M0 ${value}h200`} />
          ))}
          {[26, 50, 74, 98, 122, 146, 170, 194].map((value) => (
            <path key={`v-${value}`} d={`M${value} 0v200`} />
          ))}
        </g>

        <rect x={stripeX} y="0" width={stripeW} height="200" fill={hot} />
        <rect x={stripeX} y="0" width={stripeW} height="200" fill={`url(#cover-dots-${uid})`} opacity="0.4" />

        <g transform={`translate(${offsetX} ${offsetY}) rotate(${(angle * 180) / Math.PI})`}>
          {Array.from({ length: ringCount }).map((_, index) => (
            <circle
              key={index}
              cx="0"
              cy="0"
              r={radius + index * (7 + (index % 2) * 4)}
              fill="none"
              stroke={index === 0 ? hot : ink}
              strokeWidth={index === 0 ? 1.6 : 0.55}
              strokeDasharray={index % 3 === 0 ? undefined : `${1 + index} ${4 + index}`}
              opacity={index === 0 ? 0.95 : 0.46}
            />
          ))}
          <circle cx="0" cy="0" r={Math.max(4, radius * 0.32)} fill={hot} />
          <path
            d={`M${-radius} 0H${radius}`}
            stroke={ink}
            strokeWidth="0.45"
            opacity="0.65"
          />
          <path
            d={`M0 ${-radius}V${radius}`}
            stroke={ink}
            strokeWidth="0.45"
            opacity="0.65"
          />
        </g>

        <g fill={ink} opacity="0.75">
          {Array.from({ length: bars }).map((_, index) => {
            const height = 5 + ((hash >>> (index % 18)) % 18)
            return (
              <rect
                key={index}
                x={10 + index * 5.1}
                y={172 - height}
                width="1.6"
                height={height}
                opacity={0.35 + (index % 4) * 0.15}
              />
            )
          })}
        </g>

        <g fill={ink}>
          <rect x="10" y="10" width={34 + (hash % 26)} height="2.4" />
          <rect x="10" y="15" width="20" height="1" opacity="0.45" />
        </g>
        <g fill={ink} fontFamily="JetBrains Mono, monospace">
          <text x="10" y="181" fontSize="5.5" letterSpacing="0.9">
            {label}
          </text>
          <text x="10" y="190" fontSize="4.4" opacity="0.61" letterSpacing="0.6">
            {title.slice(0, 23)}
          </text>
        </g>
        <g fill={hot}>
          <text x="10" y="197" fontSize="3.8" letterSpacing="0.8">
            PROC / {uid.toUpperCase().slice(0, 8)}
          </text>
        </g>
        <g stroke={ink} strokeWidth="0.6" opacity="0.7">
          <path d="M180 10v17M171 10h18" />
        </g>
      </g>
    </svg>
  )
}
