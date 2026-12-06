// Target records with the derived fields of §7.1, and relationships (§9.2).
import type { Diagnostic, MathExpression, ParsedSource, ParsedTarget, TargetId, TargetRecord } from '../types.ts';
import { bodySha256, sha256Hex } from './hash.ts';

// Structural view of the Markdoc AST nodes read here (see syntax/parse.ts).
export type MNode = {
  type: string;
  tag?: string;
  inline?: boolean;
  lines: number[];
  attributes: Record<string, unknown>;
  children: MNode[];
};

export type SemanticRelationship = {
  id: string;
  from: TargetId;
  to: TargetId;
  kind: string;
  label: string;
  basis?: string;
  evidenceIds: TargetId[];
};

export type TargetModel = {
  targets: Map<TargetId, TargetRecord>;
  nodes: Map<TargetId, MNode>; // AST node of each target (the block after a marker)
  relationships: SemanticRelationship[];
  diagnostics: Diagnostic[];
  equations: Map<TargetId, EquationEntry>; // source-order ordinals, stable target IDs
};

export type EquationEntry = { id: TargetId; ordinal: number; expression: MathExpression; parentId?: TargetId };

// Attributes whose values name document-local IDs (§7.1 `dependencies`). The
// spec list is extended with the other ID-valued attributes of §9 (evidence,
// group, parent, branch, exclusiveWith), so they are checked and reported too.
const REF_ATTRIBUTES = ['from', 'to', 'actor', 'after', 'entity', 'source', 'option', 'criterion', 'evidence', 'group', 'parent', 'branch', 'exclusiveWith'];
// Reference attributes of one tag only. A domain `concept` names its
// `definition` (docs/IMPROVEMENTS.md §5.3). A `step` names the parts it is
// about in `targets`, and an `annotated` names its earlier source in `before`
// (§14.1, §14.7). An extension `part` accepts open attributes, so on it these
// names are text, not references (phase 4 review D9).
const TAG_REF_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = { concept: ['definition'], step: ['targets'], annotated: ['before'] };
// Inline tags that reference IDs; their attribute is `ref` or `targets`.
const INLINE_REF_TAGS = new Set(['cite', 'term', 'detail-link', 'focus', 'eqref']);
// Tags whose targets have a canonical detail element (§7.1 `inspectable`).
const COMPONENT_ROOTS = new Set(['graph', 'flowchart', 'trace', 'transform', 'compare', 'annotated', 'domain', 'measure', 'tree', 'extension']);
// A walkthrough and its steps render in their figure, not in the appendix
// (docs/IMPROVEMENTS.md §14.1): the steps list is their canonical element.
const IN_FIGURE_ONLY = new Set(['steps', 'step']);

const LABEL_LIMIT = 80;

function idsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return [];
}

function codePoints(text: string, limit: number): string {
  return Array.from(text).slice(0, limit).join('');
}

/** Inline text of a node, without descending into child targets. */
export function inlineText(node: MNode, isTarget: (n: MNode) => boolean): string {
  const parts: string[] = [];
  const visit = (n: MNode) => {
    if (n !== node && isTarget(n)) return;
    switch (n.type) {
      case 'text':
      case 'code':
        parts.push(String(n.attributes['content'] ?? ''));
        return;
      case 'softbreak':
        parts.push(' ');
        return;
      case 'hardbreak':
        parts.push('\n');
        return;
      case 'fence':
        parts.push(String(n.attributes['content'] ?? '').replace(/\n$/, ''));
        return;
      case 'tag':
        if (n.tag === 'cite') return; // a citation marker is not prose
        if (n.tag === 'eqref') return; // rendered ordinal is generated, not authored review prose
        break;
      case 'math_inline':
        parts.push(`$${String(n.children[0]?.attributes['content'] ?? '')}$`);
        return;
      case 'math_display':
        parts.push(`$$\n${String(n.children[0]?.attributes['content'] ?? '')}$$`);
        return;
    }
    const blockBreak = ['paragraph', 'heading', 'item', 'blockquote', 'fence', 'tr'].includes(n.type);
    const before = parts.length;
    for (const child of n.children) visit(child);
    if (blockBreak && parts.length > before) parts.push('\n\n');
  };
  visit(node);
  return parts
    .join('')
    .split(/\n{2,}/)
    .map((block) => block.replace(/[ \t]+/g, ' ').trim())
    .filter((block) => block !== '')
    .join('\n\n');
}

/** IDs referenced by a node's own attributes and inline tags, excluding child targets. */
function referencedIds(node: MNode, isTarget: (n: MNode) => boolean): string[] {
  const found: string[] = [];
  for (const name of [...REF_ATTRIBUTES, ...(TAG_REF_ATTRIBUTES[node.tag ?? ''] ?? [])]) found.push(...idsIn(node.attributes[name]));
  const visit = (n: MNode) => {
    if (n !== node && isTarget(n)) return;
    if (n.type === 'tag' && n.tag && INLINE_REF_TAGS.has(n.tag)) {
      found.push(...idsIn(n.attributes['ref']), ...idsIn(n.attributes['targets']));
    }
    for (const child of n.children) visit(child);
  };
  for (const child of node.children) visit(child);
  return [...new Set(found)];
}

function findNodes(ast: MNode, parsed: ParsedSource): Map<TargetId, MNode> {
  const byTagId = new Map<string, MNode>();
  const byFirstLine = new Map<number, MNode>();
  const walk = (n: MNode, depth: number) => {
    if (n.type === 'tag' && typeof n.attributes['id'] === 'string') byTagId.set(n.attributes['id'], n);
    if (depth === 1 && n.lines[0] !== undefined && !byFirstLine.has(n.lines[0])) byFirstLine.set(n.lines[0], n);
    for (const child of n.children) walk(child, depth + 1);
  };
  walk(ast, 0);
  const nodes = new Map<TargetId, MNode>();
  for (const t of parsed.targets) {
    if (t.origin === 'tag') {
      const node = byTagId.get(t.id);
      if (node) nodes.set(t.id, node);
    } else {
      // A marker target's block is the first top-level node after the marker line.
      const firstBlockLine = [...byFirstLine.keys()].filter((l) => l >= t.startLine).sort((a, b) => a - b)[0];
      const node = firstBlockLine === undefined ? undefined : byFirstLine.get(firstBlockLine);
      if (node) nodes.set(t.id, node);
    }
  }
  return nodes;
}

function headingLevel(node: MNode | undefined): number | undefined {
  if (node?.type !== 'heading') return undefined;
  const level = node.attributes['level'];
  return typeof level === 'number' ? level : undefined;
}

export function buildTargetRecords(parsed: ParsedSource): TargetModel {
  const diagnostics: Diagnostic[] = [];
  const targets = new Map<TargetId, TargetRecord>();
  const relationships: SemanticRelationship[] = [];
  const ast = parsed.ast as MNode | null;
  const equations = new Map<TargetId, EquationEntry>();
  if (!ast || parsed.diagnostics.some((d) => d.severity === 'error')) {
    return { targets, nodes: new Map(), relationships, diagnostics, equations };
  }

  for (const expression of (parsed.math ?? []).filter((m) => m.kind === 'equation' && m.targetId)
    .sort((a, b) => a.span.startByte - b.span.startByte)) {
    const id = expression.targetId!;
    if (equations.has(id)) continue;
    equations.set(id, { id, ordinal: equations.size + 1, expression,
      ...(expression.enclosingTargetId ? { parentId: expression.enclosingTargetId } : {}) });
  }

  const nodes = findNodes(ast, parsed);
  const targetNodes = new Set(nodes.values());
  const isTarget = (n: MNode) => targetNodes.has(n);
  const byId = new Map<TargetId, ParsedTarget>(parsed.targets.map((t) => [t.id, t]));
  const fileSha256 = sha256Hex(parsed.rawBytes);

  // Pass 1: explicit labels (labels may inherit through `entity`, which may point later).
  const explicitLabel = (t: ParsedTarget): string | undefined => {
    const a = t.attributes;
    // A self-check is named by its question (docs/IMPROVEMENTS.md §14.3).
    for (const key of ['label', 'title', 'term', 'question']) if (typeof a[key] === 'string') return a[key] as string;
    return undefined;
  };

  const rootOf = (t: ParsedTarget): ParsedTarget => {
    let current = t;
    while (current.parentId && byId.has(current.parentId)) current = byId.get(current.parentId)!;
    return current;
  };

  // Section context: the nearest preceding heading at the same or a higher level.
  const headingStack: Array<{ id: TargetId; level: number }> = [];
  const sectionOf = new Map<TargetId, TargetId>();
  for (const t of parsed.targets) {
    if (t.parentId) continue;
    const level = headingLevel(nodes.get(t.id));
    if (level !== undefined) {
      while (headingStack.length > 0 && headingStack[headingStack.length - 1]!.level >= level) headingStack.pop();
      const parent = headingStack[headingStack.length - 1];
      if (parent) sectionOf.set(t.id, parent.id);
      headingStack.push({ id: t.id, level });
    } else {
      const current = headingStack[headingStack.length - 1];
      if (current) sectionOf.set(t.id, current.id);
    }
  }

  for (const t of parsed.targets) {
    const node = nodes.get(t.id);
    if (!node) {
      diagnostics.push({ code: 'E_SPAN_UNPROVEN', severity: 'error', message: `no AST node for target ${t.id}`, path: parsed.path, startLine: t.startLine, targetId: t.id });
      continue;
    }
    const root = rootOf(t);
    const kind = t.origin === 'tag' ? (t.tagName ?? t.kind) : t.kind;
    const isEntity = t.origin === 'tag' && (t.parentId !== undefined || ['definition', 'source', 'detail'].includes(kind));
    const body = inlineText(node, isTarget);
    const entityRef = typeof t.attributes['entity'] === 'string' ? (t.attributes['entity'] as string) : undefined;
    let label = explicitLabel(t);
    if (label === undefined && entityRef) label = explicitLabel(byId.get(entityRef) ?? t);
    if (kind === 'equation' && equations.has(t.id)) label = `Equation (${equations.get(t.id)!.ordinal})`;
    if (label === undefined) label = kind === 'heading' ? body : codePoints(body.replace(/\s+/g, ' '), LABEL_LIMIT);
    const plainText = kind === 'equation' ? `${label}: ${body}` : isEntity ? (body ? `${label}\n${body}` : label) : body;
    const section = sectionOf.get(root.id);

    const record: TargetRecord = {
      id: t.id,
      kind,
      label,
      span: { path: parsed.path, startByte: t.startByte, endByte: t.endByte, startLine: t.startLine, endLine: t.endLine, fileSha256 },
      bodySha256: bodySha256(parsed.rawBytes.subarray(t.startByte, t.endByte)),
      dependencies: referencedIds(node, isTarget),
      plainText,
      inspectable: !IN_FIGURE_ONLY.has(kind) && (isEntity || (t.parentId !== undefined && !COMPONENT_ROOTS.has(kind))),
    };
    if (t.parentId) {
      record.parentId = t.parentId;
      record.ownerComponentId = root.id;
    }
    if (section && section !== t.id) record.sectionId = section;
    targets.set(t.id, record);
  }

  // Reference integrity and the entity rule (§6.6, §9.3).
  for (const record of targets.values()) {
    for (const dep of record.dependencies) {
      if (!targets.has(dep)) {
        const hint = /\s/.test(dep) ? ' (reference attributes take a target ID, not prose text)' : '';
        diagnostics.push({ code: 'E_REF_BROKEN', severity: 'error', message: `${record.id} refers to unknown target ${dep}${hint}`, path: parsed.path, startLine: record.span.startLine, targetId: record.id });
      }
    }
    const entity = byId.get(record.id)?.attributes['entity'];
    if (typeof entity === 'string') {
      const referenced = byId.get(entity);
      if (referenced && (referenced.tagName !== 'node' || referenced.attributes['entity'] !== undefined)) {
        diagnostics.push({ code: 'E_REF_BROKEN', severity: 'error', message: `entity ${entity} must name a node without its own entity`, path: parsed.path, startLine: record.span.startLine, targetId: record.id });
      }
    }
  }

  // Relationships (§9.2 kind table).
  const evidenceOf = (record: TargetRecord): TargetId[] => evidenceIdsOf(nodes.get(record.id)!, isTarget);
  for (const t of parsed.targets) {
    const record = targets.get(t.id);
    if (!record) continue;
    const a = t.attributes;
    const from = typeof a['from'] === 'string' ? a['from'] : undefined;
    const to = typeof a['to'] === 'string' ? a['to'] : undefined;
    const basis = typeof a['basis'] === 'string' ? { basis: a['basis'] } : {};
    const fixedKind: Record<string, string> = { transition: 'transition', 'causal-link': 'causal', conversion: 'conversion' };
    // An architecture edge and a domain relation emit their own `kind` (§9.2).
    if ((t.tagName === 'edge' || t.tagName === 'relation') && from && to) {
      relationships.push({ id: t.id, from, to, kind: String(a['kind']), label: record.label, ...basis, evidenceIds: evidenceOf(record) });
    } else if (t.tagName && fixedKind[t.tagName] && from && to) {
      relationships.push({ id: t.id, from, to, kind: fixedKind[t.tagName]!, label: record.label, ...basis, evidenceIds: evidenceOf(record) });
    } else if (t.tagName === 'dependency' && from && to) {
      relationships.push({ id: t.id, from, to, kind: typeof a['kind'] === 'string' ? a['kind'] : 'finish-start', label: record.label, evidenceIds: evidenceOf(record) });
    } else if (t.tagName === 'flow' && from && to) {
      // Keep the authored condition distinct from the canonical target label.
      relationships.push({ id: t.id, from, to, kind: 'flow', label: typeof a['label'] === 'string' ? a['label'] : '', evidenceIds: evidenceOf(record) });
      const source = targets.get(from)?.label ?? from;
      const destination = targets.get(to)?.label ?? to;
      record.label = `${source} — ${typeof a['label'] === 'string' && a['label'] !== '' ? a['label'] : 'continues to'} → ${destination}`;
    } else if (t.tagName === 'event') {
      if (to) relationships.push({ id: t.id, from: String(a['actor']), to, kind: 'message', label: record.label, evidenceIds: evidenceOf(record) });
      for (const prereq of idsIn(a['after'])) {
        relationships.push({ id: `${t.id}~after~${prereq}`, from: prereq, to: t.id, kind: 'order', label: 'happens before', evidenceIds: [] });
      }
    }
  }

  return { targets, nodes, relationships, diagnostics, equations };
}

/**
 * §9.2 `evidenceIds` of one target: the sorted, deduplicated union of its
 * `evidence` attribute and every `cite ref` in its body (not in child
 * targets). A relationship and a part (a node, event, state, stage, or task,
 * docs/IMPROVEMENTS.md §4.4) use the same rule.
 */
export function evidenceIdsOf(node: MNode, isTarget: (n: MNode) => boolean): TargetId[] {
  const ids = new Set<string>(idsIn(node.attributes['evidence']));
  const visit = (n: MNode) => {
    if (n !== node && isTarget(n)) return;
    if (n.type === 'tag' && n.tag === 'cite') for (const id of idsIn(n.attributes['ref'])) ids.add(id);
    for (const child of n.children) visit(child);
  };
  visit(node);
  return [...ids].sort();
}
