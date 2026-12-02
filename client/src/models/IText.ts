import { BaseNodeProperties } from "./types";

export type IText = BaseNodeProperties & {
  [keyof: string]: unknown;
  text: string;
};
