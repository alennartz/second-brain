import { InvalidInputError } from "./types.ts";

export const recordKeyPattern = "([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)";
export const referenceType = "references";

const entityIdPattern = new RegExp(`^entity:${recordKeyPattern}$`);
const inlineLink = /\[\[([^|[\]\r\n]+)(?:\|([^[\]\r\n]*))?\]\]/g;

export function articlePlainText(content: string): string {
  return content.replaceAll(inlineLink, (_link, label: string) => label);
}

export function replaceArticleLinkTargets(content: string, targets: ReadonlyMap<string, string | undefined>): string {
  return content.replaceAll(inlineLink, (link, label: string, id?: string) => {
    if (id === undefined || !targets.has(id)) {return link;}
    const target = targets.get(id);
    return target === undefined ? label : `[[${label}|${target}]]`;
  });
}

interface EntityLookup {
  byId(id: string): Promise<string | undefined>;
  byExactName(name: string): Promise<ReadonlyArray<string>>;
}

export async function resolveArticleLinks(content: string, lookup: EntityLookup) {
  const targets = new Map<string, string | undefined>();
  const occurrences = new Map<string, number>();
  const parts: Array<string> = [];
  let offset = 0;
  for (const match of content.matchAll(inlineLink)) {
    const [link, label, id] = match;
    const key = id === undefined ? `name:${label}` : `id:${id}`;
    if (!targets.has(key)) {
      if (id !== undefined) {
        const target = entityIdPattern.test(id) ? await lookup.byId(id) : undefined;
        if (target === undefined) {
          throw new InvalidInputError(`Article link does not identify an existing entity: ${JSON.stringify(id)}`);
        }
        targets.set(key, target);
      } else {
        const matches = await lookup.byExactName(label);
        targets.set(key, matches.length === 1 ? matches[0] : undefined);
      }
    }
    const target = targets.get(key);
    if (target !== undefined) {occurrences.set(target, (occurrences.get(target) ?? 0) + 1);}
    parts.push(content.slice(offset, match.index), target === undefined ? label : `[[${label}|${target}]]`);
    offset = match.index + link.length;
  }
  parts.push(content.slice(offset));
  return { content: parts.join(""), occurrences };
}

export function assertExplicitEdgeType(type: string): void {
  if (type === referenceType) {
    throw new InvalidInputError("Edit the article's inline entity links instead of its references edges");
  }
}

export function assertExplicitRelationship(type: string, from: string, to: string): void {
  assertExplicitEdgeType(type);
  if ((from.startsWith("article:") && to.startsWith("entity:")) || (from.startsWith("entity:") && to.startsWith("article:"))) {
    throw new InvalidInputError("Link articles to entities in article text with [[Name|entity:id]]");
  }
}
