type CaseTransform = 'keep' | 'lower' | 'upper';

type SourcePart = {
  kind: 'source';
  tokenIndex: number;
  transform: CaseTransform;
} & ({ slice: 'full' } | { slice: 'prefix' | 'suffix'; length: number });

type FlashFillPart = { kind: 'literal'; value: string } | SourcePart;

export type FlashFillPattern = FlashFillPart[];

const TOKEN = /[\p{L}\p{N}_]+/gu;
const PART = /[\p{L}\p{N}_]+|[^\p{L}\p{N}_]+/gu;

function sourceTokens(value: string): string[] {
  return value.match(TOKEN) ?? [];
}

function outputParts(value: string): string[] {
  return value.match(PART) ?? [];
}

function isWord(value: string): boolean {
  return /^[\p{L}\p{N}_]+$/u.test(value);
}

function transformCase(value: string, transform: CaseTransform): string {
  if (transform === 'lower') return value.toLowerCase();
  if (transform === 'upper') return value.toUpperCase();
  return value;
}

function matchingSourcePart(
  inputSamples: string[][],
  outputSamples: string[],
): FlashFillPart | undefined {
  const firstInput = inputSamples[0];
  const candidates: FlashFillPart[] = [];
  const transforms: CaseTransform[] = ['keep', 'lower', 'upper'];

  for (let tokenIndex = 0; tokenIndex < firstInput.length; tokenIndex++) {
    const firstToken = firstInput[tokenIndex];
    const slices: Array<{ slice: 'full' } | { slice: 'prefix' | 'suffix'; length: number }> = [
      { slice: 'full' },
    ];
    for (let length = 1; length <= firstToken.length; length++) {
      if (length < firstToken.length) {
        slices.push({ slice: 'prefix', length }, { slice: 'suffix', length });
      }
    }

    for (const slice of slices) {
      for (const transform of transforms) {
        const candidate: FlashFillPart = {
          kind: 'source',
          tokenIndex,
          ...slice,
          transform,
        };
        const matches = inputSamples.every((tokens, index) => {
          const token = tokens[tokenIndex];
          const value =
            token === undefined
              ? undefined
              : slice.slice === 'full'
                ? token
                : slice.slice === 'prefix'
                  ? token.slice(0, slice.length)
                  : token.slice(-slice.length);
          return value !== undefined && transformCase(value, transform) === outputSamples[index];
        });
        if (matches) {
          const duplicate = candidates.some(
            (part) => part.kind === 'source' && JSON.stringify(part) === JSON.stringify(candidate),
          );
          if (!duplicate) candidates.push(candidate);
        }
      }
    }
  }

  return candidates.length === 1 ? candidates[0] : undefined;
}

/**
 * Infers a concatenation of source-token slices and shared literal separators from examples.
 * Ambiguous transformations and outputs without any source-derived part are rejected.
 */
export function inferFlashFillPattern(
  inputs: string[],
  outputs: string[],
): FlashFillPattern | undefined {
  if (inputs.length < 2 || inputs.length !== outputs.length || outputs.some((value) => !value)) {
    return undefined;
  }

  const partsBySample = outputs.map(outputParts);
  if (partsBySample.some((parts) => parts.length !== partsBySample[0].length)) return undefined;

  const inputTokens = inputs.map(sourceTokens);
  const pattern: FlashFillPattern = [];
  let hasSourcePart = false;

  for (let partIndex = 0; partIndex < partsBySample[0].length; partIndex++) {
    const sampleParts = partsBySample.map((parts) => parts[partIndex]);
    const wordPart = isWord(sampleParts[0]);
    if (sampleParts.some((part) => isWord(part) !== wordPart)) return undefined;

    if (!wordPart) {
      if (sampleParts.some((part) => part !== sampleParts[0])) return undefined;
      pattern.push({ kind: 'literal', value: sampleParts[0] });
      continue;
    }

    if (sampleParts.every((part) => part === sampleParts[0])) {
      pattern.push({ kind: 'literal', value: sampleParts[0] });
      continue;
    }

    const sourcePart = matchingSourcePart(inputTokens, sampleParts);
    if (!sourcePart) return undefined;
    pattern.push(sourcePart);
    hasSourcePart = true;
  }

  return hasSourcePart ? pattern : undefined;
}

export function applyFlashFillPattern(
  input: string,
  pattern: FlashFillPattern,
): string | undefined {
  const tokens = sourceTokens(input);
  let output = '';
  for (const part of pattern) {
    if (part.kind === 'literal') {
      output += part.value;
      continue;
    }
    const token = tokens[part.tokenIndex];
    if (token === undefined) return undefined;
    const value =
      part.slice === 'full'
        ? token
        : part.slice === 'prefix'
          ? token.slice(0, part.length)
          : token.slice(-part.length);
    output += transformCase(value, part.transform);
  }
  return output;
}
