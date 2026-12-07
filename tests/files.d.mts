export function readText(path: string): string;
export function readBytes(path: string): Uint8Array;
export function isDirectory(path: string): boolean;
export function listFiles(dir: string, suffix: string): string[];
export function listDirectories(dir: string): string[];
