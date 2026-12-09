import { anyError } from '../util';
import { Scanner } from './scanner';

export function renameFormulaSheetReferences(
  formula: string,
  oldName: string,
  newName: string,
): string {
  const scanner = new Scanner(formula);
  try {
    scanner.scan();
  } catch (error) {
    if (anyError(error)) return formula;
    throw error;
  }
  const replacement = /^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)
    ? newName
    : `'${newName.replace(/'/g, "''")}'`;
  let result = formula;
  for (const reference of [...scanner.sheetReferences].reverse()) {
    if (reference.name.toLowerCase() === oldName.toLowerCase()) {
      result = result.slice(0, reference.start) + replacement + result.slice(reference.end);
    }
  }
  return result;
}
