import type { Response } from "./pages";

export interface TestServer {
  port: number;
  url(host: "localhost" | "127.0.0.1", path: string): string;
  close(): Promise<void>;
}

export const DIST: string;
export function distBuilt(): boolean;
export function env(name: string): string | undefined;
export function saveShot(dir: string, name: string, png: Uint8Array): Promise<void>;
export function readTextFile(path: string): Promise<string>;
export function toBase64(bytes: Uint8Array): string;
export function startServer(respond: (pathname: string, query: URLSearchParams, port: number) => Response): Promise<TestServer>;
