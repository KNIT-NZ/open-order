import actors from "./procedural-actors.json";

export type ProceduralActorCatalog = {
  heads: readonly string[];
  phrases: readonly (readonly string[])[];
};

export const proceduralActorCatalog = actors as ProceduralActorCatalog;
