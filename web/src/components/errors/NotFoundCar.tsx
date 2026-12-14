// 061G: the Paper 404 board's drawing, a car that lost a wheel, in the theme's colours.

/** One wheel: the tyre, five curved spokes and the hub. */
function Wheel({ transform }: { transform: string }) {
  return (
    <g transform={transform}>
      <circle r="32.5" className="fill-surface-0 stroke-ink" strokeWidth="13" />
      <g className="fill-ink" stroke="none">
        {[0, 72, 144, 216, 288].map((angle) => (
          <path key={angle} transform={`rotate(${angle})`} d="M-5-4Q-4-16-14-24L-2-28Q5-18 4-4Z" />
        ))}
      </g>
      <circle r="6" fill="none" className="stroke-ink" strokeWidth="6" />
    </g>
  );
}

/** Decorative only: the page's heading and text say what happened. Drawn left to right in
 * both languages, like the logo. */
export function NotFoundCar() {
  return (
    <svg
      viewBox="0 0 480 240"
      aria-hidden="true"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-auto w-full max-w-[480px] flex-[0_1_480px]"
    >
      <line x1="8" y1="220" x2="472" y2="220" className="stroke-ink" strokeWidth="3" />
      <g transform="rotate(5 110 196)" className="stroke-ink" strokeWidth="4">
        <path
          className="fill-surface-1"
          d="M30 196 H78 A32 32 0 0 1 142 196 H262 A32 32 0 0 1 326 196 H362 V164 Q362 150 348 148 L310 142 L276 104 Q268 96 256 96 H178 Q166 96 158 104 L124 140 L46 148 Q30 150 30 166 Z"
        />
        <path d="M168 136 L188 110 H210 V136 Z" />
        <path d="M226 136 V110 H252 Q258 110 262 116 L280 136 Z" />
        <Wheel transform="translate(110 196) skewX(-12) scale(.72)" />
        <line x1="310" y1="142" x2="342" y2="98" className="stroke-brand" strokeWidth="6" />
      </g>
      <g className="fill-surface-3 stroke-ink" strokeWidth="3">
        <circle cx="352" cy="76" r="9" />
        <circle cx="368" cy="52" r="13" />
        <circle cx="392" cy="24" r="17" />
      </g>
      <Wheel transform="translate(440 196) rotate(40) skewX(-12) scale(.72)" />
      <g className="fill-signal">
        <rect x="380" y="182" width="28" height="5" transform="skewX(-17)" className="origin-center [transform-box:fill-box]" />
        <rect x="370" y="195" width="38" height="5" transform="skewX(-17)" className="origin-center [transform-box:fill-box]" />
        <rect x="384" y="208" width="24" height="5" transform="skewX(-17)" className="origin-center [transform-box:fill-box]" />
      </g>
    </svg>
  );
}
