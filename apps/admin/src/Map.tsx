import React, { useCallback, useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { staleMs, type Device } from "@field/shared";

import {DemoCity,sampleSite} from "./DemoCity";
import { OnlineCity } from "./OnlineCity";
const provider = import.meta.env.VITE_MAP_PROVIDER ?? "city";
type Props = {devices:Device[];selected:string;select:(id:string)=>void};

export function MapView(props:Props) {
  const d=props.devices.find(item=>item.id===props.selected);
  const site=sampleSite(d);
  const [flat,setFlat]=useState(false);
  const [failed,setFailed]=useState(false);
  const fallback=useCallback(()=>{setFailed(true);setFlat(true);},[]);
  if(!d || provider==="grid" || (!site && provider !== "city"))return <StreetMap {...props}/>;
  return <div className="map-frame">
    {failed && <p role="status">3D rendering unavailable. Showing the street map.</p>}
    {<button className="map-mode" onClick={()=>{setFailed(false);setFlat(!flat);}}>{flat?"Show 3D map":"Show street map"}</button>}
    {flat ? <StreetMap {...props}/> : site ? <DemoCity site={site} accuracy={d?.accuracy??null} fallback={fallback}/> : <OnlineCity devices={props.devices} device={d} select={props.select} fallback={fallback}/>}
  </div>;
}

function StreetMap({
  devices,
  selected,
  select,
}: {
  devices: Device[];
  selected: string;
  select: (id: string) => void;
}) {
  const node = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    focused = useRef("");
  const [tileError, setTileError] = useState(false);
  const selectedDevice = devices.find((d) => d.id === selected);
  useEffect(() => {
    const m = L.map(node.current!, {zoomControl:false}).setView([20, 0], 2);
    map.current = m;
    if (
      import.meta.env.VITE_MAP_PROVIDER === "maptiler" &&
      import.meta.env.VITE_MAPTILER_KEY
    ) {
      L.tileLayer(
        "https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=" +
          encodeURIComponent(import.meta.env.VITE_MAPTILER_KEY),
        {
          attribution:
            '© <a href="https://www.maptiler.com/copyright/">MapTiler</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        },
      ).addTo(m);
    } else if (provider === "osm" || provider === "city") {
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      }).on("loading", () => setTileError(false))
        .on("tileerror", () => setTileError(true)).addTo(m);
    } else {
      class CoordinateGrid extends L.GridLayer {
        protected createTile(coords: L.Coords) {
          const tile = document.createElement("div");
          tile.className = "grid-tile";
          const p = m
            .unproject(L.point(coords.x * 256, coords.y * 256), coords.z)
            .wrap();
          tile.textContent = p.lat.toFixed(3) + "°, " + p.lng.toFixed(3) + "°";
          return tile;
        }
      }
      new CoordinateGrid({ attribution: "Local coordinate grid" }).addTo(m);
    }
    L.control.zoom({position:"topright"}).addTo(m);
    L.control.scale({position:"bottomright"}).addTo(m);
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    const m = map.current!,
      group = L.layerGroup().addTo(m);
    for (const d of devices) {
      if (d.latitude === null || d.longitude === null) continue;
      const sample = d.name === "Survey beacon (synthetic)";
      if (sample && d.id !== selected) continue;
      const live =
        d.current_session &&
        d.state === "active" &&
        Date.now() - Date.parse(d.measured!) < staleMs;
      const tooltip = document.createElement("span");
      tooltip.textContent = sample ? "Demo location · Survey beacon" : d.name;
      if (d.id === selected && d.accuracy !== null) {
        L.circle([d.latitude, d.longitude], {
          radius: d.accuracy, color: live ? "#07845e" : "#586d77",
          weight: 2, fillOpacity: 0.14, interactive: false,
        }).addTo(group);
      }
      L.circleMarker([d.latitude, d.longitude], {
        radius: d.id === selected ? 11 : 8,
        color: "#fff",
        weight: 3,
        fillColor: sample ? "#ae691a" : live ? "#07845e" : "#586d77",
        fillOpacity: 1,
      })
        .bindTooltip(tooltip, { permanent: d.id === selected, direction: "top", offset: [0,-10] })
        .on("click", () => select(d.id))
        .addTo(group);
    }
    return () => {
      group.remove();
    };
  }, [devices, selected, select]);
  useEffect(() => {
    if (
      selectedDevice?.latitude != null &&
      selectedDevice.longitude != null &&
      focused.current !== selected
    ) {
      map.current?.setView(
        [selectedDevice.latitude, selectedDevice.longitude],
        17,
      );
      focused.current = selected;
    }
  }, [selected, selectedDevice]);
  return <>{tileError && <p role="status">Some street map tiles could not load. Device coordinates are available below.</p>}<div className="map" ref={node} aria-label="Device location map" /></>;
}
