export type Move = {
  id: string;
  name: string;
  referenceUrl: string;
  description: string;
  isCombo: boolean;
};

export type DanceStyle = {
  id: string;
  name: string;
  /** Optional free-form notes shown under the style name; empty when absent. */
  description: string;
  moves: Move[];
};

export type StyleDetails = Pick<DanceStyle, "name" | "description">;

export type RepeaterDataV1 = {
  version: 1;
  styles: DanceStyle[];
  activeStyleId: string | null;
  delaySeconds: number;
  comboDelaySeconds: number;
};
