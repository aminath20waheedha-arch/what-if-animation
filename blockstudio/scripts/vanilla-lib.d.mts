export function pngSize(buf: Buffer): { width: number; height: number } | null;
export function normalize(s: string): string;
export const CANDIDATES: Record<string, string[]>;
export function matchIcons(files: string[], overrides?: Record<string, string>): Record<string, string>;
export function looksLikeSheet(size: { width: number; height: number } | null): boolean;
export function gridCells(width: number, height: number, cell: number, gap?: number, margin?: number): { x: number; y: number; w: number; h: number }[];
export function manifestSource(map: Record<string, string>): string;
