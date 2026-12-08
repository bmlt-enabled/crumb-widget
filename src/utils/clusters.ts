import { DivIcon, type Marker } from 'leaflet';
import { MarkerClusterGroup } from 'leaflet.markercluster';

// Street level: pins are far enough apart to pick out individually.
const UNCLUSTERED_ZOOM = 15;
const CLUSTER_RADIUS_PX = 50;

/**
 * Creates a cluster group whose badges count meetings rather than pins, since one
 * pin can stand for several meetings at the same venue.
 *
 * @param meetingCount - Number of meetings a marker stands for.
 * @param label - Accessible name for a cluster holding `count` meetings.
 */
export function createClusterGroup(meetingCount: (marker: Marker) => number, label: (count: number) => string): MarkerClusterGroup {
  const total = (markers: Marker[]) => markers.reduce((sum, marker) => sum + meetingCount(marker), 0);
  return new MarkerClusterGroup({
    maxClusterRadius: CLUSTER_RADIUS_PX,
    disableClusteringAtZoom: UNCLUSTERED_ZOOM,
    showCoverageOnHover: false,
    animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    clusterLabel: (cluster) => label(total(cluster.getAllChildMarkers())),
    iconCreateFunction: (cluster) => {
      const count = total(cluster.getAllChildMarkers());
      const size = count < 10 ? 36 : count < 100 ? 42 : 50;
      return new DivIcon({ html: String(count), className: 'bmlt-cluster', iconSize: [size, size] });
    }
  });
}
