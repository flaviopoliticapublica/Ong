import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { Cluster } from '../types';

const GUAIANASES: L.LatLngTuple = [-23.5420, -46.4150];

const color = (score: number) => (score >= 70 ? '#b91c1c' : score >= 40 ? '#d97706' : '#2563eb');

interface Props {
  clusters: Cluster[];
  selected: Cluster | null;
  onSelect: (cluster: Cluster) => void;
}

export default function ClusterMap({ clusters, selected, onSelect }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    const instance = L.map(element.current!).setView(GUAIANASES, 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; colaboradores do OpenStreetMap',
    }).addTo(instance);
    layer.current = L.layerGroup().addTo(instance);
    map.current = instance;
    return () => {
      instance.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    layer.current?.clearLayers();
    for (const cluster of clusters) {
      L.circleMarker([cluster.lat, cluster.lon], {
        radius: cluster.id === selected?.id ? 12 : 8,
        color: color(cluster.priority_score),
        fillOpacity: 0.7,
      })
        .on('click', () => onSelect(cluster))
        .addTo(layer.current!);
    }
  }, [clusters, selected, onSelect]);

  useEffect(() => {
    if (selected) map.current?.setView([selected.lat, selected.lon], 18, { animate: false });
  }, [selected]);

  // "isolate" mantém os z-index do Leaflet abaixo do modal.
  return <div ref={element} className="isolate h-full w-full" />;
}
