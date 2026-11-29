/** Decorative illustration, not a live vehicle location or planned route. */
export default function CargoRoadBackground() {
  return (
    <div className="cargo-road-background" aria-hidden="true">
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
        <defs>
          <linearGradient id="cargo-sky" x2="0" y2="1">
            <stop stopColor="#173a55" />
            <stop offset="1" stopColor="#091624" />
          </linearGradient>
          <linearGradient id="cargo-trailer" x2="0" y2="1">
            <stop stopColor="#8ba9bc" />
            <stop offset="1" stopColor="#385b73" />
          </linearGradient>
          <linearGradient id="cargo-day-sky" x2="0" y2="1">
            <stop stopColor="#68b8e8" />
            <stop offset="1" stopColor="#f7c98b" />
          </linearGradient>
        </defs>
        <path fill="url(#cargo-sky)" d="M0 0h1600v900H0z" />
        <g className="cargo-day-scene">
          <path fill="url(#cargo-day-sky)" d="M0 0h1600v900H0z" />
          <circle cx="1300" cy="170" r="65" fill="#ffe4a0" />
          <path d="M1060 245h130m-800-65h180" stroke="#fff5e5" strokeWidth="20" strokeLinecap="round" opacity=".4" />
        </g>
        <g className="cargo-night-scene">
          <path d="M1325 106a56 56 0 1 0 35 99 60 60 0 0 1-35-99" fill="#d9edff" />
          {[ [1050, 100], [1150, 240], [1450, 80], [1510, 280], [970, 200], [800, 110] ].map(([x, y]) => (
            <circle key={`${x}:${y}`} cx={x} cy={y} r="2.5" fill="#edf6ff" />
          ))}
        </g>
        <path d="M0 490 210 330 470 490 770 290 1130 490 1420 320 1600 450V900H0Z" fill="#214152" />
        <path d="M0 570 280 450 520 570 920 420 1260 560 1600 460V900H0Z" fill="#142d38" />
        <path d="M0 660Q800 565 1600 660V900H0Z" fill="#13212c" />
        <path d="M0 655Q800 560 1600 655" fill="none" stroke="#5a7584" strokeWidth="5" />
        <path d="M0 820H1600" stroke="#516270" strokeWidth="3" />
        <g className="cargo-road-markings" stroke="#b9c4c9" strokeWidth="5" strokeDasharray="70 65" opacity=".5">
          <path d="M-200 750H1800" />
        </g>
        <g className="cargo-truck-travel">
          <g className="cargo-truck-bob">
            <ellipse cx="1125" cy="721" rx="246" ry="17" fill="#030a10" opacity=".6" />
            <path d="M890 516h395q25 0 35 25l28 94v65H875V535q0-19 15-19Z" fill="#26888f" stroke="#a0d6d7" strokeWidth="2" />
            {[895, 950, 1005, 1060, 1115, 1170].map((x) => (
              <rect key={x} x={x} y="538" width="44" height="59" rx="5" fill="#142c40" stroke="#8fc6d3" />
            ))}
            <path d="M1230 538h54l29 59h-83Z" fill="#142c40" stroke="#8fc6d3" />
            <path d="M886 625h439" stroke="#b6e5dc" strokeWidth="7" />
            <rect x="884" y="690" width="435" height="12" rx="3" fill="#182530" />
            <path d="M1240 636h49v58h-49Z" fill="#183b53" stroke="#a0d6d7" strokeWidth="2" />
            <path className="cargo-night-scene" d="M1349 669 1570 625v110l-221-56Z" fill="#ffe5a2" opacity=".2" />
            <rect x="1336" y="667" width="13" height="12" rx="2" fill="#ffe5a2" />
            <rect x="872" y="678" width="6" height="10" fill="#e69072" />
            {[952, 1300].map((x) => (
              <g key={x} className="cargo-truck-wheel" style={{ transformOrigin: `${x}px 703px` }}>
                <circle cx={x} cy="703" r="23" fill="#080e15" stroke="#253443" strokeWidth="4" />
                <circle cx={x} cy="703" r="11" fill="#8c9fac" />
                <path d={`M${x - 8} 703h16m-8-8v16`} stroke="#3c5364" strokeWidth="3" />
              </g>
            ))}
          </g>
        </g>
      </svg>
      <div className="cargo-road-shade" />
    </div>
  );
}
