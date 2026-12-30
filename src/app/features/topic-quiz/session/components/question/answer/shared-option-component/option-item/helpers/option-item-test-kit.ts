import { OptionItemFacts, type OptionItemState } from './option-item-facts';

/**
 * Test helper: wires hand-made service stubs and per-instance state into an OptionItemComponent that was made with `Object.create(OptionItemComponent.prototype)`,
 * the way the option-item specs build one. The component reads its services through `ports` and builds a fresh facts snapshot per decision, so the stubs go there.
 */
export function wireItem(c: any, services: Record<string, any>, state: Partial<OptionItemState> = {}): any {
  const ports: any = { feedbackPolicy: { isDeferred: () => false }, ...services };
  if (typeof c.type !== 'function') c.type = () => 'single'; // the facts snapshot reads the input type; the older specs never needed it
  if (typeof c.currentQuestionIndex !== 'function') c.currentQuestionIndex = () => 0;
  c.ports = ports;
  c.selectedOptionService = ports.selectedOptionService;
  c.factsService = { ports, create: (i: any, s: any, r: any) => new OptionItemFacts(ports, i, s, r) };
  c.state = {
    wasSelected: false,
    userHasClicked: false,
    wasTimerExpired: false,
    directTimerExpired: false,
    directTimerExpiredForIndex: -1,
    lastQuestionIndex: -1,
    ...state
  };
  return c;
}
