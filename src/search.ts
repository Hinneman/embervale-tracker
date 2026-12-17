import { isFlame, kindLabels, locations, shortName, type MapLocation } from "./locations.ts";
import { locationMentions, places, type Mention, type Place } from "./places.ts";

export const placeTypeLabels: Record<Place["type"], string> = {
  place: "Place",
  dungeon: "Dungeon",
  hint: "Hint",
};

// Lower case, without accents and apostrophes, so "cinders" finds "Cinder's Cradle".
const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’"]/g, "")
    .toLowerCase();

const mentionWords = (mentions: readonly Mention[] = []) => mentions.flatMap(({ title, entry }) => [title, entry]);

// The words each location and place can be found by: its name, kind, region and place, and the quests and lore entries
// that point to it. Shrines and sanctums are flames too.
const searchTexts = new Map<MapLocation | Place, string>([
  ...locations.map((location): [MapLocation, string] => [
    location,
    normalize(
      [
        shortName(location),
        kindLabels[location.kind],
        isFlame(location) ? "flame" : "",
        location.region,
        location.place ?? "",
        ...mentionWords(locationMentions[location.knowledgeId]),
      ].join(" "),
    ),
  ]),
  ...places.map((place): [Place, string] => [
    place,
    normalize([place.name, placeTypeLabels[place.type], place.region, ...mentionWords(place.mentions)].join(" ")),
  ]),
]);

// Every word of the query must appear somewhere in the text, in any order. An empty query matches everything.
export function matchesQuery(item: MapLocation | Place, query: string): boolean {
  const text = searchTexts.get(item) ?? "";
  return normalize(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}
