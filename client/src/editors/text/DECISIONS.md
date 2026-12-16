# Design decisions of the text editor

Behaviour that is intended, even where it may look like a bug. Each entry names the decision, the reason and what
follows from it.

## Text positions

### Selectors are inclusive character indices

**Decision:** A text selector (`TextPositionSelector`) has `start` and `end` as indices of the first and the last
character, both inclusive, counted in UTF-16 code units (JavaScript string indices).

**Why:** The stored data uses these values; changing the format must never change stored values.

**Consequence:** An annotation over one character has `start === end`, the same as a zero-point. Characters outside
the Basic Multilingual Plane (e.g. some emoji or historical scripts) count as two. Client and server check selectors
the same way when loading and saving.

### Zero-points stand before a character

**Decision:** A zero-point (an annotation without extent, e.g. a line break `¬`) has `start === end` and stands
before the character at that index. A zero-point right after the last character has `start === end === text length`.

**Why:** A position between two characters needs no extra index format, and the selector stays the same type as for
ranges.

### Zero-points at a block boundary belong to the following block

**Decision:** A zero-point at the boundary of two blocks is shown at the beginning of the following block, even if it
was set at the end of the previous one.

**Why:** Both places have the same index, so the stored data can't tell them apart.

**Consequence:** Only the display changes after a reload; the stored data stays the same.

**Rejected for now:** A project setting for the preferred side (low priority).

### The server never computes indices

**Decision:** Only the editor turns positions in the document into character indices. If that fails for an annotation,
the whole save is aborted.

**Why:** Saving a guessed position would move or delete annotations without anyone noticing.

## Loading a text

### Text without a block becomes a synthetic paragraph

**Decision:** Text that no structural annotation covers is shown in synthetic paragraphs. Whether they are saved is
decided on save, see "Paragraphs that only hold text in a cell or list item aren't saved".

**Why:** The editor needs every character in a block; imported texts don't always cover the whole text with blocks.

### Whitespace between blocks is merged without a warning

**Decision:** Whitespace between two blocks that no block covers is added to a neighbouring block. This is logged in
the console only, not shown to the user.

**Why:** It is common in imported texts and changes no visible content.

**Consequence:** The next save widens the selector of the neighbouring block by these characters.

### Block classifications attach to every block they intersect

**Decision:** A block classification (e.g. a section type) whose range intersects several blocks is attached to each
of them, and on save widened to their full ranges.

**Why:** A classification belongs to whole blocks in the editor; partial blocks can't be shown.

**Consequence:** Imported classifications that cover only part of a block grow to the whole block on the next save.

**Rejected for now:** Warning about or keeping partial ranges; to be revisited once imports are clean.

### Some problems block saving

**Decision:** Dropped structures, invalid selectors and a text that the blocks don't reproduce exactly disable Save.
Annotation types the config doesn't know are dropped on save, but don't block it.

**Why:** Saving in these cases would lose or change data. Unknown annotation types are removed on purpose, since the
config decides what is stored.

## Editing

### Paste is plain text

**Decision:** Pasted content is inserted as plain text: block boundaries and `¬` become spaces, annotations are not
pasted.

**Why:** Pasted annotations would need new uuids, carriers and references; plain text can't create broken
annotations.

### Moving text by drag and drop is blocked

**Decision:** Dragging a selection to another place in the text does nothing.

**Why:** A move would have to take the annotations and their references along; without that, it would detach them.

**Rejected for now:** Moves that carry their annotations along.

### Splitting a block copies its annotation

**Decision:** When a block is split, the new block gets a copy of the block's annotation with a new uuid and the same
properties. A join keeps the annotation of the first block. Converting a block to another type creates a new
annotation.

**Why:** The new block should keep its type and properties. The node's uuid is the annotation's uuid, so references
stay with the right block.

**Consequence:** Unique values (e.g. `xml:id`, `n`) are duplicated by a split; the validation reports them.

### Structural annotations are completed after creation

**Decision:** Paragraphs, line breaks and the other structural nodes are created by typing, without a modal, even if
their annotation has required properties or references. `findIncompleteStructuralNodes` reports the nodes that lack
required or valid values, and the host blocks saving until they are filled in.

**Why:** A modal for every line break or paragraph interrupts typing, and splits, joins and type changes can't ask at
all.

**Consequence:** Finding the incomplete nodes is separate from showing them. The host shows them through the
`incompleteStructuralNodes` state of its store in the ToC, line breaks on the block around them. There are no markers
in the text: they cluttered it, and a colored mark alone is hard to spot (e.g. in red text) and not accessible.

### Paragraphs that only hold text in a cell or list item aren't saved

**Decision:** A paragraph is not saved if it is the only block in a table cell or list item and has no data of its
own: no property value, no references and no block classification. If it was saved before, it is deleted. Every other
paragraph is saved, also on the top level.

**Why:** The editor can only hold text in a cell or list item inside a paragraph, but the source may not have one (in
TEI, `cell` and `item` hold text directly). Without this rule, every load and save would add paragraphs to the data.

**Consequence:** A split inside a cell (Enter) saves both paragraphs, since the boundary between them can't be
recovered otherwise. Adding data (e.g. a block classification) makes a paragraph in a cell saved, with its required
properties; removing all data deletes it again. A stored paragraph without data that is alone in its cell or list
item (e.g. from an import) is deleted on the next save. These paragraphs aren't checked for missing values as long as
they aren't saved.

### Inline annotations need text

**Decision:** An inline annotation with a range must cover at least one character; an empty one isn't saved.

**Why:** A range without text would be stored with `start > end`.

### An empty text has no blocks

**Decision:** When all text is deleted, the text is saved without any block. The empty paragraph the editor shows is
not stored.

### The editor is read-only while saving

**Decision:** While a save runs, the text can't be edited, and leaving the text is blocked during saving and loading.

**Why:** Edits during a save would be taken as saved; switching texts during a load could mix two texts.
