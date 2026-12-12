import obeliskMarkerUrl from "./assets/ancient-obelisk-marker.png";
import obeliskMutedMarkerUrl from "./assets/ancient-obelisk-muted-marker.png";
import obeliskMutedIconUrl from "./assets/ancient-obelisk-muted.png";
import obeliskIconUrl from "./assets/ancient-obelisk.png";
import spireMarkerUrl from "./assets/ancient-spire-marker.png";
import spireIconUrl from "./assets/ancient-spire.png";
import blockMarkerUrl from "./assets/building-block-marker.png";
import blockMutedMarkerUrl from "./assets/building-block-muted-marker.png";
import blockMutedIconUrl from "./assets/building-block-muted.png";
import blockIconUrl from "./assets/building-block.png";
import wellMarkerUrl from "./assets/elixir-well-marker.png";
import wellMutedMarkerUrl from "./assets/elixir-well-muted-marker.png";
import wellMutedIconUrl from "./assets/elixir-well-muted.png";
import wellIconUrl from "./assets/elixir-well.png";
import flameMarkerUrl from "./assets/flame-shrine-marker.png";
import flameMutedMarkerUrl from "./assets/flame-shrine-muted-marker.png";
import flameMutedIconUrl from "./assets/flame-shrine-muted.png";
import flameIconUrl from "./assets/flame-shrine.png";
import rootMarkerUrl from "./assets/shroud-root-marker.png";
import rootMutedMarkerUrl from "./assets/shroud-root-muted-marker.png";
import rootMutedIconUrl from "./assets/shroud-root-muted.png";
import rootIconUrl from "./assets/shroud-root.png";
import type { LocationKind } from "./locations.ts";

// The game's map marker icons. A lit flame, a read obelisk, a destroyed root and a cleared well use the game's grey variant. A spire always keeps its colour,
// because it is a landmark that shows where the flames are, not something to find.
// The game marks no building blocks on its map, so their cube icon is our own, drawn in the same two variants.
const icons: Record<LocationKind, { normal: string; muted: string }> = {
  shrine: { normal: flameIconUrl, muted: flameMutedIconUrl },
  sanctum: { normal: flameIconUrl, muted: flameMutedIconUrl },
  spire: { normal: spireIconUrl, muted: spireIconUrl },
  obelisk: { normal: obeliskIconUrl, muted: obeliskMutedIconUrl },
  root: { normal: rootIconUrl, muted: rootMutedIconUrl },
  well: { normal: wellIconUrl, muted: wellMutedIconUrl },
  block: { normal: blockIconUrl, muted: blockMutedIconUrl },
};

// The same icons with their drop shadow baked in, for the map. An SVG filter shadow on each marker
// made the map take seconds to draw in browsers without graphics acceleration.
const markers: Record<LocationKind, { normal: string; muted: string }> = {
  shrine: { normal: flameMarkerUrl, muted: flameMutedMarkerUrl },
  sanctum: { normal: flameMarkerUrl, muted: flameMutedMarkerUrl },
  spire: { normal: spireMarkerUrl, muted: spireMarkerUrl },
  obelisk: { normal: obeliskMarkerUrl, muted: obeliskMutedMarkerUrl },
  root: { normal: rootMarkerUrl, muted: rootMutedMarkerUrl },
  well: { normal: wellMarkerUrl, muted: wellMutedMarkerUrl },
  block: { normal: blockMarkerUrl, muted: blockMutedMarkerUrl },
};

const iconUrl = (kind: LocationKind, muted: boolean) => icons[kind][muted ? "muted" : "normal"];

const markerUrl = (kind: LocationKind, muted: boolean) => markers[kind][muted ? "muted" : "normal"];

// The marker PNGs are 24 units of icon plus 3 units of shadow margin on each side.
const markerExtent = (24 + 2 * 3) / 24;

// Whether a location's icon is shown greyed out.
export const isMuted = (kind: LocationKind, state: string) => kind !== "spire" && state === "found";

// The marker icon of a location kind with its shadow, centred on (0, 0), for use inside an SVG.
export function KindShape({ kind, size, muted = false, class: className }: { kind: LocationKind; size: number; muted?: boolean; class?: string }) {
  const extent = size * markerExtent;
  return <image class={className} href={markerUrl(kind, muted)} x={-extent / 2} y={-extent / 2} width={extent} height={extent} />;
}

// The same icon as a small inline image, for lists.
export function KindIcon({ kind, muted = false, class: className }: { kind: LocationKind; muted?: boolean; class?: string }) {
  return <img class={className} src={iconUrl(kind, muted)} alt="" />;
}
