// Generates src/places.ts: every named place on the game's map, with the quests and lore entries that point to it.
//
// The resources come from kfc-parser (https://github.com/Brabb3l/kfc-parser): `kfc-parser unpack -g <game folder> -o <output folder>`.
// The English text is not unpacked, so this script reads it from the game's .dat files through the content index of enshrouded.kfc.
//
// Usage: bun scripts/generate-places.ts <game folder> <unpacked folder>
import { closeSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { locations, regions } from "../src/locations.ts";

const [, , gameArgument, unpackedArgument] = process.argv;
if (!gameArgument || !unpackedArgument) {
  throw new Error("Usage: bun scripts/generate-places.ts <game folder> <unpacked folder>");
}
const gameDir: string = gameArgument;
const unpackedDir: string = unpackedArgument;

// The main world. Its scene, biome map and entity chunks share this GUID.
const worldGuid = "509feadb-4c60-425f-9c7c-deeefd9b6920";

// Reads the unpacked resources of a type one file at a time: the entity chunks alone are hundreds of megabytes.
function* readResources(type: string, prefix = "") {
  for (const name of readdirSync(join(unpackedDir, type))) {
    if (name.startsWith(prefix)) {
      yield JSON.parse(readFileSync(join(unpackedDir, type, name), "utf8"));
    }
  }
}
const readResource = (type: string, prefix = "") => readResources(type, prefix).next().value;

// The game's 32-bit id of a GUID: FNV-1a over its 16 bytes, the first three groups little-endian.
function guidHash(guid: string): number {
  const hex = guid.replaceAll("-", "");
  const raw = Array.from({ length: 16 }, (_, index) => parseInt(hex.slice(index * 2, index * 2 + 2), 16));
  const bytes = [raw[3]!, raw[2]!, raw[1]!, raw[0]!, raw[5]!, raw[4]!, raw[7]!, raw[6]!, ...raw.slice(8)];
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return hash;
}

// Reads `length` bytes at `position` of a file without loading the whole file.
function readAt(path: string, position: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  const file = openSync(path, "r");
  try {
    readSync(file, buffer, 0, length, position);
  } finally {
    closeSync(file);
  }
  return buffer;
}

// The English text, by loca id. The LocaTagCollectionResource names the text by its content hash. The header of
// enshrouded.kfc locates every content: a KFCLocation is a u32 offset relative to its own position and a u32 count.
// Content keys are { size, hash0, hash1, hash2 } and content values { offset u32, flags u16, container u16, padding 8 }.
function readEnglish(): Map<number, string> {
  const collection = readResource("LocaTagCollectionResource");
  const { hash } = collection.languages.find((language: { language: string }) => language.language === "En_Us").data;

  const kfc = readFileSync(join(gameDir, "enshrouded.kfc"));
  const location = (fieldOffset: number) => ({ offset: fieldOffset + kfc.readUInt32LE(fieldOffset), count: kfc.readUInt32LE(fieldOffset + 4) });
  // magic, size, unknown, padding, then version, containers, two unused, resource locations, resource indices, content buckets, keys, values.
  const keys = location(16 + 7 * 8);
  const values = location(16 + 8 * 8);

  let index = -1;
  for (let entry = 0; entry < keys.count; entry++) {
    const at = keys.offset + entry * 16;
    if (
      kfc.readUInt32LE(at) === hash.size &&
      kfc.readUInt32LE(at + 4) === hash.hash0 &&
      kfc.readUInt32LE(at + 8) === hash.hash1 &&
      kfc.readUInt32LE(at + 12) === hash.hash2
    ) {
      index = entry;
      break;
    }
  }
  if (index < 0) {
    throw new Error("The English text is not in the content index of enshrouded.kfc.");
  }

  const value = values.offset + index * 16;
  const container = kfc.readUInt16LE(value + 6);
  const data = readAt(join(gameDir, `enshrouded_${String(container).padStart(3, "0")}.dat`), kfc.readUInt32LE(value), hash.size);

  // LocaTagCollectionResourceData: tags { relative offset u32, count u32 }, each tag 24 bytes: id u32,
  // text { relative offset u32, length u32 }, arguments { relative offset u32, count u32 }, generic arguments u32.
  const tags = data.readUInt32LE(0);
  const count = data.readUInt32LE(4);
  const decoder = new TextDecoder();
  const english = new Map<number, string>();
  for (let tag = 0; tag < count; tag++) {
    const field = tags + tag * 24 + 4;
    const start = field + data.readUInt32LE(field);
    english.set(data.readUInt32LE(field - 4), decoder.decode(data.subarray(start, start + data.readUInt32LE(field + 4))));
  }
  return english;
}

const english = readEnglish();
// The text marks names with tags such as <location>Westcott</location>, and some has stray spaces.
const plain = (text: string) =>
  text
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
const text = (id: number) => (english.has(id) ? plain(english.get(id)!) : undefined);

// Map marker types: places, dungeons and flame-related markers. Search hints of quests and lore have no category.
const markerTypes = new Map<number, { sortingCategory: string }>(
  readResource("MapMarkerRegistryResource").mapMarkers.values.map((value: { markerId: { value: number } }) => [value.markerId.value, value]),
);

type Marker = { template: string; name: string; category: string; markerId: number; east: number; north: number; altitude: number };

// The templates that carry a map marker, by GUID.
const markerTemplates = new Map<string, Omit<Marker, "east" | "north" | "altitude">>();
for (const template of readResources("TemplateResource")) {
  const marker = template.components.find((component: { $type: string }) => component.$type === "keen::ecs::MapMarker")?.$value;
  // Markers inside the big dungeons sit in their own space, away from the map.
  if (!marker?.markerId || marker.isInBigDungeon) {
    continue;
  }

  const locaTag = template.components.find((component: { $type: string }) => component.$type === "keen::ecs::LocaTagComponent")?.$value.locaTag;
  const name = (locaTag && text(guidHash(locaTag))) ?? text(guidHash(marker.markerId));
  if (name) {
    markerTemplates.set(template.$guid, {
      template: template.name,
      name,
      category: (marker.markerType && markerTypes.get(guidHash(marker.markerType))?.sortingCategory) ?? "None",
      markerId: guidHash(marker.markerId),
    });
  }
}

// Every placed marker of the world. A chunk entity's position is metres plus a fraction in 1/65536.
const markers: Marker[] = [];
for (const chunk of readResources("SceneEntityChunkResource", worldGuid)) {
  for (const entity of chunk.entities) {
    const template = markerTemplates.get(chunk.templates[entity.templateIndex]);
    if (template) {
      const { positionX0, positionX1, positionY0, positionY1, positionZ0, positionZ1 } = entity.transform;
      markers.push({
        ...template,
        east: Math.round(positionX1 + positionX0 / 65536),
        north: Math.round(positionZ1 + positionZ0 / 65536),
        altitude: Math.round(positionY1 + positionY0 / 65536),
      });
    }
  }
}

// The quest steps and lore entries of the journal that show a marker on the map, by marker id.
type Mention = { kind: "quest" | "lore"; title: string; entry: string };
const mentions = new Map<number, Mention[]>();
const journal = readResource("JournalRegistryResource");
for (const [kind, group] of [
  ["quest", journal.quests],
  ["lore", journal.collections],
] as const) {
  for (const book of group) {
    for (const entry of book.entries) {
      const title = text(book.name.value);
      const marker = entry.mapMarkerReference.value;
      if (!marker || !title) {
        continue;
      }
      const list = mentions.get(marker) ?? [];
      const mention = { kind, title, entry: text(entry.name.value) ?? "" };
      if (!list.some((other) => other.title === mention.title && other.entry === mention.entry)) {
        list.push(mention);
      }
      mentions.set(marker, list);
    }
  }
}

// The region of a position, from the biome map. Low Meadows has no biome of its own: it lies in the Springlands' grassland.
const biomeRegions: Record<string, string> = {
  Grassland: "Springlands",
  Deepforest: "Revelwood",
  TallTrees: "Blackmire",
  Steppes: "Nomad Highlands",
  Desert: "Kindlewastes",
  ColdHeights: "Albaneve Summits",
  Wetland: "Veilwater Basin",
  AncientLand: "Cinder's Cradle",
};
const biomeMap = readResource("BiomeMapResource", worldGuid);
const regionAt = (east: number, north: number) => {
  const column = Math.floor((east - biomeMap.worldOrigin.x) / biomeMap.mapScale);
  const row = Math.floor((north - biomeMap.worldOrigin.y) / biomeMap.mapScale);
  const region = biomeRegions[biomeMap.biomeMap[row * biomeMap.worldSize.x + column]];
  if (!region || !regions.includes(region)) {
    throw new Error(`No region at ${east}, ${north}`);
  }
  return region;
};

// The markers of what the tracker already lists: flames, obelisks, roots, wells and the spires, whose labels are the region names.
const isTracked = (marker: Marker) =>
  /^(Flame Shrine|Flame Sanctum|Flame Shrine of Manathor|Ancient Obelisk|Shroud Root|Elixir Well)$/.test(marker.name) ||
  regions.includes(marker.name) ||
  marker.name.startsWith("Ancient Spire") ||
  /_Tower_/.test(marker.template);

type Place = {
  name: string;
  type: "place" | "dungeon" | "hint";
  region: string;
  east: number;
  north: number;
  altitude: number;
  mentions?: Mention[];
};

const places: Place[] = [];
// The mentions of tracked locations, by knowledge id: a tracked marker passes them on to the tracked location at its place.
const locationMentions = new Map<number, Mention[]>();
const sameMention = (first: Mention, second: Mention) => first.title === second.title && first.entry === second.entry;
const addMentions = (list: Mention[], more: Mention[]) => [...list, ...more.filter((mention) => !list.some((other) => sameMention(other, mention)))];

for (const marker of markers) {
  const markerMentions = mentions.get(marker.markerId) ?? [];

  if (isTracked(marker)) {
    const nearest = locations
      .map((location) => ({ location, distance: Math.hypot(location.east - marker.east, location.north - marker.north) }))
      .sort((first, second) => first.distance - second.distance)[0];
    if (markerMentions.length && nearest && nearest.distance < 50) {
      locationMentions.set(nearest.location.knowledgeId, addMentions(locationMentions.get(nearest.location.knowledgeId) ?? [], markerMentions));
    }
    continue;
  }

  // Search hints are quest and lore markers, mostly an area to search. Their templates say so.
  const type = /hint|searchArea|search_|noUI/i.test(marker.template) ? "hint" : marker.category === "Dungeons" ? "dungeon" : "place";

  // The same place can be placed twice a few metres apart, as entrances or markers of different quests: they become one.
  const twin = places.find((place) => place.name === marker.name && Math.hypot(place.east - marker.east, place.north - marker.north) < 40);
  if (twin) {
    if (markerMentions.length) {
      twin.mentions = addMentions(twin.mentions ?? [], markerMentions);
    }
    continue;
  }

  places.push({
    name: marker.name,
    type,
    region: regionAt(marker.east, marker.north),
    east: marker.east,
    north: marker.north,
    altitude: marker.altitude,
    ...(markerMentions.length ? { mentions: markerMentions } : {}),
  });
}

places.sort(
  (first, second) =>
    regions.indexOf(first.region) - regions.indexOf(second.region) ||
    first.name.localeCompare(second.name) ||
    first.north - second.north ||
    first.east - second.east,
);

const output = `// Generated by scripts/generate-places.ts from the game's map markers and journal. Do not edit by hand.
// Every named place on the map, in metres like the locations, with the quest steps and lore entries that point to it.
// A hint is a quest's or a lore entry's marker, mostly an area to search.

export type Mention = {
  readonly kind: "quest" | "lore";
  readonly title: string;
  readonly entry: string;
};

export type Place = {
  readonly name: string;
  readonly type: "place" | "dungeon" | "hint";
  readonly region: string;
  readonly east: number;
  readonly north: number;
  readonly altitude: number;
  readonly mentions?: readonly Mention[];
};

export const places: readonly Place[] = ${JSON.stringify(places, null, 2)};

// The quest steps and lore entries that point to a tracked location, by its knowledge id.
export const locationMentions: Readonly<Record<number, readonly Mention[]>> = ${JSON.stringify(Object.fromEntries(locationMentions), null, 2)};
`;

writeFileSync(new URL("../src/places.ts", import.meta.url), output);
const byType = Object.groupBy(places, (place) => place.type);
console.log(
  `${markers.length} markers, ${places.length} places (${Object.entries(byType)
    .map(([type, group]) => `${group!.length} ${type}`)
    .join(", ")}), ${places.filter((place) => place.mentions).length} with mentions, ${locationMentions.size} tracked locations with mentions`,
);
