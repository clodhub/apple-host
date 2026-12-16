export interface FontSource {
  source: string;
  destination: string;
  digest: string;
}

export interface FontAsset extends FontSource {
  licence: FontSource;
}

const relative = (value: string) => typeof value === "string" && /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(value)
  && value.split("/").every(part => part !== "" && part !== "." && part !== ".." && !part.endsWith(".")
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part));

export function fontSources(fonts: FontAsset[] = []): (FontSource & { licence: boolean })[] {
  if (!Array.isArray(fonts)) throw new Error("Fonts must be a list");
  const files = new Map<string, FontSource & { licence: boolean }>();
  const spellings = new Map<string, string>();
  const leaves = new Set<string>();
  const add = (file: FontSource, licence: boolean) => {
    if (!file || typeof file !== "object" || !relative(file.source) || !relative(file.destination)
      || !file.destination.startsWith("fonts/") || typeof file.digest !== "string" || !/^[0-9a-f]{64}$/.test(file.digest)) {
      throw new Error("Fonts need safe application-relative sources, destinations and source digests");
    }
    if (licence ? !/(?:\.(?:txt|md)|(?:^|\/)(?:licen[cs]e|copying|ofl|notice))$/i.test(file.destination)
      : !/\.(?:ttf|otf)$/i.test(file.destination)) throw new Error("Apple fonts need TrueType or OpenType files and text licences");
    const previous = files.get(file.destination);
    if (licence && previous?.licence && previous.source === file.source && previous.digest === file.digest) return;
    const parts = file.destination.split("/");
    for (let count = 1; count <= parts.length; count++) {
      const path = parts.slice(0, count).join("/");
      const key = path.toLowerCase();
      if (spellings.has(key) && (spellings.get(key) !== path || leaves.has(key) || count === parts.length)) {
        throw new Error("Font destinations must not repeat, overlap or use case aliases");
      }
      spellings.set(key, path);
      if (count === parts.length) leaves.add(key);
    }
    files.set(file.destination, { source: file.source, destination: file.destination, digest: file.digest, licence });
  };
  for (const font of fonts) {
    add(font, false);
    add(font.licence, true);
  }
  return [...files.values()];
}
