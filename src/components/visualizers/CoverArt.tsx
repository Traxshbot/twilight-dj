import type { DemoVariant } from '../../audio/demoTracks'

export function CoverArt({ variant, code }: { variant: DemoVariant; code: string }) {
  if (variant === 'A') {
    return (
      <svg
        viewBox="0 0 200 200"
        className="h-full w-full"
        preserveAspectRatio="xMidYMid slice"
        role="img"
        aria-label="Deck A generative cover artwork"
      >
        <defs>
          <pattern id="cover-a-dots" width="5" height="5" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.38" fill="#4A4742" />
          </pattern>
        </defs>
        <rect width="200" height="200" fill="#141413" />
        <rect width="200" height="200" fill="url(#cover-a-dots)" opacity="0.55" />
        <g stroke="#3B3935" strokeWidth="0.45">
          <path d="M0 30h200M0 60h200M0 90h200M0 120h200M0 150h200M0 180h200" />
          <path d="M30 0v200M60 0v200M90 0v200M120 0v200M150 0v200M180 0v200" />
        </g>
        <rect x="158" y="0" width="30" height="200" fill="#E61E6E" />
        <rect x="158" y="0" width="30" height="200" fill="url(#cover-a-dots)" opacity="0.35" />
        <circle cx="92" cy="88" r="63" fill="none" stroke="#EFEDE9" strokeWidth="0.7" />
        <circle
          cx="92"
          cy="88"
          r="44"
          fill="none"
          stroke="#7C7871"
          strokeWidth="0.6"
          strokeDasharray="1 5"
        />
        <circle cx="92" cy="88" r="24" fill="#E61E6E" />
        <path d="M92 64a24 24 0 0 1 0 48Z" fill="#F48FB1" />
        <path d="M0 154c53 0 97-28 158-86" fill="none" stroke="#E61E6E" strokeWidth="0.8" />
        <path d="M0 160c53 0 97-28 158-86" fill="none" stroke="#EFEDE9" strokeWidth="0.35" />
        <g fill="#EFEDE9">
          <rect x="10" y="10" width="37" height="2.5" />
          <rect x="10" y="15" width="22" height="1" opacity="0.45" />
        </g>
        <g fill="#141413">
          <text x="164" y="28" fontSize="8" fontFamily="Space Mono, monospace" fontWeight="700">
            A
          </text>
          <text x="164" y="38" fontSize="4.6" fontFamily="JetBrains Mono, monospace">
            01—124
          </text>
        </g>
        <g fill="#EFEDE9" fontFamily="JetBrains Mono, monospace">
          <text x="10" y="169" fontSize="6.2" letterSpacing="1.1">
            TWILIGHT DJ
          </text>
          <text x="10" y="178" fontSize="4.8" opacity="0.55" letterSpacing="0.8">
            GENERATIVE SIGNAL / {code}
          </text>
          <text x="10" y="190" fontSize="4.8" opacity="0.75" letterSpacing="0.6">
            A—SIDE / 33 ⅓
          </text>
        </g>
        <g stroke="#141413" strokeWidth="1.3">
          {[0, 3, 5, 6, 9, 10, 12, 14, 15, 18, 20].map((offset, index) => (
            <path key={offset} d={`M${133 + index * 2.2} 170v${16 - (index % 4) * 2.5}`} />
          ))}
        </g>
        <path d="M187 144v40" stroke="#EFEDE9" strokeWidth="0.4" opacity="0.35" />
        <g fill="#EFEDE9" opacity="0.7">
          <circle cx="163" cy="166" r="0.8" />
          <circle cx="163" cy="170" r="0.8" />
          <circle cx="163" cy="174" r="0.8" />
        </g>
        <g stroke="#F48FB1" strokeWidth="0.5">
          <path d="M187 10v18M178 10h18" />
        </g>
      </svg>
    )
  }

  return (
    <svg
      viewBox="0 0 200 200"
      className="h-full w-full"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="Deck B generative cover artwork"
    >
      <defs>
        <pattern id="cover-b-dots" width="6" height="6" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.42" fill="#7D2445" />
        </pattern>
      </defs>
      <rect width="200" height="200" fill="#F48FB1" />
      <rect width="200" height="200" fill="url(#cover-b-dots)" opacity="0.65" />
      <g stroke="#1A1A1A" strokeWidth="0.4" opacity="0.28">
        <path d="M0 25h200M0 50h200M0 75h200M0 100h200M0 125h200M0 150h200M0 175h200" />
        <path d="M25 0v200M50 0v200M75 0v200M100 0v200M125 0v200M150 0v200M175 0v200" />
      </g>
      <rect x="148" y="0" width="24" height="200" fill="#1A1A1A" />
      <circle cx="76" cy="82" r="58" fill="#1A1A1A" />
      <circle cx="76" cy="82" r="58" fill="none" stroke="#F48FB1" strokeWidth="1.4" strokeDasharray="2 8" />
      <circle cx="132" cy="110" r="40" fill="none" stroke="#1A1A1A" strokeWidth="1" />
      <circle cx="132" cy="110" r="28" fill="none" stroke="#1A1A1A" strokeWidth="0.5" />
      <circle cx="132" cy="110" r="6" fill="#E61E6E" />
      <path d="M76 24v116" stroke="#F48FB1" strokeWidth="0.5" opacity="0.7" />
      <path d="M18 82h116" stroke="#F48FB1" strokeWidth="0.5" opacity="0.7" />
      <path d="M0 145h200" stroke="#1A1A1A" strokeWidth="1.5" />
      <rect x="0" y="152" width="200" height="7" fill="#E61E6E" />
      <g fill="#1A1A1A">
        <rect x="10" y="10" width="26" height="2.4" />
        <rect x="10" y="15" width="48" height="1" opacity="0.4" />
      </g>
      <g fill="#F48FB1">
        <text x="155" y="28" fontSize="8" fontFamily="Space Mono, monospace" fontWeight="700">
          B
        </text>
        <text x="154" y="38" fontSize="4.6" fontFamily="JetBrains Mono, monospace">
          02—128
        </text>
      </g>
      <g fill="#1A1A1A" fontFamily="JetBrains Mono, monospace">
        <text x="10" y="172" fontSize="6.2" letterSpacing="1.1">
          TWILIGHT DJ
        </text>
        <text x="10" y="181" fontSize="4.8" opacity="0.6" letterSpacing="0.8">
          GENERATIVE SIGNAL / {code}
        </text>
        <text x="10" y="191" fontSize="4.8" opacity="0.8" letterSpacing="0.6">
          B—SIDE / 45 RPM
        </text>
      </g>
      <g stroke="#F48FB1" strokeWidth="0.6">
        <path d="M180 10v17M171 10h18" />
      </g>
      <g fill="#1A1A1A" opacity="0.55">
        <circle cx="137" cy="170" r="0.8" />
        <circle cx="142" cy="170" r="0.8" />
        <circle cx="147" cy="170" r="0.8" />
      </g>
    </svg>
  )
}
