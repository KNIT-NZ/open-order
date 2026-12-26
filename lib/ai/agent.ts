import actors from "./procedural-actors.json";
import duty from "./responsibility.json";

export type ProceduralActorCatalog = {
  heads: readonly string[];
  phrases: readonly (readonly string[])[];
};

export type DutyCatalog = {
  wrapper: readonly string[];
  fulfil: readonly string[];
  obligation: readonly string[];
};

export const proceduralActorCatalog = actors as ProceduralActorCatalog;
export const dutyCatalog = duty as DutyCatalog;
