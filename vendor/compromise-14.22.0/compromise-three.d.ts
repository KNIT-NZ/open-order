/** Types for the vendored compromise 14.22.0 build. Runtime loads the module itself. */
export interface CompromiseTerm {
  text?: string;
  normal?: string;
  root?: string;
  post?: string;
  tags?: Set<string> | string[];
  switch?: string;
  chunk?: string;
}

export interface CompromiseView {
  docs: CompromiseTerm[][];
  text: () => string;
  tag: (tag: string) => CompromiseView;
  compute: (name: string) => void;
  verbs: () => { toInfinitive: () => { text: () => string } };
  nouns: () => { toSingular: () => { text: () => string } };
}

declare function nlp(text: string): CompromiseView;
export default nlp;
