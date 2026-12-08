import { buildingColor, cityPalette } from "./cityPalette";
import React, {useEffect,useRef} from "react";
import {Map,Marker,NavigationControl,type LngLatBoundsLike} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type {Device} from "@field/shared";

const sites = [
  {name:"sf",lat:37.7749,lon:-122.4194,x:2620,y:6332},
  {name:"la",lat:34.0522,lon:-118.2437,x:2810,y:6542}
];
export function sampleSite(d?:Device) {
  return d?.name === "Survey beacon (synthetic)" ? sites.find(s=>s.lat===d.latitude && s.lon===d.longitude) : undefined;
}

export function DemoCity({site,accuracy,fallback}:{site:typeof sites[number];accuracy:number|null;fallback:()=>void}) {
  const node=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const longitude=(x:number)=>x/16384*360-180;
    const latitude=(y:number)=>Math.atan(Math.sinh(Math.PI*(1-2*y/16384)))*180/Math.PI;
    const bounds:[number,number,number,number]=[longitude(site.x),latitude(site.y+1),longitude(site.x+1),latitude(site.y)];
    let map: Map;
    try {
      map=new Map({container:node.current!,center:[site.lon,site.lat],zoom:17.1,minZoom:16,maxZoom:19,
        pitch:52,bearing:-28,maxBounds:bounds as LngLatBoundsLike,
        style:{version:8,light:{anchor:"viewport",position:[1.5,205,38],color:"#ffffff",intensity:0.55},
          sources:{district:{type:"vector",tiles:[new URL("/city/"+site.name+".pbf",window.location.origin).href],minzoom:14,maxzoom:14,bounds,
            attribution:'<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'}},
          layers:[
            {id:"ground",type:"background",paint:{"background-color":cityPalette.ground}},
            {id:"parks",type:"fill",source:"district","source-layer":"park",paint:{"fill-color":cityPalette.park}},
            {id:"water",type:"fill",source:"district","source-layer":"water",paint:{"fill-color":cityPalette.water}},
            {id:"streets",type:"line",source:"district","source-layer":"transportation",paint:{"line-color":"#fff","line-width":["interpolate",["linear"],["zoom"],15,3,18,13]}},
            {id:"buildings",type:"fill-extrusion",source:"district","source-layer":"building",paint:{
              "fill-extrusion-color":buildingColor,"fill-extrusion-height":["coalesce",["get","render_height"],4],
              "fill-extrusion-base":["coalesce",["get","render_min_height"],0],"fill-extrusion-vertical-gradient":true}}
          ]}});
    } catch {fallback();return;}
    map.on("error",fallback);
    map.addControl(new NavigationControl(),"top-right");
    const label=document.createElement("div");
    label.className="demo-city-marker";
    label.textContent="Demo beacon";
    new Marker({element:label,anchor:"bottom"}).setLngLat([site.lon,site.lat]).addTo(map);
    map.on("load",()=>{
      if(!accuracy)return;
      const ring = Array.from({length:64},(_,i)=>{
        const a=i*Math.PI/32;
        return [site.lon+accuracy*Math.cos(a)/(111320*Math.cos(site.lat*Math.PI/180)),site.lat+accuracy*Math.sin(a)/111320];
      });
      ring.push(ring[0]);
      map.addSource("estimate",{type:"geojson",data:{type:"Polygon",coordinates:[ring]}});
      map.addLayer({id:"uncertainty",type:"fill",source:"estimate",paint:{"fill-color":"#517dee","fill-opacity":0.38,"fill-outline-color":"#315ac1"}});
    });
    return ()=>{map.off("error",fallback);map.remove();};
  },[site,accuracy,fallback]);
  return <div ref={node} className="map" aria-label="3D district map of the selected demo beacon"/>;
}
