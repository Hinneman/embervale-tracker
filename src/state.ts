import { batch, computed, signal } from "@preact/signals";

import { fogImage as drawFogImage, exploredIds as findExploredIds } from "./fog.ts";
import {
  achievementKinds,
  achievementLocations,
  achievementOf,
  blockLocations,
  flameLocations,
  foundIdsIn,
  locations,
  obeliskLocations,
  orderedLocations,
  regions,
  rootLocations,
  shortName,
  spireLocations,
  wellLocations,
  type AchievementKind,
  type LocationKind,
  type MapLocation,
} from "./locations.ts";
import { places, type Place } from "./places.ts";
import { readFog, readKnowledge } from "./save.ts";
import { matchesQuery } from "./search.ts";
import { flyTo, toMapX, toMapY, view } from "./viewport.ts";

export type LocationState = "unknown" | "found" | "missing";
export type ListMode = "missing" | "all";

// The loaded save stays in the browser, so it is there again on the next visit.
const storageKeys = {
  found: "found",
  explored: "explored",
  fogImage: "fogImage",
  regionPanelMinimized: "regionPanelMinimized",
};

function readStored(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    // Private windows and blocked storage throw here. The page then starts with no save.
    return null;
  }
}

function writeStored(key: string, value: unknown) {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Blocked or full storage only stops the save from loading again on the next visit.
  }
}

const readStoredIds = (key: string) => {
  const ids = readStored(key);
  return Array.isArray(ids) ? new Set(ids.filter((id) => typeof id === "number")) : null;
};

const readStoredImage = () => {
  const image = readStored(storageKeys.fogImage);
  return typeof image === "string" && image.startsWith("data:image/png;") ? image : null;
};

export const foundIds = signal<ReadonlySet<number> | null>(readStoredIds(storageKeys.found));
// The locations on explored ground, or null when the save holds no fog and everything counts as explored.
export const exploredIds = signal<ReadonlySet<number> | null>(readStoredIds(storageKeys.explored));
// The fog drawn as a PNG data URL, laid over the map. Null without fog.
export const fogImage = signal<string | null>(readStoredImage());
export const selectedLocation = signal<MapLocation | null>(null);
// A named place picked from the search. Only one of a location and a place is selected at a time.
export const selectedPlace = signal<Place | null>(null);
export const errorMessage = signal("");
// Read out by screen readers through a polite live region: the selected location and the result of loading a save.
export const announcement = signal("");
// The path of a save the desktop app found on its own. A save the player picks or drops has none.
export const detectedSavePath = signal<string | null>(null);
export const listMode = signal<ListMode>("all");
// The region panel on the map, folded down to its heading. Remembered for the next visit.
export const regionPanelMinimized = signal(readStored(storageKeys.regionPanelMinimized) === true);

export function setRegionPanelMinimized(minimized: boolean) {
  regionPanelMinimized.value = minimized;
  writeStored(storageKeys.regionPanelMinimized, minimized || null);
}
export const visibleKinds = signal<Record<LocationKind, boolean>>({
  shrine: true,
  sanctum: true,
  spire: true,
  obelisk: true,
  root: true,
  well: true,
  block: true,
});

export function stateOf(location: MapLocation): LocationState {
  const ids = foundIds.value;
  if (!ids) {
    return "unknown";
  }

  return (location.foundWith ?? [location.knowledgeId]).every((id) => ids.has(id)) ? "found" : "missing";
}

// On by default, so a region never looks complete while one of its flames is still under fog.
// Turned off, missing flames, obelisks, roots and wells on unexplored ground stay hidden, like in the game's fog.
export const showUnexplored = signal(true);

const isExplored = (location: MapLocation) => exploredIds.value === null || exploredIds.value.has(location.knowledgeId);

// Spires always show, so the player knows where to head, and so does everything already found.
const isRevealed = (location: MapLocation) => showUnexplored.value || location.kind === "spire" || stateOf(location) === "found" || isExplored(location);

// The missing flames, obelisks, roots and wells on unexplored ground, which stay hidden while showUnexplored is off.
export const unexploredCount = computed(
  () => locations.filter((location) => location.kind !== "spire" && stateOf(location) === "missing" && !isExplored(location)).length,
);

// Text the player typed to find locations by name, kind, region or place.
export const searchQuery = signal("");

export const isSearching = computed(() => searchQuery.value.trim() !== "");

// What the type toggles, the list mode and the fog show.
const passesFilters = (location: MapLocation) =>
  visibleKinds.value[location.kind] && (listMode.value === "all" || stateOf(location) !== "found") && isRevealed(location);

// A search looks through every location, whatever the type toggles and the list mode show, but leaves hidden what the fog hides.
export const isShown = (location: MapLocation) =>
  isSearching.value ? matchesQuery(location, searchQuery.value) && isRevealed(location) : passesFilters(location);

// During a search, the markers the filters show but the search does not match stay on the map, dimmed, as landmarks around the results.
export const isDimmed = (location: MapLocation) => isSearching.value && !isShown(location) && passesFilters(location);

export const shownLocations = computed(() => orderedLocations.filter(isShown));

// The named places only show as search results. The save does not say which of them the player has been to, so the fog does not hide them.
export const shownPlaces = computed(() => (isSearching.value ? places.filter((place) => matchesQuery(place, searchQuery.value)) : []));

export const stepLocations = computed(() => shownLocations.value.filter((location) => stateOf(location) !== "found"));

export const foundFlameCount = computed(() => flameLocations.filter((location) => stateOf(location) === "found").length);

export const foundSpireCount = computed(() => spireLocations.filter((location) => stateOf(location) === "found").length);

export const foundObeliskCount = computed(() => obeliskLocations.filter((location) => stateOf(location) === "found").length);

export const foundRootCount = computed(() => rootLocations.filter((location) => stateOf(location) === "found").length);

export const foundWellCount = computed(() => wellLocations.filter((location) => stateOf(location) === "found").length);

export const foundBlockCount = computed(() => blockLocations.filter((location) => stateOf(location) === "found").length);

export type AchievementProgress = {
  kind: AchievementKind;
  found: number;
  total: number;
};

export type RegionProgress = {
  region: string;
  found: number;
  total: number;
  // The region's achievements in a fixed order: flames, obelisks, roots. A region lists only those it has.
  achievements: AchievementProgress[];
};

// The regions with achievements. Low Meadows has only a spire, so it has no progress to show.
export const achievementRegions = regions.filter((region) => achievementLocations.some((location) => location.region === region));

const countFound = (group: readonly MapLocation[]) => group.filter((location) => stateOf(location) === "found").length;

// How much of each region's achievements is done: every flame, obelisk and root they count. Spires count toward none.
// Locations under fog count too, so a region never looks complete while one is still hidden.
export const regionProgress = computed<RegionProgress[]>(() =>
  achievementRegions.map((region) => {
    const counted = achievementLocations.filter((location) => location.region === region);
    const achievements = achievementKinds.flatMap((kind) => {
      const group = counted.filter((location) => achievementOf(location) === kind);
      return group.length ? [{ kind, found: countFound(group), total: group.length }] : [];
    });

    return {
      region,
      found: countFound(counted),
      total: counted.length,
      achievements,
    };
  }),
);

export const completeRegionCount = computed(() => regionProgress.value.filter(({ found, total }) => found === total).length);

const stateWords: Record<LocationState, string> = {
  missing: "missing",
  found: "found",
  unknown: "not checked",
};

// How close the map zooms in on a picked location or place, in metres across.
const closeUpWidth = 2200;

export function selectPlace(place: Place, fly: boolean) {
  batch(() => {
    selectedLocation.value = null;
    selectedPlace.value = place;
  });
  announcement.value = `${place.name}, ${place.region}`;

  if (fly) {
    flyTo({
      centerX: toMapX(place.east),
      centerY: toMapY(place.north),
      width: Math.min(view.peek().width, closeUpWidth),
    });
  }
}

// Selecting nothing also closes a selected place.
export function selectLocation(location: MapLocation | null, fly: boolean) {
  batch(() => {
    selectedPlace.value = null;
    selectedLocation.value = location;
  });

  if (location) {
    announcement.value = `${shortName(location)}, ${location.region}, ${stateWords[stateOf(location)]}`;
  }

  if (fly && location) {
    flyTo({
      centerX: toMapX(location.east),
      centerY: toMapY(location.north),
      width: Math.min(view.peek().width, closeUpWidth),
    });
  }
}

export function stepBy(direction: 1 | -1) {
  const steps = stepLocations.value;
  if (!steps.length) {
    return;
  }

  const selected = selectedLocation.value;
  const position = selected ? steps.indexOf(selected) : -1;
  const nextIndex = position < 0 ? (direction > 0 ? 0 : steps.length - 1) : (position + direction + steps.length) % steps.length;

  selectLocation(steps[nextIndex]!, true);
}

export async function loadSave(file: File) {
  detectedSavePath.value = null;
  await loadSaveBytes(async () => new Uint8Array(await file.arrayBuffer()));
}

// The last load's counts, so a reload the player did not start is announced only when something changed.
let loadedSummary = "";

// Takes a reader, so a save that cannot be read shows its error the same way as a damaged save.
// A quiet load is a reload after the game saved: it is announced only when the counts changed.
export async function loadSaveBytes(read: () => Promise<Uint8Array>, quiet = false) {
  errorMessage.value = "";

  try {
    const save = await read();
    const ids = foundIdsIn(readKnowledge(save));
    const fog = readFog(save);
    const explored = fog ? findExploredIds(fog, locations) : null;
    const image = fog ? drawFogImage(fog) : null;

    batch(() => {
      foundIds.value = ids;
      exploredIds.value = explored;
      fogImage.value = image;
      selectedLocation.value = null;
      selectedPlace.value = null;
    });

    const summary =
      `${foundFlameCount.peek()} of ${flameLocations.length} flames lit, ${foundSpireCount.peek()} of ${spireLocations.length} spires active, ` +
      `${foundObeliskCount.peek()} of ${obeliskLocations.length} obelisks read, ${foundRootCount.peek()} of ${rootLocations.length} Shroud Roots destroyed, ` +
      `${foundWellCount.peek()} of ${wellLocations.length} Elixir Wells cleared, ${foundBlockCount.peek()} of ${blockLocations.length} building blocks found`;
    if (!quiet || summary !== loadedSummary) {
      announcement.value = `Save loaded: ${summary}.`;
    }
    loadedSummary = summary;

    writeStored(storageKeys.found, [...ids]);
    writeStored(storageKeys.explored, explored && [...explored]);
    writeStored(storageKeys.fogImage, image);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  }
}

export function pickSaveFile() {
  const input = document.createElement("input");

  input.type = "file";
  input.accept = ".ksd";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) {
      void loadSave(file);
    }
  });
  input.click();
}
