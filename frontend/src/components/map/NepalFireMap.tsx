import React, { useEffect, useMemo, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { LineLayer, PolygonLayer, ScatterplotLayer } from "@deck.gl/layers";
import type {
  Authority,
  GeoJsonFeatureCollection,
  Hotspot,
  Site,
  SpreadSimulationResult,
} from "@/api/types";
import { RISK_COLORS } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function buildRasterStyle(theme: "dark" | "light", satellite: boolean): maplibregl.StyleSpecification {
  if (satellite) {
    return {
      version: 8,
      sources: {
        basemap: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          attribution: "© Esri World Imagery",
        },
        labels: {
          type: "raster",
          tiles: [
            "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
          ],
          tileSize: 256,
        },
      },
      layers: [
        { id: "basemap-layer", type: "raster", source: "basemap", minzoom: 0, maxzoom: 19 },
        { id: "labels-layer", type: "raster", source: "labels", minzoom: 0, maxzoom: 19 },
      ],
    };
  }

  if (theme === "dark") {
    return {
      version: 8,
      sources: {
        basemap: {
          type: "raster",
          tiles: [
            "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
          ],
          tileSize: 256,
          attribution: "© Esri, OpenStreetMap contributors",
        },
        labels: {
          type: "raster",
          tiles: [
            "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
          ],
          tileSize: 256,
        },
      },
      layers: [
        { id: "basemap-layer", type: "raster", source: "basemap", minzoom: 0, maxzoom: 16 },
        { id: "labels-layer", type: "raster", source: "labels", minzoom: 0, maxzoom: 16 },
      ],
    };
  }

  return {
    version: 8,
    sources: {
      basemap: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        attribution: "© OpenStreetMap contributors",
      },
    },
    layers: [
      { id: "basemap-layer", type: "raster", source: "basemap", minzoom: 0, maxzoom: 19 },
    ],
  };
}

export function NepalFireMap({
  sites,
  authorities,
  hotspots,
  riskGrid,
  spread,
  onSelectSite,
  onMapClick,
}: {
  sites: Site[];
  authorities: Authority[];
  hotspots: Hotspot[];
  riskGrid?: GeoJsonFeatureCollection | null;
  spread?: SpreadSimulationResult | null;
  onSelectSite?: (siteId: string) => void;
  onMapClick?: (lat: number, lon: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const extremeMarkersRef = useRef<maplibregl.Marker[]>([]);

  const theme = useAppStore((s) => s.theme);
  const layers = useAppStore((s) => s.layers);
  const selectedSiteId = useAppStore((s) => s.selectedSiteId);

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildRasterStyle(theme, layers.satellite),
      center: [84.124, 28.15],
      zoom: 6.4,
      pitch: 24,
      attributionControl: { compact: true },
    });

    const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
    map.addControl(overlay as unknown as maplibregl.IControl);
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");

    map.on("click", (e) => {
      const clusterFeatures = map.getLayer("site-clusters")
        ? map.queryRenderedFeatures(e.point, { layers: ["site-clusters"] })
        : [];
      if (clusterFeatures.length > 0) {
        const coords = (clusterFeatures[0].geometry as GeoJSON.Point).coordinates as [number, number];
        map.flyTo({ center: coords, zoom: Math.min(10, map.getZoom() + 2.2), duration: 550 });
        return;
      }
      onMapClick?.(Number(e.lngLat.lat.toFixed(5)), Number(e.lngLat.lng.toFixed(5)));
    });

    mapRef.current = map;
    overlayRef.current = overlay;

    return () => {
      extremeMarkersRef.current.forEach((m) => m.remove());
      extremeMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  // Update basemap style when theme or satellite toggle changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(buildRasterStyle(theme, layers.satellite));
  }, [theme, layers.satellite]);

  // MapLibre GeoJSON clustering when zoomed out (zoom < 7.2)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const geojson: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: sites.map((s) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [s.lon, s.lat] },
        properties: { id: s.id, score: s.current_risk_score },
      })),
    };

    const syncClusters = () => {
      if (!map.isStyleLoaded()) return;
      const existing = map.getSource("sites-cluster-src") as maplibregl.GeoJSONSource | undefined;
      if (existing) {
        existing.setData(geojson);
        return;
      }
      map.addSource("sites-cluster-src", {
        type: "geojson",
        data: geojson,
        cluster: true,
        clusterMaxZoom: 7.2,
        clusterRadius: 42,
      });
      map.addLayer({
        id: "site-clusters",
        type: "circle",
        source: "sites-cluster-src",
        filter: ["has", "point_count"],
        maxzoom: 7.5,
        paint: {
          "circle-color": "#FF5A1F",
          "circle-opacity": 0.88,
          "circle-radius": ["step", ["get", "point_count"], 16, 5, 20, 12, 24],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#FFFFFF",
        },
      });
      map.addLayer({
        id: "site-cluster-count",
        type: "symbol",
        source: "sites-cluster-src",
        filter: ["has", "point_count"],
        maxzoom: 7.5,
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-size": 12,
        },
        paint: { "text-color": "#FFFFFF" },
      });
    };

    if (map.isStyleLoaded()) syncClusters();
    map.on("styledata", syncClusters);
    return () => {
      map.off("styledata", syncClusters);
    };
  }, [sites, theme, layers.satellite]);

  // Fly to selected site smoothly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedSiteId) return;
    const site = sites.find((s) => s.id === selectedSiteId);
    if (site) {
      map.flyTo({ center: [site.lon, site.lat], zoom: 10.2, duration: 950, essential: true });
    }
  }, [selectedSiteId, sites]);

  // Build memoized deck.gl layers
  const deckLayers = useMemo(() => {
    const result: unknown[] = [];

    if (layers.heatmap && riskGrid?.features?.length) {
      result.push(
        new PolygonLayer({
          id: "risk-grid-layer",
          data: riskGrid.features,
          pickable: false,
          stroked: false,
          filled: true,
          getPolygon: (f: GeoJsonFeatureCollection["features"][number]) => f.geometry.coordinates[0],
          getFillColor: (f: GeoJsonFeatureCollection["features"][number]) => {
            const score = Number(f.properties.score ?? 20);
            if (score >= 85) return [220, 38, 38, 125];
            if (score >= 70) return [239, 68, 68, 105];
            if (score >= 50) return [249, 115, 22, 85];
            if (score >= 25) return [234, 179, 8, 60];
            return [34, 197, 94, 42];
          },
        })
      );
    }

    if (layers.spread && spread?.polygons?.features?.length) {
      result.push(
        new PolygonLayer({
          id: "spread-polygons-layer",
          data: spread.polygons.features,
          pickable: true,
          stroked: true,
          filled: true,
          lineWidthMinPixels: 2,
          getPolygon: (f: GeoJsonFeatureCollection["features"][number]) => f.geometry.coordinates[0],
          getFillColor: (f: GeoJsonFeatureCollection["features"][number]) => {
            const mins = Number(f.properties.minutes ?? 60);
            if (mins === 30) return [220, 38, 38, 120];
            if (mins === 60) return [249, 115, 22, 85];
            return [234, 179, 8, 55];
          },
          getLineColor: [255, 90, 31, 220],
        })
      );
    }

    if (layers.hotspots && hotspots.length) {
      result.push(
        new ScatterplotLayer({
          id: "firms-hotspots-layer",
          data: hotspots,
          pickable: true,
          radiusUnits: "pixels",
          getPosition: (h: Hotspot) => [h.lon, h.lat],
          getRadius: 7,
          getFillColor: [255, 214, 10, 220],
          getLineColor: [220, 38, 38, 255],
          stroked: true,
          lineWidthMinPixels: 2,
        })
      );
    }

    if (layers.authorities && authorities.length) {
      result.push(
        new ScatterplotLayer({
          id: "authorities-layer",
          data: authorities,
          pickable: true,
          radiusUnits: "pixels",
          getPosition: (a: Authority) => [a.lon, a.lat],
          getRadius: 6,
          getFillColor: [56, 189, 248, 220],
          getLineColor: [255, 255, 255, 200],
          stroked: true,
          lineWidthMinPixels: 1.5,
        })
      );
    }

    if (layers.wind && sites.length) {
      const windLines = sites.map((s, idx) => {
        const angleRad = (((idx * 35 + 210) % 360) * Math.PI) / 180;
        const len = 0.08 + (s.current_risk_score / 100) * 0.14;
        return {
          from: [s.lon, s.lat],
          to: [s.lon + Math.sin(angleRad) * len, s.lat + Math.cos(angleRad) * len],
        };
      });
      result.push(
        new LineLayer({
          id: "wind-vectors-layer",
          data: windLines,
          getSourcePosition: (d: { from: [number, number] }) => d.from,
          getTargetPosition: (d: { to: [number, number] }) => d.to,
          getColor: [148, 163, 184, 190],
          getWidth: 2,
        })
      );
    }

    // Main site markers in deck.gl (smooth for 100+ markers)
    if (sites.length) {
      result.push(
        new ScatterplotLayer({
          id: "sites-scatter-layer",
          data: sites,
          pickable: true,
          radiusUnits: "pixels",
          getPosition: (s: Site) => [s.lon, s.lat],
          getRadius: (s: Site) => (s.id === selectedSiteId ? 13 : s.current_risk_level === "EXTREME" ? 11 : 8),
          getFillColor: (s: Site) => [...hexToRgb(RISK_COLORS[s.current_risk_level]), 235],
          getLineColor: (s: Site) =>
            s.id === selectedSiteId ? [255, 255, 255, 255] : [10, 12, 16, 220],
          stroked: true,
          lineWidthMinPixels: 2,
          onClick: (info: { object?: Site }) => {
            if (info.object && onSelectSite) {
              onSelectSite(info.object.id);
            }
          },
          updateTriggers: {
            getRadius: [selectedSiteId, sites],
            getFillColor: [sites],
            getLineColor: [selectedSiteId],
          },
        })
      );
    }

    return result;
  }, [layers, riskGrid, spread, hotspots, authorities, sites, selectedSiteId, onSelectSite]);

  useEffect(() => {
    overlayRef.current?.setProps({ layers: deckLayers as never });
  }, [deckLayers]);

  // Pulsing HTML rings for VERY_HIGH & EXTREME sites (visible across an exhibition room)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    extremeMarkersRef.current.forEach((m) => m.remove());
    extremeMarkersRef.current = [];

    const urgentSites = sites.filter(
      (s) => s.current_risk_level === "EXTREME" || s.current_risk_level === "VERY_HIGH"
    );

    urgentSites.forEach((s) => {
      const el = document.createElement("button");
      el.type = "button";
      el.ariaLabel = `${s.name} ${s.current_risk_level}`;
      const isExtreme = s.current_risk_level === "EXTREME";
      el.className = `rounded-full cursor-pointer border-2 transition-transform ${
        isExtreme ? "pulse-extreme border-red-400 bg-red-600/35" : "border-red-400/70 bg-red-500/20"
      }`;
      el.style.width = isExtreme ? "28px" : "22px";
      el.style.height = isExtreme ? "28px" : "22px";
      el.onclick = (e) => {
        e.stopPropagation();
        onSelectSite?.(s.id);
      };
      const marker = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([s.lon, s.lat])
        .addTo(map);
      extremeMarkersRef.current.push(marker);
    });
  }, [sites, onSelectSite]);

  return <div ref={containerRef} className="h-full w-full" />;
}
