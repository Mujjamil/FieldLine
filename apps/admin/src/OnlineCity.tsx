import { buildingColor, cityPalette } from "./cityPalette";
import React, { useEffect, useRef, useState } from "react";
import { Map, Marker, NavigationControl, type GeoJSONSource } from "maplibre-gl";
import { staleMs, type Device } from "@field/shared";

// Draw the reported accuracy in metres around the fix, including across the dateline.
function accuracyArea(lon: number, lat: number, metres: number | null): GeoJSON.FeatureCollection {
  if (!metres || metres <= 0) return { type: "FeatureCollection", features: [] };
  const rad = Math.PI / 180, phi = lat * rad, arc = metres / 6371008.8;
  const ring = Array.from({ length: 64 }, (_, i) => {
    const angle = i * Math.PI / 32;
    const y = Math.asin(Math.sin(phi) * Math.cos(arc) + Math.cos(phi) * Math.sin(arc) * Math.cos(angle));
    const dx = Math.atan2(Math.sin(angle) * Math.sin(arc) * Math.cos(phi), Math.cos(arc) - Math.sin(phi) * Math.sin(y));
    return [lon + dx / rad, y / rad];
  });
  ring.push(ring[0]);
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } }] };
}

export function OnlineCity({ devices, device, select, fallback }: {
  devices: Device[]; device: Device; select: (id: string) => void; fallback: () => void;
}) {
  const node = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | null>(null);
  const lon = device.longitude!, lat = device.latitude!;
  const initialCenter = useRef<[number, number]>([lon, lat]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let map: Map;
    try {
      map = new Map({ container: node.current!, center: initialCenter.current, zoom: 17, pitch: 55, bearing: -28,
        style: "https://tiles.openfreemap.org/styles/positron" });
    } catch { fallback(); return; }
    mapRef.current = map;
    map.addControl(new NavigationControl(), "top-right");
    const timeout = window.setTimeout(fallback, 20000);
    const onError = (event: {sourceId?: string}) => {
      if (!map.getStyle()?.layers?.length || event.sourceId === "openmaptiles") fallback();
    };
    map.on("error", onError);
    map.on("load", () => {
      clearTimeout(timeout);
      if (!map.getSource("openmaptiles")) { fallback(); return; }
      const baseColors = [
        ["background", "background-color", cityPalette.ground],
        ["water", "fill-color", cityPalette.water],
        ["waterway", "line-color", cityPalette.water],
        ["park", "fill-color", cityPalette.park],
        ["landcover_wood", "fill-color", cityPalette.wood],
        ["landuse_residential", "fill-color", cityPalette.residential],
      ] as const;
      for (const [layer, property, color] of baseColors) {
        if (map.getLayer(layer)) map.setPaintProperty(layer, property, color);
      }
      const labels = map.getStyle().layers.find(layer => layer.type === "symbol")?.id;
      map.addSource("fix-area", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "fix-area", type: "fill", source: "fix-area",
        paint: { "fill-color": "#4268cf", "fill-opacity": 0.16, "fill-outline-color": "#2857be" } }, labels);
      map.addLayer({ id: "fieldline-buildings", type: "fill-extrusion", source: "openmaptiles", "source-layer": "building", minzoom: 14,
        paint: { "fill-extrusion-color": buildingColor, "fill-extrusion-height": ["coalesce", ["get", "render_height"], 4],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0], "fill-extrusion-opacity": 0.88 } }, labels);
      setReady(true);
    });
    return () => { clearTimeout(timeout); map.off("error", onError); map.remove(); mapRef.current = null; };
  }, [fallback]);

  useEffect(() => {
    mapRef.current?.easeTo({ center: [lon, lat], duration: 500 });
  }, [device.id, lon, lat]);

  useEffect(() => {
    if (ready) mapRef.current?.getSource<GeoJSONSource>("fix-area")?.setData(accuracyArea(lon, lat, device.accuracy));
  }, [ready, lon, lat, device.accuracy]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const markers: Marker[] = [];
    for (const d of devices) {
      if (d.latitude == null || d.longitude == null || (d.id !== device.id && d.name === "Survey beacon (synthetic)")) continue;
      const live = d.current_session && d.state === "active" && Date.now() - Date.parse(d.measured ?? "") < staleMs;
      const pin = document.createElement("button");
      pin.className = "demo-city-marker";
      pin.textContent = d.name + (live ? " · Live" : " · Last known");
      pin.onclick = () => select(d.id);
      markers.push(new Marker({ element: pin, anchor: "bottom" }).setLngLat([d.longitude, d.latitude]).addTo(map));
    }
    return () => markers.forEach(marker => marker.remove());
  }, [devices, device.id, select]);

  return <div className="map" ref={node} aria-label="Online 3D device map" />;
}
