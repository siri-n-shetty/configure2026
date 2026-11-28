export interface MapView {
  lat: number;
  lon: number;
  // 3D camera height in metres.
  height?: number;
  // 2D tile zoom level.
  zoom?: number;
}
