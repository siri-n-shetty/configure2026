const COLORS: Record<string, string> = {
  warning: "#d4a72c",
  normal: "#4f9e78",
  unknown: "#8b95a3",
};

/** Shared vector icon for Leaflet markers and Cesium billboards. */
export function truckMarkerImage(severity: string, selected = false): string {
  const color = COLORS[severity] ?? COLORS.unknown;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
    <circle cx="20" cy="20" r="18" fill="#0d1218" fill-opacity=".94" stroke="${selected ? "#ffffff" : color}" stroke-width="${selected ? 3 : 1.5}"/>
    <rect x="7" y="12" width="17" height="13" rx="2" fill="${color}"/>
    <path d="M25 16h5l5 6v5H25Z" fill="${color}"/>
    <path d="M27 18h2l3 4h-5Z" fill="#0d1218"/>
    <path d="M7 27h27" stroke="${color}" stroke-width="2"/>
    <circle cx="13" cy="28" r="3" fill="#e6eaf0" stroke="#0d1218" stroke-width="1.5"/>
    <circle cx="29" cy="28" r="3" fill="#e6eaf0" stroke="#0d1218" stroke-width="1.5"/>
  </svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}
