import places from "@/lib/ai/forum-places.json";

/** Stored places that are not forums. The reader imports this list through the agent catalog and does not spell the nouns itself. */
export const storedPlaces: readonly string[] = places;
