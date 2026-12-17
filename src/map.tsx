import { useSignal, type Signal } from "@preact/signals";
import type { RefObject, TargetedKeyboardEvent, TargetedPointerEvent, TargetedWheelEvent } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import mapImageUrl from "./assets/map.webp";
import { GaugeRing } from "./gauge.tsx";
import { isMuted, KindShape } from "./icons.tsx";
import { isFlame, locations, locationsOfRegion, regions, shortName, type MapLocation } from "./locations.ts";
import { locationMentions, places, type Mention, type Place } from "./places.ts";
import { regionBorders } from "./regions.ts";
import { placeTypeLabels } from "./search.ts";
import {
  fogImage,
  foundIds,
  isDimmed,
  isShown,
  regionProgress,
  selectedLocation,
  selectedPlace,
  selectLocation,
  selectPlace,
  shownPlaces,
  stateOf,
  stepBy,
  stepLocations,
  type LocationState,
} from "./state.ts";
import {
  clampWidth,
  flyTo,
  frameSize,
  homeView,
  mapSize,
  markerScale,
  panBy,
  resizeFrame,
  setView,
  stopAnimation,
  toMapPoint,
  toMapX,
  toMapY,
  view,
  viewBox,
  zoomAt,
  zoomBy,
  type View,
} from "./viewport.ts";

// A hovered location, or a named place with its type in place of a state.
type Hover = {
  name: string;
  region: string;
  state: LocationState | null;
  detail: string;
  clientX: number;
  clientY: number;
};

type Point = {
  x: number;
  y: number;
};

type Gesture = { kind: "pan"; start: Point; startView: View } | { kind: "pinch"; startDistance: number; anchor: [number, number]; startView: View };

// Sharper map tiles from the wiki, an 8 × 8 grid named "<column>_<row>.webp" with row 0 at the top.
const tileUrls = import.meta.glob<string>("./assets/tiles/*.webp", { eager: true, query: "?url", import: "default" });
const tileCount = 8;
const tileSize = mapSize / tileCount;
// The single overview image is 4096 px wide. The tiles take over once the screen shows more detail than it has.
const overviewMetresPerPixel = mapSize / 4096;

const markerSize = 24;
const numberFormat = new Intl.NumberFormat("en");
const stateWords = {
  missing: "Missing",
  found: "Found",
  unknown: "Not checked",
} as const;

const distance = (first: Point, second: Point) => Math.hypot(first.x - second.x, first.y - second.y);
const midpoint = (first: Point, second: Point): Point => ({
  x: (first.x + second.x) / 2,
  y: (first.y + second.y) / 2,
});

function useMapGestures(svgRef: RefObject<SVGSVGElement | null>, onDragStart: () => void) {
  const moved = useRef(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const svg = svgRef.current!;
    const pointers = new Map<number, Point>();
    const controller = new AbortController();
    const { signal } = controller;
    let gesture: Gesture | null = null;

    const startGesture = () => {
      const [first, second] = pointers.values();
      if (first && second) {
        const center = midpoint(first, second);

        gesture = {
          kind: "pinch",
          startDistance: distance(first, second),
          anchor: toMapPoint(center.x, center.y, svg.getBoundingClientRect()),
          startView: view.peek(),
        };
      } else if (first) {
        gesture = {
          kind: "pan",
          start: first,
          startView: view.peek(),
        };
      } else {
        gesture = null;
      }
    };

    const endPointer = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) {
        return;
      }

      startGesture();

      if (!pointers.size) {
        setDragging(false);
      }
    };

    svg.addEventListener(
      "pointerdown",
      (event) => {
        stopAnimation();
        pointers.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });

        if (pointers.size === 1) {
          moved.current = false;
        }

        startGesture();
      },
      { signal },
    );

    window.addEventListener(
      "pointermove",
      (event) => {
        if (!pointers.has(event.pointerId)) {
          return;
        }

        pointers.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });

        const frame = svg.getBoundingClientRect();
        const [first, second] = pointers.values();

        if (gesture?.kind === "pan") {
          const deltaX = event.clientX - gesture.start.x;
          const deltaY = event.clientY - gesture.start.y;
          if (!moved.current && Math.abs(deltaX) + Math.abs(deltaY) < 5) {
            return;
          }

          moved.current = true;
          setDragging(true);
          onDragStart();

          const metresPerPixel = gesture.startView.width / frame.width;

          setView({
            centerX: gesture.startView.centerX - deltaX * metresPerPixel,
            centerY: gesture.startView.centerY - deltaY * metresPerPixel,
            width: gesture.startView.width,
          });
        } else if (gesture?.kind === "pinch" && first && second) {
          moved.current = true;

          const center = midpoint(first, second);
          const width = clampWidth((gesture.startView.width * gesture.startDistance) / distance(first, second));
          const metresPerPixel = width / frame.width;

          setView({
            centerX: gesture.anchor[0] - (center.x - frame.left - frame.width / 2) * metresPerPixel,
            centerY: gesture.anchor[1] - (center.y - frame.top - frame.height / 2) * metresPerPixel,
            width,
          });
        }
      },
      { signal },
    );

    window.addEventListener("pointerup", endPointer, { signal });
    window.addEventListener("pointercancel", endPointer, { signal });

    return () => controller.abort();
  }, []);

  return { moved, dragging };
}

function Tooltip({ hover, frameRef }: { hover: Signal<Hover | null>; frameRef: RefObject<HTMLElement | null> }) {
  const tooltipRef = useRef<HTMLDivElement>(null);
  const current = hover.value;

  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    if (!tooltip || !current) {
      return;
    }

    const frame = frameRef.current!.getBoundingClientRect();
    const x = current.clientX - frame.left;
    const y = current.clientY - frame.top;
    const flip = x > frame.width - tooltip.offsetWidth - 24;

    tooltip.style.left = `${flip ? x - tooltip.offsetWidth - 14 : x + 14}px`;
    tooltip.style.top = `${Math.max(8, y - tooltip.offsetHeight - 10)}px`;
  });

  if (!current) {
    return null;
  }

  const { state } = current;

  return (
    <div ref={tooltipRef} class="card pointer-events-none absolute z-2 grid gap-0.5 px-3 py-2 text-[15px] leading-5 font-bold whitespace-nowrap text-primary">
      <small class="eyebrow flex items-center gap-2">
        {state && state !== "unknown" && <span class={`mark mark-${state} size-1.5!`} />}
        {current.region}
        {current.detail && ` · ${current.detail}`}
      </small>
      {current.name}
    </div>
  );
}

// Sets the hover from a mouse pointer. Touch has no hover, so it shows the popover on tap instead.
const hoverFrom = (hover: Signal<Hover | null>, item: Omit<Hover, "clientX" | "clientY">, event: TargetedPointerEvent<SVGGElement>) => {
  if (event.pointerType === "mouse") {
    hover.value = { ...item, clientX: event.clientX, clientY: event.clientY };
  }
};

const locationHover = (location: MapLocation) => {
  const state = stateOf(location);
  return { name: shortName(location), region: location.region, state, detail: state === "unknown" ? "" : state };
};

const placeHover = (place: Place) => ({ name: place.name, region: place.region, state: null, detail: placeTypeLabels[place.type] });

// One SVG path for all borders, as [east, north] pairs turned into map coordinates.
const borderPath = regionBorders
  .map((points) => {
    const commands: string[] = [];
    for (let index = 0; index < points.length; index += 2) {
      commands.push(`${index === 0 ? "M" : "L"}${toMapX(points[index]!)} ${toMapY(points[index + 1]!)}`);
    }
    return commands.join("");
  })
  .join("");

function RegionBorders() {
  // non-scaling-stroke keeps the line width the same at every zoom level.
  return <path class="region-border" d={borderPath} vector-effect="non-scaling-stroke" />;
}

// Draws only the tiles in view, and only when zoomed in past the overview image's detail.
function DetailTiles() {
  const { centerX, centerY, width } = view.value;
  const frame = frameSize.value;
  if ((width / frame.width) * devicePixelRatio > overviewMetresPerPixel) {
    return null;
  }

  const height = (width * frame.height) / frame.width;
  const toTile = (coordinate: number) => Math.min(tileCount - 1, Math.max(0, Math.floor(coordinate / tileSize)));
  const tiles = [];

  for (let column = toTile(centerX - width / 2); column <= toTile(centerX + width / 2); column++) {
    for (let row = toTile(centerY - height / 2); row <= toTile(centerY + height / 2); row++) {
      const url = tileUrls[`./assets/tiles/${column}_${row}.webp`];
      if (url) {
        tiles.push(<image key={url} href={url} x={column * tileSize} y={row * tileSize} width={tileSize} height={tileSize} preserveAspectRatio="none" />);
      }
    }
  }

  return <g>{tiles}</g>;
}

// The player's own fog of war from the save: unexplored ground is dark, explored ground is clear.
function FogLayer() {
  const image = fogImage.value;
  if (!image) {
    return null;
  }

  return <image class="fog-layer" href={image} x={0} y={0} width={mapSize} height={mapSize} preserveAspectRatio="none" />;
}

function RegionLabels() {
  // Without a save there is no progress, so the labels show only the names.
  const progress = foundIds.value === null ? null : new Map(regionProgress.value.map((entry) => [entry.region, entry]));

  return (
    <g>
      {regions.map((region) => {
        const regionGauge = progress?.get(region);
        // The label sits in the middle of the region's flames. A region without flames puts it above its spire,
        // or above its obelisk when it has no spire either. Its roots can stand far apart, so they do not place it.
        const flames = locationsOfRegion(region).filter(isFlame);
        const regionLocations = [
          flames,
          ...(["spire", "obelisk"] as const).map((kind) => locationsOfRegion(region).filter((location) => location.kind === kind)),
        ].find((group) => group.length)!;
        const centerEast = regionLocations.reduce((sum, location) => sum + location.east, 0) / regionLocations.length;
        const centerNorth = regionLocations.reduce((sum, location) => sum + location.north, 0) / regionLocations.length;
        const labelY = flames.length ? 4 : -markerSize;
        // The ring sits below the label, or above it when the label sits on top of a marker.
        const gaugeY = flames.length ? labelY + 15 : labelY - 20;

        return (
          <g key={region} transform={`translate(${toMapX(centerEast)} ${toMapY(centerNorth)})`}>
            <g transform={markerScale}>
              <text class="region-label" text-anchor="middle" y={labelY}>
                {region}
              </text>
              {regionGauge && (
                <g transform={`translate(0 ${gaugeY})`}>
                  <GaugeRing class="region-gauge" found={regionGauge.found} total={regionGauge.total} radius={8.5} />
                </g>
              )}
            </g>
          </g>
        );
      })}
    </g>
  );
}

function Markers({ hover, moved }: { hover: Signal<Hover | null>; moved: RefObject<boolean> }) {
  const selected = selectedLocation.value;
  // Dimmed markers draw below the search results, missing markers above the other markers, and the selected marker above all.
  const rest = locations.filter((location) => location !== selected && !isDimmed(location));
  const ordered = [
    ...locations.filter((location) => location !== selected && isDimmed(location)),
    ...rest.filter((location) => stateOf(location) !== "missing"),
    ...rest.filter((location) => stateOf(location) === "missing"),
    ...(selected ? [selected] : []),
  ];

  const updateHover = (location: MapLocation, event: TargetedPointerEvent<SVGGElement>) => hoverFrom(hover, locationHover(location), event);

  return (
    <g>
      {ordered.map((location) => {
        const state = stateOf(location);
        const dimmed = location !== selected && isDimmed(location);
        const classes = [
          "marker",
          state,
          location === selected && "selected",
          dimmed && "dimmed-marker",
          !isShown(location) && !dimmed && location !== selected && "hidden-marker",
        ];

        return (
          <g
            key={location.knowledgeId}
            class={classes.filter(Boolean).join(" ")}
            transform={`translate(${toMapX(location.east)} ${toMapY(location.north)})`}
            onClick={() => {
              if (!moved.current) {
                selectLocation(location, false);
              }
            }}
            onPointerEnter={(event) => updateHover(location, event)}
            onPointerMove={(event) => updateHover(location, event)}
            onPointerLeave={() => (hover.value = null)}
          >
            <g transform={markerScale}>
              <circle class="ring" r={markerSize / 2 + 3} />
              {/* The state class sits on the shape itself: Chromium does not always restyle it when only the marker's class changes. */}
              <KindShape
                class={`shape shape-${isMuted(location.kind, state) ? "muted" : state}`}
                kind={location.kind}
                size={markerSize}
                muted={isMuted(location.kind, state)}
              />
            </g>
          </g>
        );
      })}
    </g>
  );
}

// Below this width, in metres across, the other named places show around the search results as faint landmarks.
// Further out there are too many of them, and they would bury the results.
const landmarkWidth = 3000;

// The places that match the search, and the selected place, as labelled pins. Drawn above the location markers, because the player asked for them.
// Zoomed in, the other places show smaller and faint, so the player sees what lies around a result.
function PlaceMarkers({ hover, moved }: { hover: Signal<Hover | null>; moved: RefObject<boolean> }) {
  const selected = selectedPlace.value;
  const results = new Set(shownPlaces.value);
  if (selected) {
    results.add(selected);
  }
  const landmarks = results.size && view.value.width <= landmarkWidth ? places.filter((place) => !results.has(place)) : [];
  // The selected place draws last, above all.
  const ordered = [...landmarks, ...[...results].filter((place) => place !== selected), ...(selected ? [selected] : [])];

  return (
    <g>
      {ordered.map((place) => (
        <g
          key={`${place.name} ${place.east} ${place.north}`}
          class={`place-marker place-${place.type} ${place === selected ? "selected" : ""} ${results.has(place) ? "" : "place-landmark"}`}
          transform={`translate(${toMapX(place.east)} ${toMapY(place.north)})`}
          onClick={() => {
            if (!moved.current) {
              selectPlace(place, false);
            }
          }}
          onPointerEnter={(event) => hoverFrom(hover, placeHover(place), event)}
          onPointerMove={(event) => hoverFrom(hover, placeHover(place), event)}
          onPointerLeave={() => (hover.value = null)}
        >
          <g transform={markerScale}>
            {/* A pin whose tip stands on the place. */}
            <path class="pin" d="M0 0C-2.5-5.5-9-10.5-9-17a9 9 0 0 1 18 0c0 6.5-6.5 11.5-9 17z" />
            <circle class="pin-dot" cy={-17} r={3.5} />
            <text class="place-label" x={results.has(place) ? 12 : 9} y={results.has(place) ? -13 : -9}>
              {place.name}
            </text>
          </g>
        </g>
      ))}
    </g>
  );
}

// The quest steps and lore entries that point to a location or place, as the journal names them.
function Mentions({ mentions }: { mentions?: readonly Mention[] }) {
  if (!mentions?.length) {
    return null;
  }

  return (
    <ul class="grid max-h-36 gap-1.5 overflow-y-auto border-t border-line pt-3 text-sm leading-5">
      {mentions.map(({ kind, title, entry }) => (
        <li key={`${kind} ${title} ${entry}`} class="grid">
          <span class="eyebrow">{kind === "quest" ? "Quest" : "Lore"}</span>
          <span>
            <span class="text-primary">{title}</span>
            {entry && <span class="text-muted"> · {entry}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PlacePopover() {
  const selected = selectedPlace.value;
  if (!selected) {
    return null;
  }

  return (
    <section
      aria-label={`${selected.name}, ${selected.region}`}
      class="card card-accent menu-in absolute bottom-3 left-3 z-3 grid w-[min(340px,calc(100%-24px))] gap-3 p-4"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="eyebrow">{selected.region}</span>
        <button class="btn btn-quiet btn-icon -my-1.5 -mr-2" aria-label="Close" onClick={() => selectLocation(null, false)}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <h2 class="display text-[22px] leading-7">{selected.name}</h2>
        <span class="state-tag">{placeTypeLabels[selected.type]}</span>
      </div>
      <p class="text-sm leading-5 text-muted tabular-nums">
        E {numberFormat.format(selected.east)} · N {numberFormat.format(selected.north)} · Alt {numberFormat.format(selected.altitude)} m
      </p>
      <Mentions mentions={selected.mentions} />
    </section>
  );
}

function Popover() {
  const selected = selectedLocation.value;
  if (!selected) {
    return null;
  }

  const state = stateOf(selected);
  const steps = stepLocations.value;
  const position = steps.indexOf(selected);
  const isAlone = steps.length < 2 && position >= 0;

  return (
    <section
      aria-label={`${shortName(selected)}, ${selected.region}`}
      class="card card-accent menu-in absolute bottom-3 left-3 z-3 grid w-[min(340px,calc(100%-24px))] gap-3 p-4"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="eyebrow">{selected.region}</span>
        <button class="btn btn-quiet btn-icon -my-1.5 -mr-2" aria-label="Close" onClick={() => selectLocation(null, false)}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <h2 class="display text-[22px] leading-7">{shortName(selected)}</h2>
        <span class="state-tag">
          <span class={`mark ${state === "unknown" ? "" : `mark-${state}`}`} />
          {stateWords[state]}
        </span>
      </div>
      {selected.place && <p class="-mt-1.5 text-sm leading-5">{selected.place}</p>}
      <p class="text-sm leading-5 text-muted tabular-nums">
        E {numberFormat.format(selected.east)} · N {numberFormat.format(selected.north)} · Alt {numberFormat.format(selected.altitude)} m
      </p>
      <Mentions mentions={locationMentions[selected.knowledgeId]} />
      <div class="flex items-center justify-between gap-2 border-t border-line pt-3">
        <button class="btn btn-outline" disabled={isAlone} onClick={() => stepBy(-1)}>
          Previous
        </button>
        <span class="eyebrow tabular-nums">
          {position >= 0 && (
            <>
              <span aria-hidden="true">
                {position + 1} / {steps.length}
              </span>
              <span class="sr-only">
                {position + 1} of {steps.length}
              </span>
            </>
          )}
        </span>
        <button class="btn btn-primary" disabled={isAlone} onClick={() => stepBy(1)}>
          Next{foundIds.value ? " missing" : ""}
        </button>
      </div>
    </section>
  );
}

export function MapView() {
  const frameRef = useRef<HTMLElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const hover = useSignal<Hover | null>(null);
  const { moved, dragging } = useMapGestures(svgRef, () => (hover.value = null));

  useEffect(() => {
    const frame = frameRef.current!;
    const observer = new ResizeObserver(() => {
      const { width, height } = frame.getBoundingClientRect();
      if (width && height) {
        resizeFrame(width, height);
      }
    });

    observer.observe(frame);

    return () => observer.disconnect();
  }, []);

  const handleWheel = (event: TargetedWheelEvent<SVGSVGElement>) => {
    event.preventDefault();
    zoomAt(Math.exp(event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), ...toMapPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect()));
  };

  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLElement>) => {
    const panDistance = view.peek().width * 0.15;
    const actions: Record<string, () => void> = {
      "+": () => zoomBy(0.7),
      "=": () => zoomBy(0.7),
      "-": () => zoomBy(1 / 0.7),
      _: () => zoomBy(1 / 0.7),
      "0": () => flyTo(homeView()),
      ArrowLeft: () => panBy(-panDistance, 0),
      ArrowRight: () => panBy(panDistance, 0),
      ArrowUp: () => panBy(0, -panDistance),
      ArrowDown: () => panBy(0, panDistance),
      Escape: () => selectLocation(null, false),
    };

    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  };

  return (
    <section
      ref={frameRef}
      tabIndex={0}
      aria-label="Map. Drag or use the arrow keys to move it, plus and minus to zoom, and 0 to show all locations."
      class="relative h-full overflow-hidden bg-frame focus-visible:shadow-[inset_0_0_0_2px_var(--ember)]"
      onKeyDown={handleKeyDown}
    >
      <svg
        ref={svgRef}
        role="img"
        aria-label="Flame shrines, sanctums, Ancient Spires, obelisks, Shroud Roots, Elixir Wells and building blocks on the Embervale map"
        viewBox={viewBox}
        class={`absolute inset-0 block h-full w-full touch-none select-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        onWheel={handleWheel}
        onClick={(event) => {
          if (!moved.current && !(event.target as Element).closest(".marker, .place-marker")) {
            selectLocation(null, false);
          }
        }}
      >
        <image href={mapImageUrl} x={0} y={0} width={mapSize} height={mapSize} preserveAspectRatio="none" />
        <DetailTiles />
        <FogLayer />
        <RegionBorders />
        <RegionLabels />
        <Markers hover={hover} moved={moved} />
        <PlaceMarkers hover={hover} moved={moved} />
      </svg>
      <div class="tool-stack absolute top-3 right-3" role="group" aria-label="Zoom">
        <button aria-label="Zoom in" onClick={() => zoomBy(0.6)}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
        <button aria-label="Zoom out" onClick={() => zoomBy(1 / 0.6)}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
            <path d="M3 8h10" />
          </svg>
        </button>
        <button aria-label="Show all locations" onClick={() => flyTo(homeView())}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
          </svg>
        </button>
      </div>
      <Tooltip hover={hover} frameRef={frameRef} />
      <Popover />
      <PlacePopover />
      <div class="eyebrow absolute right-3 bottom-2.5 text-(--marker-label)! [text-shadow:0_1px_2px_var(--marker-edge)]">
        Map{" "}
        <a class="underline" href="https://enshrouded.wiki.gg/" target="_blank" rel="noopener">
          Enshrouded Wiki
        </a>
        {" · Based on "}
        <a class="underline" href="https://github.com/quantumsheep/enshrouded-flames-finder" target="_blank" rel="noopener">
          enshrouded-flames-finder
        </a>
      </div>
    </section>
  );
}
