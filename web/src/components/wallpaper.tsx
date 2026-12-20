/** 沿用选型预览的曲面轮廓。静态渐变由主题变量着色，切换主题无需重绘位移图。 */
export function Wallpaper() {
  return (
    <div className="wallpaper" aria-hidden="true">
      <svg viewBox="0 0 1000 420" preserveAspectRatio="none" focusable="false">
        <defs>
          <linearGradient id="mist" x2="1" y2="1">
            <stop stopColor="var(--wall-lilac)" />
            <stop offset=".42" stopColor="var(--wall-sky)" />
            <stop offset=".8" stopColor="var(--wall-aqua)" />
          </linearGradient>
          <linearGradient id="fold" gradientUnits="userSpaceOnUse" x1="80" y1="30" x2="330" y2="216">
            <stop stopColor="var(--wall-aqua)" />
            <stop offset=".53" stopColor="var(--wall-blue)" />
            <stop offset=".84" stopColor="var(--wall-lilac)" />
            <stop offset="1" stopColor="var(--wall-sky)" />
          </linearGradient>
          <linearGradient id="swell" gradientUnits="userSpaceOnUse" x1="380" y1="90" x2="526" y2="315">
            <stop stopColor="var(--wall-light)" />
            <stop offset=".21" stopColor="var(--wall-sky)" />
            <stop offset=".43" stopColor="var(--wall-aqua)" />
            <stop offset=".78" stopColor="var(--wall-blue)" />
            <stop offset="1" stopColor="var(--wall-indigo)" />
          </linearGradient>
          <linearGradient id="ridge" gradientUnits="userSpaceOnUse" x1="490" y1="131" x2="575" y2="320">
            <stop stopColor="var(--wall-light)" />
            <stop offset=".16" stopColor="var(--wall-lilac)" />
            <stop offset=".66" stopColor="var(--wall-indigo)" />
            <stop offset="1" stopColor="var(--wall-blue)" />
          </linearGradient>
          <linearGradient id="tide" gradientUnits="userSpaceOnUse" x1="623" y1="140" x2="682" y2="400">
            <stop stopColor="var(--wall-sky)" />
            <stop offset=".33" stopColor="var(--wall-aqua)" />
            <stop offset=".61" stopColor="var(--wall-blue)" />
            <stop offset="1" stopColor="var(--wall-indigo)" />
          </linearGradient>
        </defs>
        <rect width="1000" height="420" fill="url(#mist)" />
        <path d="M0 0H445 C293 124 336 287 0 384Z" fill="url(#fold)" />
        <path d="M0 303C330 341 384 10 750 -20H1010V420H0Z" fill="url(#swell)" />
        <path d="M0 361C362 341 315 132 794 -30H1010V420H0Z" fill="url(#swell)" />
        <path d="M10 430C412 420 366 68 1020 15V430Z" fill="url(#ridge)" />
        <path d="M270 440C469 358 487 54 1020 120V430Z" fill="url(#tide)" />
        <path d="M220 458C690 466 612 69 1012 201V458Z" fill="url(#ridge)" transform="translate(0 50)" />
      </svg>
    </div>
  )
}
