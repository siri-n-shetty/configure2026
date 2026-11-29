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
        </defs>
        <path fill="url(#cargo-sky)" d="M0 0h1600v900H0z" />
        <circle cx="1300" cy="170" r="90" fill="#86c4ce" opacity=".1" />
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
            <rect x="875" y="516" width="340" height="176" rx="7" fill="url(#cargo-trailer)" stroke="#b0c9d7" strokeWidth="2" />
            <path d="M890 536h310M890 668h310" stroke="#d1e1e8" opacity=".35" />
            <path d="M920 525v154m40-154v154m40-154v154m40-154v154m40-154v154m40-154v154m40-154v154" stroke="#183b53" opacity=".25" />
            <rect x="884" y="690" width="435" height="12" rx="3" fill="#182530" />
            <path d="M1225 580h74l49 55v65h-123Z" fill="#26888f" stroke="#7cc4c7" strokeWidth="2" />
            <path d="M1277 591h17l35 41h-52Z" fill="#142c40" />
            <rect x="1236" y="591" width="31" height="41" rx="3" fill="#142c40" />
            <path d="M1272 638v54m-29-46h14" stroke="#a0d6d7" strokeWidth="3" />
            <rect x="1336" y="667" width="13" height="12" rx="2" fill="#ffe5a2" />
            <rect x="872" y="678" width="6" height="10" fill="#e69072" />
            {[922, 972, 1245, 1309].map((x) => (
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
