import { BaseNodeProperties } from "./types";

export type IEntity = BaseNodeProperties & {
  [keyof: string]: unknown;
  label: string;
};
