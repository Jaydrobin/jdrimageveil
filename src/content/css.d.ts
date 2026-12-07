// tools/build.mjs loads .css imports as text.
declare module "*.css" {
  const text: string;
  export default text;
}

// Vitest loads ?raw imports as text.
declare module "*.css?raw" {
  const text: string;
  export default text;
}
