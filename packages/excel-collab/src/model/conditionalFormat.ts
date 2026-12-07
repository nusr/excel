import type { ModelJSON, IModel, ConditionalFormatRule } from '../types';
import { toIRange } from '../util';

export class ConditionalFormatManager {
  constructor(private readonly model: IModel) {}
  private get rules() {
    return this.model.getRoot().get('conditionalFormats');
  }
  fromJSON(json: ModelJSON): void {
    this.rules.clear();
    for (const [id, rule] of Object.entries(json.conditionalFormats || {})) {
      const range = {
        ...rule.range,
        sheetId: rule.range.sheetId || this.model.getCurrentSheetId(),
      };
      if (!this.model.validateRange(range)) continue;
      this.rules.set(id, { ...rule, id, range: toIRange(range) });
      this.model.getRoot().bindRange(`cf:${id}`, range);
    }
  }
  getConditionalFormats(sheetId?: string): ConditionalFormatRule[] {
    const id = sheetId || this.model.getCurrentSheetId();
    const root = this.model.getRoot();
    return Array.from(this.rules.entries())
      .map(([key, rule]) => root.conditionalFormat(key, rule))
      .filter((rule): rule is ConditionalFormatRule => !!rule && rule.range.sheetId === id);
  }
  setConditionalFormat(rule: ConditionalFormatRule): void {
    const range = { ...rule.range, sheetId: rule.range.sheetId || this.model.getCurrentSheetId() };
    if (!rule.id || !this.model.validateRange(range)) return;
    this.rules.set(rule.id, { ...rule, range: toIRange(range) });
    this.model.getRoot().bindRange(`cf:${rule.id}`, range);
  }
  deleteConditionalFormat(id: string): void {
    this.rules.delete(id);
    this.model.getRoot().anchors.delete(`cf:${id}`);
  }
  deleteAll(sheetId?: string): void {
    const id = sheetId || this.model.getCurrentSheetId();
    for (const rule of this.getConditionalFormats(id)) this.deleteConditionalFormat(rule.id);
  }
}
