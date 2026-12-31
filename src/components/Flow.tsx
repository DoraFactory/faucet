// A continuous family of curves in the operator's brand color.
export function Flow() {
  return (
    <svg aria-hidden="true" viewBox="0 0 1440 680" preserveAspectRatio="none" fill="none">
      <defs>
        <linearGradient id="ink">
          <stop stopColor="currentColor" stopOpacity=".55" />
          <stop offset=".25" stopColor="currentColor" stopOpacity=".2" />
          <stop offset=".5" stopColor="currentColor" stopOpacity="0" />
          <stop offset=".74" stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".6" />
        </linearGradient>
      </defs>
      <g stroke="url(#ink)" strokeWidth=".9">
        {Array.from({ length: 34 }, (_, i) => {
          const t = i / 33
          return (
            <path
              key={i}
              d={
                'M-30 ' +
                (165 + t * 220) +
                ' C160 ' +
                (210 - t * 110) +
                ' 225 ' +
                (570 - t * 250) +
                ' 540 ' +
                (380 + t * 90) +
                ' S925 ' +
                (160 + t * 290) +
                ' 1120 ' +
                (330 + t * 80) +
                ' S1330 ' +
                (410 - t * 290) +
                ' 1470 ' +
                (245 + t * 130)
              }
            />
          )
        })}
      </g>
    </svg>
  )
}
