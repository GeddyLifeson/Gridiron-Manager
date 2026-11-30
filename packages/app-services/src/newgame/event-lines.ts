// Player-facing words for the history log's event lines (legends pages, league news, record book): the
// sentence for each line template and the words for payload ids such as award, record and hall ids.
// A template with no sentence used to reach the screen as its raw key (awards.line.record); the test
// event-lines.test.ts holds every registered event type to a sentence here.
import TABLE from './event-lines.json';

const LINES: Readonly<Record<string, string>> = (TABLE as { lines: Record<string, string> }).lines;
const VALUES: Readonly<Record<string, string>> = (TABLE as { values: Record<string, string> }).values;

/** The sentence of a line template, or undefined when the table lacks it. */
export const eventLine = (key: string): string | undefined => LINES[key];
export const eventLineKeys = (): string[] => Object.keys(LINES);

/** Plain words of a key or id for the rare template or value the table lacks: no dots, no underscores. */
export function plainWords(id: string): string {
  const s = id.replace(/^(event|awards\.line|[a-z]+\.line|people\.needs|history)\./, '').replace(/[._]+/g, ' ').trim();
  return s ? s[0]!.toUpperCase() + s.slice(1) : id;
}

/** The words of a payload value: known ids from the table, other snake_case or dotted ids spaced out, the rest as they are. */
export function valueWords<T>(v: T): T | string {
  if (typeof v !== 'string') return v;
  const known = VALUES[v];
  if (known !== undefined) return known;
  return /^(?=[^.]*[a-z])[a-z0-9]+([._][a-z0-9]+)+$/.test(v) ? v.replace(/[._]+/g, ' ') : v;
}

/** A payload's slots with every id value put in words (numbers, booleans and nulls kept). */
export function wordParams<T extends Readonly<Record<string, unknown>>>(p: T): { [K in keyof T]: T[K] | string } {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) out[k] = valueWords(v);
  return out as { [K in keyof T]: T[K] | string };
}

/** The sentence for a template, or its plain words when the table lacks it (never the raw key). */
export const lineTextOf = (key: string): string => LINES[key] ?? plainWords(key);

/** A competition's name for the screen: generated college competitions carry their level id (college_top) as the name. */
export const competitionLabel = (name: string): string => VALUES[name] ?? name;
