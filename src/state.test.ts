import { beforeEach, describe, expect, test } from "vitest";

import { exploredIds as findExploredIds } from "./fog.ts";
import { locations, regions } from "./locations.ts";
import { locationMentions, places } from "./places.ts";
import type { FogMap } from "./save.ts";
import { matchesQuery } from "./search.ts";
import {
  completeRegionCount,
  exploredIds,
  foundIds,
  isDimmed,
  isShown,
  regionProgress,
  searchQuery,
  shownPlaces,
  showUnexplored,
  stateOf,
  unexploredCount,
  visibleKinds,
} from "./state.ts";

const find = (region: string, kind: string, number = 1) =>
  locations.find((location) => location.region === region && location.kind === kind && location.number === number)!;

const springlandsShrine = find("Springlands", "shrine", 1);
const kindlewastesSpire = find("Kindlewastes", "spire");
const kindlewastesLitShrine = find("Kindlewastes", "shrine", 1);
const kindlewastesMissingShrine = find("Kindlewastes", "shrine", 2);
const kindlewastesObelisk = find("Kindlewastes", "obelisk", 1);
const kindlewastesRoot = find("Kindlewastes", "root", 1);

// Spires, wells and building blocks count toward no region achievement.
const isCounted = (location: (typeof locations)[number]) => location.kind !== "spire" && location.kind !== "well" && location.kind !== "block";

// A fog grid of 1280 by 1280 cells (8 m each, row 0 in the north) where only the cells under the given locations are explored.
const fogWithExplored = (...explored: (typeof locations)[number][]): FogMap => {
  const size = 1280;
  const cells = new Uint8Array(size * size);
  for (const location of explored) {
    cells[(size - 1 - Math.floor(location.north / 8)) * size + Math.floor(location.east / 8)] = 255;
  }
  return { size, cells };
};

describe("fog of war", () => {
  test("row 0 of the grid is the north edge", () => {
    const size = 1280;
    const cells = new Uint8Array(size * size);
    cells.fill(255, 0, size);
    const north = { ...springlandsShrine, knowledgeId: 1, east: 100, north: 10236 };
    const south = { ...springlandsShrine, knowledgeId: 2, east: 100, north: 4 };

    expect(findExploredIds({ size, cells }, [north, south])).toEqual(new Set([1]));
  });

  test("finds the locations on explored cells", () => {
    const fog = fogWithExplored(springlandsShrine);

    expect(findExploredIds(fog, locations)).toEqual(new Set([springlandsShrine.knowledgeId]));
  });

  describe("hiding", () => {
    beforeEach(() => {
      showUnexplored.value = false;
      foundIds.value = new Set([kindlewastesLitShrine.knowledgeId]);
      exploredIds.value = findExploredIds(fogWithExplored(springlandsShrine), locations);
    });

    test("a missing flame on explored ground shows", () => {
      expect(isShown(springlandsShrine)).toBe(true);
    });

    test("a missing flame under fog is hidden, but spires and lit flames show", () => {
      expect(isShown(kindlewastesMissingShrine)).toBe(false);
      expect(isShown(kindlewastesSpire)).toBe(true);
      expect(isShown(kindlewastesLitShrine)).toBe(true);
    });

    test("an unread obelisk under fog is hidden like a flame", () => {
      expect(isShown(kindlewastesObelisk)).toBe(false);

      foundIds.value = new Set([kindlewastesObelisk.knowledgeId]);

      expect(isShown(kindlewastesObelisk)).toBe(true);
    });

    test("the switch shows the flames under fog", () => {
      expect(unexploredCount.value).toBeGreaterThan(0);

      showUnexplored.value = true;

      expect(isShown(kindlewastesMissingShrine)).toBe(true);
    });

    test("a save without fog counts everything as explored", () => {
      exploredIds.value = null;

      expect(isShown(kindlewastesMissingShrine)).toBe(true);
      expect(unexploredCount.value).toBe(0);
    });
  });
});

describe("Elixir Wells", () => {
  const wells = locations.filter((location) => location.kind === "well");
  const byId = new Map(locations.map((location) => [location.knowledgeId, location]));

  test("each well is completed by Shroud Roots of its own region", () => {
    expect(wells).toHaveLength(19);
    for (const well of wells) {
      expect(well.foundWith?.length).toBeGreaterThan(0);
      for (const id of well.foundWith!) {
        expect(byId.get(id)).toMatchObject({ kind: "root", region: well.region });
      }
    }
  });

  test("a well counts as found only when all its roots are destroyed, not when visited", () => {
    const well = find("Albaneve Summits", "well", 3);
    const [first, second, third] = well.foundWith!;

    foundIds.value = new Set([well.knowledgeId, first!, second!]);
    expect(stateOf(well)).toBe("missing");

    foundIds.value = new Set([first!, second!, third!]);
    expect(stateOf(well)).toBe("found");
  });

  test("wells and building blocks count toward no region achievement", () => {
    expect(regionProgress.value.find((entry) => entry.region === "Kindlewastes")?.total).toBe(
      locations.filter((location) => location.region === "Kindlewastes" && isCounted(location)).length,
    );
  });
});

describe("search", () => {
  const names = (query: string) => locations.filter((location) => matchesQuery(location, query));

  test("finds by kind, region and number in any order, ignoring case and apostrophes", () => {
    expect(names("springlands SHRINE 01")).toContain(springlandsShrine);
    expect(names("cinders root").every((location) => location.region === "Cinder's Cradle" && location.kind === "root")).toBe(true);
    expect(names("cinders root")).toHaveLength(12);
  });

  test("finds a building block by its name and place, and shrines as flames", () => {
    expect(names("hidden tomb").map((location) => location.name)).toContain("Bone Block");
    expect(names("flame")).toEqual(expect.arrayContaining(locations.filter((location) => location.kind === "shrine" || location.kind === "sanctum")));
  });

  test("searches every type, whatever the toggles show", () => {
    exploredIds.value = null;
    visibleKinds.value = { ...visibleKinds.value, root: false };
    searchQuery.value = "kindlewastes root 01";

    expect(isShown(kindlewastesRoot)).toBe(true);
    expect(isShown(kindlewastesSpire)).toBe(false);

    searchQuery.value = "";
    visibleKinds.value = { ...visibleKinds.value, root: true };
  });

  test("keeps the markers the filters show, dimmed, around the search results", () => {
    exploredIds.value = null;
    searchQuery.value = "kindlewastes root 01";

    expect(isShown(kindlewastesRoot)).toBe(true);
    expect(isDimmed(kindlewastesRoot)).toBe(false);
    expect(isDimmed(kindlewastesSpire)).toBe(true);

    visibleKinds.value = { ...visibleKinds.value, spire: false };
    expect(isDimmed(kindlewastesSpire)).toBe(false);

    visibleKinds.value = { ...visibleKinds.value, spire: true };
    searchQuery.value = "";
    expect(isDimmed(kindlewastesSpire)).toBe(false);
  });

  test("finds a named place of the map, such as Westcott in the Springlands, and the quest hint that leads there", () => {
    searchQuery.value = "westcott";

    expect(shownPlaces.value).toContainEqual(expect.objectContaining({ name: "Westcott", region: "Springlands", type: "place" }));
    expect(shownPlaces.value).toContainEqual(expect.objectContaining({ name: "Hand Spindle Location", type: "hint" }));

    searchQuery.value = "";
    expect(shownPlaces.value).toEqual([]);
  });

  test("finds a place by the quest or lore entry that points to it", () => {
    const withLore = places.find((place) => place.mentions?.some((mention) => mention.kind === "lore"))!;
    const lore = withLore.mentions!.find((mention) => mention.kind === "lore")!;

    expect(matchesQuery(withLore, lore.title)).toBe(true);
  });

  test("finds a tracked location by the quest or lore entry that points to it", () => {
    const [id, mentions] = Object.entries(locationMentions)[0]!;
    const location = locations.find((entry) => entry.knowledgeId === Number(id))!;

    expect(matchesQuery(location, mentions[0]!.title)).toBe(true);
  });

  test("every place lies on the map, in a region of the list", () => {
    for (const place of places) {
      expect(regions).toContain(place.region);
      expect(place.east).toBeGreaterThan(0);
      expect(place.east).toBeLessThan(10240);
      expect(place.north).toBeGreaterThan(0);
      expect(place.north).toBeLessThan(10240);
    }
  });
});

describe("region progress", () => {
  const kindlewastesCounted = locations.filter((location) => location.region === "Kindlewastes" && isCounted(location));
  const kindlewastesFlames = kindlewastesCounted.filter((location) => location.kind === "shrine" || location.kind === "sanctum");
  const progressOf = (region: string) => regionProgress.value.find((entry) => entry.region === region);

  beforeEach(() => {
    exploredIds.value = null;
  });

  test("counts the flames, obelisks and roots, but not the spire", () => {
    foundIds.value = new Set([kindlewastesLitShrine.knowledgeId, kindlewastesSpire.knowledgeId, kindlewastesObelisk.knowledgeId, kindlewastesRoot.knowledgeId]);

    expect(progressOf("Kindlewastes")).toEqual({
      region: "Kindlewastes",
      found: 3,
      total: kindlewastesCounted.length,
      achievements: [
        { kind: "flames", found: 1, total: kindlewastesFlames.length },
        { kind: "obelisks", found: 1, total: 2 },
        { kind: "roots", found: 1, total: 12 },
      ],
    });
  });

  test("leaves out Low Meadows, which has only a spire", () => {
    const shown = regionProgress.value.map((entry) => entry.region);

    expect(shown).not.toContain("Low Meadows");
    expect(shown).toContain("Blackmire");
    expect(shown).toContain("Cinder's Cradle");
  });

  test("Blackmire counts its obelisk and roots, though the game has no achievement for them", () => {
    expect(progressOf("Blackmire")?.achievements.map(({ kind, total }) => [kind, total])).toEqual([
      ["obelisks", 1],
      ["roots", 3],
    ]);
  });

  test("Cinder's Cradle has no flames, only its obelisk and roots", () => {
    expect(progressOf("Cinder's Cradle")?.achievements.map(({ kind, total }) => [kind, total])).toEqual([
      ["obelisks", 1],
      ["roots", 12],
    ]);
  });

  test("a region is done only when all its achievements are done, even with its spire inactive", () => {
    foundIds.value = new Set(kindlewastesFlames.map((location) => location.knowledgeId));

    expect(completeRegionCount.value).toBe(0);

    foundIds.value = new Set(kindlewastesCounted.map((location) => location.knowledgeId));

    expect(completeRegionCount.value).toBe(1);
  });

  test("locations under fog still count toward the total", () => {
    foundIds.value = new Set([kindlewastesLitShrine.knowledgeId]);
    exploredIds.value = findExploredIds(fogWithExplored(kindlewastesLitShrine), locations);

    expect(progressOf("Kindlewastes")?.total).toBe(kindlewastesCounted.length);
  });
});
