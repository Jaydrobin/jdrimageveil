export interface ManifestIdentity {
  name: string;
  version: string;
}

export function manifestLabel(manifest: ManifestIdentity): string {
  return `${manifest.name} ${manifest.version}`;
}
