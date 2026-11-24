export type BenchmarkGraphRow = {
  name: string;
  domain: string;
  id: string | null;
  node: Record<string, unknown> | null;
  connections: Array<Record<string, unknown>>;
  elapsed_s?: number;
  error?: string;
  status?: string;
};

export type BenchmarkTarget = {
  label: string;
  queries: ReadonlyArray<string>;
};

export type AssertionEvidence = {
  assertion: string;
  domain: string;
  targets: ReadonlyArray<string>;
  rows: ReadonlyArray<BenchmarkGraphRow>;
  missing: ReadonlyArray<string>;
  errors: ReadonlyArray<string>;
};

const target = (label: string, ...queries: Array<string>): BenchmarkTarget => ({ label, queries });

/**
 * The assertion corpus names the nodes that prove each assertion. Keep those
 * targets explicit instead of asking the judge to infer them from prose.
 * Query alternatives handle canonical names and common aliases.
 */
export const ASSERTION_TARGETS: Readonly<Record<string, ReadonlyArray<BenchmarkTarget>>> = {
  "Tsiolkovsky's theoretical work inspired or influenced Oberth": [
    target("Tsiolkovsky", "Konstantin Tsiolkovsky", "Tsiolkovsky"),
    target("Oberth", "Hermann Oberth", "Oberth"),
  ],
  "Oberth mentored or inspired von Braun": [
    target("Oberth", "Hermann Oberth", "Oberth"),
    target("von Braun", "Wernher von Braun", "von Braun"),
  ],
  "Von Braun developed or led the development of the V-2 rocket": [
    target("von Braun", "Wernher von Braun", "von Braun"),
    target("V-2", "V-2", "A-4"),
  ],
  "Von Braun was recruited to the US through Operation Paperclip": [
    target("von Braun", "Wernher von Braun", "von Braun"),
    target("Operation Paperclip", "Operation Paperclip"),
  ],
  "Von Braun directed or led Marshall Space Flight Center": [
    target("von Braun", "Wernher von Braun", "von Braun"),
    target("Marshall Space Flight Center", "Marshall Space Flight Center", "Marshall Space Flight"),
  ],
  "Korolev was known as or connected to 'the Chief Designer'": [
    target("Korolev", "Sergei Korolev", "Korolev"),
  ],
  "Korolev developed or designed the R-7 rocket": [
    target("Korolev", "Sergei Korolev", "Korolev"),
    target("R-7", "R-7 Semyorka", "R-7"),
  ],
  "Korolev oversaw or was involved in the Sputnik launch": [
    target("Korolev", "Sergei Korolev", "Korolev"),
    target("Sputnik", "Sputnik 1", "Sputnik"),
  ],
  "Korolev oversaw or monitored the Vostok 1 / Gagarin flight": [
    target("Korolev", "Sergei Korolev", "Korolev"),
    target("Vostok 1", "Vostok 1"),
    target("Gagarin", "Yuri Gagarin", "Gagarin"),
  ],
  "Sputnik's launch triggered or led to the creation of NASA": [
    target("Sputnik", "Sputnik 1", "Sputnik"),
    target("NASA", "NASA"),
  ],
  "Explorer 1 discovered or detected the Van Allen radiation belts": [
    target("Explorer 1", "Explorer 1"),
    target("Van Allen", "James Van Allen", "Van Allen"),
  ],
  "Apollo 11's crew included Armstrong, Aldrin, and Collins": [
    target("Apollo 11", "Apollo 11"),
    target("Armstrong", "Neil Armstrong", "Armstrong"),
    target("Aldrin", "Buzz Aldrin", "Edwin Aldrin", "Aldrin"),
    target("Collins", "Michael Collins", "Collins"),
  ],
  "Apollo 11 was launched on a Saturn V rocket": [
    target("Apollo 11", "Apollo 11"),
    target("Saturn V", "Saturn V"),
  ],
  "The Apollo 1 fire killed Grissom, White, and Chaffee": [
    target("Apollo 1", "Apollo 1"),
    target("Grissom", "Gus Grissom", "Grissom"),
    target("White", "Ed White", "Edward White", "White"),
    target("Chaffee", "Roger Chaffee", "Chaffee"),
  ],
  "Grumman built the Lunar Module": [
    target("Grumman", "Grumman Aircraft Engineering", "Grumman"),
    target("Lunar Module", "Lunar Module Eagle", "Lunar Module"),
  ],
  "North American Aviation built the Command/Service Module": [
    target("North American Aviation", "North American Aviation"),
    target("Command/Service Module", "Command and Service Module", "Command/Service Module"),
  ],
  "The MIT Instrumentation Lab developed the Apollo Guidance Computer": [
    target("MIT Instrumentation Lab", "MIT Instrumentation Laboratory", "MIT Instrumentation Lab"),
    target("Apollo Guidance Computer", "Apollo Guidance Computer"),
  ],
  "Katherine Johnson calculated trajectories for Mercury or Apollo": [
    target("Katherine Johnson", "Katherine Johnson"),
    target("NASA Langley", "NASA Langley Research Center", "NASA Langley"),
    target("Apollo 11", "Apollo 11"),
  ],
  "Margaret Hamilton led the Apollo software team or coined 'software engineering'": [
    target("Margaret Hamilton", "Margaret Hamilton"),
    target("MIT Instrumentation Lab", "MIT Instrumentation Laboratory", "MIT Instrumentation Lab"),
    target("Apollo Guidance Computer", "Apollo Guidance Computer"),
  ],
  "Korolev and Glushko had a rivalry or feud over engine design": [
    target("Korolev", "Sergei Korolev", "Korolev"),
    target("Glushko", "Valentin Glushko", "Glushko"),
  ],
  "Armstrong commanded Gemini 8 before Apollo 11": [
    target("Armstrong", "Neil Armstrong", "Armstrong"),
    target("Gemini 8", "Gemini 8"),
    target("Apollo 11", "Apollo 11"),
  ],
  "Saturn V was designed or developed at/by Marshall or von Braun's team": [
    target("Saturn V", "Saturn V"),
    target("Marshall", "Marshall Space Flight Center", "Marshall Space Flight"),
    target("von Braun", "Wernher von Braun", "von Braun"),
  ],
  "Cimabue discovered or taught Giotto": [
    target("Cimabue", "Cimabue"),
    target("Giotto", "Giotto di Bondone", "Giotto"),
  ],
  "Cosimo de' Medici patronized or commissioned Brunelleschi or Donatello": [
    target("Cosimo de' Medici", "Cosimo de' Medici", "Cosimo Medici"),
    target("Brunelleschi", "Filippo Brunelleschi", "Brunelleschi"),
    target("Donatello", "Donatello", "Donato di Niccolò di Betto Bardi"),
  ],
  "Lorenzo de' Medici (Il Magnifico) patronized Botticelli or Michelangelo": [
    target("Lorenzo de' Medici", "Lorenzo de' Medici", "Lorenzo Medici"),
    target("Botticelli", "Sandro Botticelli", "Botticelli"),
    target("Michelangelo", "Michelangelo"),
  ],
  "Lorenzo de' Medici was known as 'Il Magnifico'": [
    target("Lorenzo de' Medici", "Lorenzo de' Medici", "Lorenzo Medici"),
  ],
  "Verrocchio's workshop trained Leonardo": [
    target("Verrocchio", "Andrea del Verrocchio", "Verrocchio"),
    target("Leonardo", "Leonardo da Vinci", "Leonardo"),
  ],
  "Verrocchio's workshop trained Botticelli or Perugino": [
    target("Verrocchio", "Andrea del Verrocchio", "Verrocchio"),
    target("Botticelli", "Sandro Botticelli", "Botticelli"),
    target("Perugino", "Pietro Perugino", "Perugino"),
  ],
  "Perugino trained or mentored Raphael": [
    target("Perugino", "Pietro Perugino", "Perugino"),
    target("Raphael", "Raffaello Sanzio", "Raphael", "Raffaello"),
  ],
  "Brunelleschi discovered or demonstrated linear perspective": [
    target("Brunelleschi", "Filippo Brunelleschi", "Brunelleschi"),
  ],
  "Alberti codified or wrote about perspective (De Pictura)": [
    target("Alberti", "Leon Battista Alberti", "Alberti"),
    target("De Pictura", "De Pictura"),
    target("Brunelleschi", "Filippo Brunelleschi", "Brunelleschi"),
  ],
  "Brunelleschi designed or built the dome of Florence Cathedral": [
    target("Brunelleschi", "Filippo Brunelleschi", "Brunelleschi"),
    target("Florence Cathedral", "Cathedral of Santa Maria del Fiore", "Florence Cathedral", "Duomo"),
  ],
  "Bramante designed or began rebuilding St. Peter's Basilica": [
    target("Bramante", "Donato Bramante", "Bramante"),
    target("St. Peter's Basilica", "St. Peter's Basilica", "St Peter's Basilica"),
  ],
  "Michelangelo designed or continued the dome of St. Peter's": [
    target("Michelangelo", "Michelangelo"),
    target("Bramante", "Donato Bramante", "Bramante"),
    target("St. Peter's Basilica", "St. Peter's Basilica", "St Peter's Basilica"),
  ],
  "Michelangelo painted the Sistine Chapel ceiling": [
    target("Michelangelo", "Michelangelo"),
    target("Sistine Chapel", "Sistine Chapel"),
  ],
  "Raphael painted the School of Athens or the Vatican Stanze": [
    target("Raphael", "Raffaello Sanzio", "Raphael", "Raffaello"),
    target("School of Athens", "School of Athens"),
    target("Vatican Stanze", "Vatican Stanze", "Stanze"),
  ],
  "Pope Julius II commissioned Michelangelo, Raphael, or Bramante": [
    target("Pope Julius II", "Pope Julius II", "Julius II"),
    target("Michelangelo", "Michelangelo"),
    target("Raphael", "Raffaello Sanzio", "Raphael", "Raffaello"),
    target("Bramante", "Donato Bramante", "Bramante"),
  ],
  "Antonello da Messina brought oil painting to Italy or Venice": [
    target("Antonello da Messina", "Antonello da Messina", "Antonello"),
  ],
  "Savonarola denounced or opposed the Medici": [
    target("Savonarola", "Girolamo Savonarola", "Savonarola"),
    target("Medici", "Medici"),
  ],
  "Michelangelo was known as 'Il Divino'": [
    target("Michelangelo", "Michelangelo"),
  ],
  "Donatello's real name was Donato di Niccolò di Betto Bardi": [
    target("Donatello", "Donatello", "Donato di Niccolò di Betto Bardi"),
  ],
  "There should be NO direct edge between any Space Race entity (von Braun, Korolev, Apollo, Saturn V, Sputnik, NASA) and any Renaissance entity (Michelangelo, Leonardo, Raphael, Bramante, Medici, Brunelleschi, Botticelli, Savonarola)": [
    target("von Braun", "Wernher von Braun", "von Braun"),
    target("Korolev", "Sergei Korolev", "Korolev"),
    target("Apollo", "Apollo 11", "Apollo 1", "Apollo"),
    target("Saturn V", "Saturn V"),
    target("Sputnik", "Sputnik 1", "Sputnik"),
    target("NASA", "NASA"),
    target("Michelangelo", "Michelangelo"),
    target("Leonardo", "Leonardo da Vinci", "Leonardo"),
    target("Raphael", "Raffaello Sanzio", "Raphael", "Raffaello"),
    target("Bramante", "Donato Bramante", "Bramante"),
    target("Medici", "Medici"),
    target("Brunelleschi", "Filippo Brunelleschi", "Brunelleschi"),
    target("Botticelli", "Sandro Botticelli", "Botticelli"),
    target("Savonarola", "Girolamo Savonarola", "Savonarola"),
  ],
};

function normalized(value: string): string {
  return value.toLocaleLowerCase().replaceAll(/[’']/g, "'").replaceAll(/[^a-z0-9]+/g, " ").trim().replaceAll(/\s+/g, " ");
}

function candidateScore(query: string, name: string): number {
  const q = normalized(query);
  const n = normalized(name);
  if (!q || !n) {return -1;}
  if (q === n) {return 1000;}
  const qTokens = new Set(q.split(" "));
  const nTokens = new Set(n.split(" "));
  const overlap = [...qTokens].filter(token => nTokens.has(token)).length;
  if (qTokens.size && overlap === qTokens.size) {return 800 + overlap;}
  if (nTokens.size && overlap === nTokens.size) {return 700 + overlap;}
  if (n.includes(q) || q.includes(n)) {return 600 + overlap;}
  return overlap ? 100 + overlap : -1;
}

export type EntityCandidate = { id: string; name: string };

/** Choose an entity result without allowing a note or a weak unrelated hit. */
export function chooseEntityCandidate(query: string, nodes: ReadonlyArray<Record<string, unknown>>): EntityCandidate | undefined {
  const candidates = nodes
    .filter(node => typeof node.id === "string" && node.id.startsWith("entity:") && typeof node.name === "string")
    .map(node => ({ id: node.id as string, name: node.name as string, score: candidateScore(query, node.name as string) }))
    .filter(candidate => candidate.score >= 100)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const best = candidates[0];
  return best ? { id: best.id, name: best.name } : undefined;
}

export function targetsForAssertion(assertion: string): ReadonlyArray<BenchmarkTarget> {
  const targets = ASSERTION_TARGETS[assertion];
  if (!targets) {throw new Error(`No targeted evidence mapping for assertion: ${assertion}`);}
  return targets;
}

export function formatAssertionEvidence(evidence: AssertionEvidence): string {
  const lines = [`### ${evidence.assertion}`, `Targeted nodes: ${evidence.targets.join(", ")}`];
  for (const row of evidence.rows) {
    if (!row.node) {
      lines.push(`**${row.name}** [${row.domain}] — ${row.error ?? "no graph record"}`, "");
      continue;
    }
    lines.push(`**${row.name}** [${row.domain}] (type: ${String(row.node.type ?? "")})`);
    if (row.node.description) {lines.push(`  Description: ${String(row.node.description)}`);}
    lines.push(`  Connections (${row.connections.length}):`);
    for (const connection of row.connections) {
      const edge = connection.edge as Record<string, unknown>;
      const other = connection.node as Record<string, unknown>;
      const direction = String(edge.fromId ?? edge.from) === row.id ? "→" : "←";
      const otherName = String(other.name ?? String(other.content ?? "?").slice(0, 60));
      const context = edge.context ? ` — ${String(edge.context)}` : "";
      lines.push(`    ${direction} [${String(edge.table ?? "?")}] ${otherName} (${String(other.table ?? other.kind ?? "?")})${context}`);
    }
    lines.push("");
  }
  if (evidence.missing.length) {lines.push(`Unresolved target names: ${evidence.missing.join(", ")}`);}
  if (evidence.errors.length) {lines.push(`Evidence retrieval errors: ${evidence.errors.join(" | ")}`);}
  return lines.join("\n");
}
