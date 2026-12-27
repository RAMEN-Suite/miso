import { type Extensions } from "@tiptap/core";
import Heading from "@tiptap/extension-heading";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { BulletList, ListItem } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Gapcursor, UndoRedo } from "@tiptap/extensions";
import InvisibleCharacters, { ParagraphNode, SpaceCharacter } from "@tiptap/extension-invisible-characters";
import { type TextConfigLookups } from "../config/lookups";
import { AnnotationAttributes } from "./annotationAttributes";
import { AnnotationDecoration } from "./annotationDecoration";
import { AnnotationHighlight } from "./annotationHighlight";
import { AnnotationShortcuts } from "./annotationShortcuts";
import { BlockDecorations } from "./blockDecorations";
import { AnnotatedHardBreak } from "./hardBreak";
import { SpecialCharacters } from "./specialCharacters";
import { TableRowWithoutHeader } from "./tableRow";
import { UniqueIDWithReuseCheck } from "./uniqueId";
import { ZeroPointAnnotation } from "./zeroPointAnnotation";

/** What the editor configures its extensions with. */
export interface ExtensionOptions {
  /** The editor's lookups over the model and its config: native mappings, appearances, zero-points, ... */
  lookups: TextConfigLookups;
  /** Called with the uuid of a line break whose `¬` formatting mark was clicked, e.g. to edit its properties. */
  onHardBreakMarkerClick?: (uuid: string) => void;
  /** Annotation shape ref per shortcut in keymap notation, e.g. `{ "Mod-Shift-e": "<modelId>:<shapeId>" }`. */
  annotationShortcuts?: Record<string, string>;
  /** Called with the shape ref of a pressed annotation shortcut, so the host can annotate the selection. */
  onAnnotationShortcut?: (shapeRef: string) => void;
}

/**
 * Creates the full list of tiptap extensions the text editor is built from.
 *
 * @param {ExtensionOptions} options - The host-provided configuration.
 * @returns {Extensions} The configured extensions.
 */
export function createExtensions(options: ExtensionOptions): Extensions {
  const { lookups, onHardBreakMarkerClick, annotationShortcuts, onAnnotationShortcut } = options;

  return [
    Document,
    Paragraph,
    Text,
    Heading,
    TableKit.configure({
      table: { resizable: true },
      tableRow: false,
      tableHeader: false,
    }),
    TableRowWithoutHeader,
    BulletList,
    ListItem,
    Gapcursor,
    AnnotatedHardBreak.configure({ lookups, onMarkerClick: onHardBreakMarkerClick }),
    UndoRedo,
    ZeroPointAnnotation.configure({ getAppearance: lookups.getAppearance }),
    InvisibleCharacters.configure({
      visible: false,
      builders: [new ParagraphNode(), new SpaceCharacter()],
    }),
    AnnotationDecoration.configure({ lookups }),
    BlockDecorations.configure({ lookups }),
    UniqueIDWithReuseCheck.configure({
      lookups,
      types: "all",
      attributeName: "uuid",
      generateID: () => crypto.randomUUID(),
    }),
    AnnotationAttributes.configure({ lookups }),
    AnnotationHighlight,
    AnnotationShortcuts.configure({ shortcuts: annotationShortcuts ?? {}, onShortcut: onAnnotationShortcut }),
    SpecialCharacters,
  ];
}
