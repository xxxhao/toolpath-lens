import { SAMPLES } from '../core';
import type { MachineSelection, WorkOffsetMap } from '../core/types';

export type ProgramOrigin = 'sample' | 'new' | 'import' | 'ocr' | 'user';

export interface ProgramDoc {
  id: string;
  name: string;
  code: string;
  machine: MachineSelection;
  offsets: WorkOffsetMap;
  createdAt: number;
  updatedAt: number;
  origin: ProgramOrigin;
}

export interface PersistedWorkspace {
  v: 1;
  activeId: string | null;
  programs: ProgramDoc[];
}

const STORAGE_KEY = 'toolpath-lens:workspace:v1';
const EXTENSIONS = ['.nc', '.txt', '.cnc', '.mpf', '.eia', '.min', '.tap', '.gcode'];

export function uid(prefix = 'p'): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return `${prefix}-${c.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function ensureNcName(name: string): string {
  const clean = (name || '').trim() || '未命名程序';
  return EXTENSIONS.some((ext) => clean.toLowerCase().endsWith(ext)) ? clean : `${clean}.nc`;
}

export function uniqueProgramName(name: string, programs: Array<{ name: string }>): string {
  const base = ensureNcName(name);
  const names = new Set(programs.map((p) => p.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  let n = 2;
  while (names.has(`${stem} ${n}${ext}`.toLowerCase())) n += 1;
  return `${stem} ${n}${ext}`;
}

export function createProgram(input: {
  name: string;
  code?: string;
  machine?: MachineSelection;
  offsets?: WorkOffsetMap;
  origin?: ProgramOrigin;
  id?: string;
  now?: number;
}): ProgramDoc {
  const now = input.now ?? Date.now();
  return {
    id: input.id ?? uid(),
    name: ensureNcName(input.name),
    code: input.code ?? '',
    machine: input.machine ?? 'auto',
    offsets: input.offsets ?? {},
    createdAt: now,
    updatedAt: now,
    origin: input.origin ?? 'new',
  };
}

export function createSampleProgram(sample: (typeof SAMPLES)[number], existing: Array<{ name: string }>): ProgramDoc {
  return createProgram({
    name: uniqueProgramName(sample.name, existing),
    code: sample.code,
    machine: 'auto',
    origin: 'sample',
  });
}

export function initialWorkspace(): PersistedWorkspace {
  const first = SAMPLES[0];
  if (first) {
    const doc = createProgram({
      id: 'sample-' + first.id,
      name: first.name,
      code: first.code,
      machine: 'auto',
      origin: 'sample',
    });
    return { v: 1, activeId: doc.id, programs: [doc] };
  }
  return { v: 1, activeId: null, programs: [] };
}

function isProgramDoc(value: unknown): value is ProgramDoc {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'string' && typeof v.name === 'string' && typeof v.code === 'string';
}

export function loadWorkspace(): PersistedWorkspace {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialWorkspace();
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.programs)) return initialWorkspace();
    const programs = parsed.programs.filter(isProgramDoc).map((p) => ({
      ...p,
      machine: p.machine ?? 'auto',
      offsets: p.offsets ?? {},
      createdAt: Number(p.createdAt) || Date.now(),
      updatedAt: Number(p.updatedAt) || Date.now(),
      origin: p.origin ?? 'user',
    }));
    if (!programs.length) return initialWorkspace();
    const activeId = programs.some((p) => p.id === parsed.activeId) ? parsed.activeId! : programs[0].id;
    return { v: 1, activeId, programs };
  } catch {
    return initialWorkspace();
  }
}

export function saveWorkspace(state: PersistedWorkspace): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export async function readTextFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buffer).replace(/^\uFEFF/, '');
    } catch {
      return new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
    }
  }
}
