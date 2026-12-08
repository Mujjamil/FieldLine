import type { ExpressionSpecification } from "maplibre-gl";

export const cityPalette = {
  ground: "#faf5e9",
  water: "#74cbd9",
  park: "#a8dcb6",
  wood: "#87c6a4",
  residential: "#f6ecdf",
};

export const buildingColor: ExpressionSpecification = [
  "interpolate", ["linear"], ["coalesce", ["get", "render_height"], 4],
  4, "#edcab1",
  12, "#e4bdc5",
  24, "#c4b9de",
  45, "#9eb4df",
];
